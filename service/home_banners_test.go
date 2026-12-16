package service

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestHomeBannerVisibility(t *testing.T) {
	cfg := DefaultHomeBanners()
	if len(cfg.Items) != 6 || normalizeHomeBanners(cfg) != nil || len(VisibleHomeBanners(cfg)) != 6 {
		t.Fatal("default carousel changed")
	}
	cfg.Items = cfg.Items[:2]
	cfg.Items[0].Enabled = false
	if got := VisibleHomeBanners(cfg); len(got) != 1 || got[0] != cfg.Items[1] {
		t.Fatal("hidden item is visible")
	}
	cfg.Enabled = false
	if got := VisibleHomeBanners(cfg); got == nil || len(got) != 0 {
		t.Fatal("disabled carousel must return an empty list")
	}
	if got := VisibleHomeBanners(model.HomeBanners{Enabled: true, Items: []model.HomeBanner{}}); got == nil || len(got) != 0 {
		t.Fatal("empty list must not reset defaults")
	}
}

func TestHomeBannerAddresses(t *testing.T) {
	for _, raw := range []string{"https://example.org/image.webp", "/api/home-banners/images/test.png", "/canvas", "http://localhost:8080"} {
		if !validHomeBannerURL(raw) {
			t.Errorf("valid address rejected %q", raw)
		}
	}
	for _, raw := range []string{"", "//example.org", "/\\example.org", "data:text/html,content", "javascript:void(0)", "https://", "file:///test", "https://a:b@example.org"} {
		if validHomeBannerURL(raw) {
			t.Errorf("invalid address allowed %q", raw)
		}
	}
	cfg := DefaultHomeBanners()
	cfg.Items[0].VideoURL = "/movie.mp4"
	if normalizeHomeBanners(cfg) == nil {
		t.Fatal("ambiguous click action")
	}
}

func TestHomeBannerUpload(t *testing.T) {
	t.Chdir(t.TempDir())
	var raw bytes.Buffer
	if err := png.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 16, 9))); err != nil {
		t.Fatal(err)
	}
	path, err := SaveHomeBannerImage(bytes.NewReader(raw.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(HomeBannerImagePath(filepath.Base(path)))
	if err != nil || !bytes.Equal(data, raw.Bytes()) || !strings.HasSuffix(path, ".png") {
		t.Fatal("upload changed")
	}
	if _, err := SaveHomeBannerImage(strings.NewReader("<svg/>")); err == nil {
		t.Fatal("expected unsupported format error")
	}
	if _, err := SaveHomeBannerImage(bytes.NewReader(make([]byte, (8<<20)+1))); err == nil {
		t.Fatal("size limit missing")
	}
	if HomeBannerImagePath("../"+filepath.Base(path)) != "" {
		t.Fatal("unexpected image path")
	}
}
