package service

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestHistoryImageRoundTrip(t *testing.T) {
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 720, 480))); err != nil {
		t.Fatal(err)
	}
	src := "data:image/png;base64," + base64.StdEncoding.EncodeToString(data.Bytes())
	raw, err := json.Marshal(map[string]any{
		"id": "test", "prompt": "keep", "createdAt": int64(9007199254740993),
		"images":     []any{map[string]string{"dataUrl": src}},
		"task":       map[string]any{"url": src, "image_url": src, "image_urls": []string{src, "https://example.org/result.png"}, "imageStorage": []any{map[string]string{"url": src}}},
		"thumbnails": []string{src},
	})
	if err != nil {
		t.Fatal(err)
	}
	var first string
	for _, user := range []string{"one", "two"} {
		log := model.ImageGenerationLog{ID: "test", PayloadJSON: string(raw)}
		if err := splitHistoryImages(user, &log); err != nil {
			t.Fatal(err)
		}
		if len(log.Assets) != 1 {
			t.Fatal("expected one original per record")
		}
		a := log.Assets[0]
		if a.ID == first || a.UserID != user || a.LogID != log.ID || !bytes.Equal(a.Original, data.Bytes()) {
			t.Fatal("invalid original or scope")
		}
		first = a.ID
		preview, err := jpeg.DecodeConfig(bytes.NewReader(a.Preview))
		if err != nil || preview.Width != 512 || preview.Height != 341 {
			t.Fatal("invalid thumbnail")
		}
		if strings.Count(log.PayloadJSON, historyAssetPath+a.ID) != 6 || strings.Contains(log.PayloadJSON, src) || !strings.Contains(log.PayloadJSON, "9007199254740993") || !strings.Contains(log.PayloadJSON, "https://example.org/result.png") {
			t.Fatal("incorrect result references or field loss")
		}
		again := model.ImageGenerationLog{ID: log.ID, PayloadJSON: log.PayloadJSON}
		if err := splitHistoryImages(user, &again); err != nil || len(again.Assets) != 0 || log.PayloadJSON != again.PayloadJSON {
			t.Fatal("repeat processing must be idempotent")
		}
	}
}

func TestHistoryImagePreservesOtherData(t *testing.T) {
	const raw = `{"id":"old","prompt":"data:image/png;base64,AAAA","references":[{"storageKey":"local:sample"}],"task":{"url":"data:image/png;base64,invalid","image_url":"https://example.org/old.png"}}`
	log := model.ImageGenerationLog{ID: "old", PayloadJSON: raw}
	if err := splitHistoryImages("owner", &log); err != nil || log.PayloadJSON != raw || len(log.Assets) != 0 {
		t.Fatal("unrecognized payload changed")
	}
}
