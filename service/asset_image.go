package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/tigerowo/infinite-canvas/repository"
)

var errNoAssetImage = errors.New("素材原图不存在")

// For old projects whose local key changed, an operator can verify the link
// against an earlier snapshot. Never infer identity from a filename or dimensions.
type assetImageLink struct {
	AssetID    string
	StorageKey string
	SHA256     string
}

func CurrentAssetImage(ctx context.Context, key string) ([]byte, string, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" || !strings.HasPrefix(key, "image:") || len(key) <= 6 || len(key) > 160 {
		return nil, "", errNoAssetImage
	}
	row, ok, err := repository.GetUserConfig(user.ID, "asset_data")
	if err != nil || !ok {
		return nil, "", errNoAssetImage
	}
	var link assetImageLink
	name := fmt.Sprintf("%x.json", sha256.Sum256([]byte(user.ID+"\x00"+key)))
	if raw, err := os.ReadFile(filepath.Join("data", "canvas-image-links", name)); err == nil {
		if json.Unmarshal(raw, &link) != nil || link.AssetID == "" || link.SHA256 == "" || !strings.HasPrefix(link.StorageKey, "image:") {
			return nil, "", errNoAssetImage
		}
	}
	return findAssetImage(row.AssetData, key, link)
}

type storedAssetImage struct {
	ID, Kind, CoverURL string
	Data               struct {
		StorageKey, DataURL, MimeType string
		Width, Height, Bytes          int
	}
}

func findAssetImage(raw, key string, link assetImageLink) ([]byte, string, error) {
	var snapshot struct{ Assets []storedAssetImage }
	if json.Unmarshal([]byte(raw), &snapshot) != nil {
		return nil, "", errNoAssetImage
	}
	var selected *storedAssetImage
	for i := range snapshot.Assets {
		a := &snapshot.Assets[i]
		if a.Kind != "image" || a.Data.StorageKey != key {
			continue
		}
		if selected != nil {
			return nil, "", errNoAssetImage
		}
		selected = a
	}
	if selected == nil && link.AssetID != "" {
		for i := range snapshot.Assets {
			a := &snapshot.Assets[i]
			if a.Kind == "image" && a.ID == link.AssetID && a.Data.StorageKey == link.StorageKey {
				if selected != nil {
					return nil, "", errNoAssetImage
				}
				selected = a
			}
		}
	}
	if selected == nil {
		return nil, "", errNoAssetImage
	}
	d := selected.Data
	src := d.DataURL
	if !strings.HasPrefix(src, "data:image/") {
		// Some earlier clients retained a full copy in coverUrl. Reject custom
		// covers and thumbnails unless file size, media type and pixel size agree.
		if d.Bytes <= 0 || d.Width <= 0 || d.Height <= 0 || d.MimeType == "" {
			return nil, "", errNoAssetImage
		}
		src = selected.CoverURL
	}
	header, encoded, ok := strings.Cut(src, ",")
	if !ok || !strings.HasPrefix(header, "data:image/") || !strings.HasSuffix(header, ";base64") {
		return nil, "", errNoAssetImage
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || (d.Bytes > 0 && d.Bytes != len(data)) {
		return nil, "", errNoAssetImage
	}
	mime := http.DetectContentType(data)
	if header != "data:"+mime+";base64" || (d.MimeType != "" && mime != d.MimeType) {
		return nil, "", errNoAssetImage
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (d.Width > 0 && d.Width != cfg.Width) || (d.Height > 0 && d.Height != cfg.Height) {
		return nil, "", errNoAssetImage
	}
	if d.StorageKey != key && fmt.Sprintf("%x", sha256.Sum256(data)) != link.SHA256 {
		return nil, "", errNoAssetImage
	}
	return data, mime, nil
}
