package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func HomeBanners(w http.ResponseWriter, r *http.Request) {
	cfg, err := service.HomeBanners()
	if err != nil {
		FailError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	OK(w, service.VisibleHomeBanners(cfg))
}

func AdminHomeBanners(w http.ResponseWriter, r *http.Request) {
	cfg, err := service.HomeBanners()
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]any{"config": cfg, "defaults": service.DefaultHomeBanners()})
}

func AdminSaveHomeBanners(w http.ResponseWriter, r *http.Request) {
	var cfg model.HomeBanners
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&cfg); err != nil || cfg.Items == nil {
		Fail(w, "轮播图配置格式不正确")
		return
	}
	saved, err := service.SaveHomeBanners(cfg)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func AdminUploadHomeBannerImage(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, (8<<20)+(1<<20))
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		Fail(w, "图片不能超过 8 MB")
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		Fail(w, "请选择要上传的图片")
		return
	}
	defer file.Close()
	path, err := service.SaveHomeBannerImage(file)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]string{"url": path})
}

func HomeBannerImage(w http.ResponseWriter, r *http.Request, name string) {
	path := service.HomeBannerImagePath(name)
	if path == "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(w, r, path)
}
