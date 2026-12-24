package service

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"testing"
)

func TestAssetOriginal(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 31, 22))); err != nil {
		t.Fatal(err)
	}
	a := storedAssetImage{ID: "asset", Kind: "image", CoverURL: "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())}
	a.Data.Width, a.Data.Height, a.Data.Bytes = 31, 22, buf.Len()
	a.Data.MimeType, a.Data.StorageKey, a.Data.DataURL = "image/png", "image:one", "blob:expired"
	link := assetImageLink{AssetID: a.ID, StorageKey: a.Data.StorageKey, SHA256: fmt.Sprintf("%x", sha256.Sum256(buf.Bytes()))}
	check := func(key string, l assetImageLink, want bool, assets ...storedAssetImage) {
		t.Helper()
		row, _ := json.Marshal(map[string]any{"assets": assets})
		raw, mime, err := findAssetImage(string(row), key, l)
		if (err == nil) != want || (want && (!bytes.Equal(raw, buf.Bytes()) || mime != "image/png")) || (!want && raw != nil) {
			t.Fatal("unexpected image result")
		}
	}
	check("image:one", assetImageLink{}, true, a)
	check("image:old", assetImageLink{}, false, a)
	check("image:old", link, true, a)
	check("image:one", link, false, a, a)
	link.SHA256 = "stale"
	check("image:old", link, false, a)
	a.Data.Width++
	check("image:one", link, false, a)
	a.Data.Width--
	a.Data.Bytes--
	check("image:one", link, false, a)
	a.Data.Bytes++
	a.CoverURL = "https://example.org/custom.png"
	check("image:one", link, false, a)
}
