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
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"net/http"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const historyAssetPath = "/api/v1/generation-logs/images/assets/"

// Only result fields may contain embedded originals. Never rewrite prompts or inputs.
func splitHistoryImages(owner string, log *model.ImageGenerationLog) error {
	if !strings.Contains(log.PayloadJSON, "data:image/") {
		return nil
	}
	var record map[string]any
	decoder := json.NewDecoder(strings.NewReader(log.PayloadJSON))
	decoder.UseNumber()
	if err := decoder.Decode(&record); err != nil {
		return err
	}
	urls := make(map[string]string)
	replace := func(value any) any {
		src, _ := value.(string)
		if !strings.HasPrefix(src, "data:image/") {
			return value
		}
		if url, ok := urls[src]; ok {
			return url
		}
		header, encoded, ok := strings.Cut(src, ",")
		if !ok || !strings.HasSuffix(header, ";base64") {
			return value
		}
		data, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			return value
		}
		mime := http.DetectContentType(data)
		switch mime {
		case "image/png", "image/jpeg", "image/gif", "image/webp":
		default:
			return value
		}
		h := sha256.New()
		fmt.Fprintf(h, "%q:%q:", owner, log.ID)
		h.Write(data)
		id := fmt.Sprintf("%x", h.Sum(nil))
		log.Assets = append(log.Assets, model.ImageGenerationAsset{ID: id, UserID: owner, LogID: log.ID, ContentType: mime, Original: data, Preview: historyThumbnail(data)})
		urls[src] = historyAssetPath + id
		return urls[src]
	}
	replaceFields := func(item map[string]any) {
		for _, key := range []string{"url", "image_url", "dataUrl", "displayUrl"} {
			if v, ok := item[key]; ok {
				item[key] = replace(v)
			}
		}
	}
	replaceList := func(value any) {
		items, _ := value.([]any)
		for i, item := range items {
			if obj, ok := item.(map[string]any); ok {
				replaceFields(obj)
			} else {
				items[i] = replace(item)
			}
		}
	}
	task, _ := record["task"].(map[string]any)
	replaceFields(task)
	replaceList(task["image_urls"])
	replaceList(task["imageStorage"])
	replaceList(record["images"])
	replaceList(record["thumbnails"])
	if len(log.Assets) == 0 {
		return nil
	}
	raw, err := json.Marshal(record)
	if err != nil {
		return err
	}
	log.PayloadJSON = string(raw)
	return nil
}

func historyThumbnail(data []byte) []byte {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > 32_000_000 {
		return nil
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil
	}
	scale := max(512, cfg.Width, cfg.Height)
	dst := image.NewRGBA(image.Rect(0, 0, max(1, cfg.Width*512/scale), max(1, cfg.Height*512/scale)))
	draw.Draw(dst, dst.Bounds(), image.White, image.Point{}, draw.Src)
	draw.ApproxBiLinear.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Over, nil)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 82}); err != nil {
		return nil
	}
	return buf.Bytes()
}

func CurrentHistoryImage(ctx context.Context, id string, preview bool) ([]byte, string, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" || len(id) != 64 {
		return nil, "", errors.New("图片不存在")
	}
	asset, err := repository.GetHistoryImage(user.ID, id, preview)
	if err != nil {
		return nil, "", err
	}
	if preview && len(asset.Preview) > 0 {
		return asset.Preview, "image/jpeg", nil
	}
	return asset.Original, asset.ContentType, nil
}
