package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func Announcements(w http.ResponseWriter, r *http.Request) {
	cfg, err := service.Announcements()
	if err != nil {
		FailError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	OK(w, service.VisibleAnnouncements(cfg))
}

func AdminAnnouncements(w http.ResponseWriter, r *http.Request) {
	cfg, err := service.Announcements()
	if err != nil {
		FailError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	OK(w, map[string]any{"config": cfg, "defaults": service.DefaultAnnouncements()})
}

func AdminSaveAnnouncements(w http.ResponseWriter, r *http.Request) {
	var cfg model.Announcements
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10)).Decode(&cfg); err != nil || cfg.Items == nil {
		Fail(w, "顶部广告配置格式不正确")
		return
	}
	saved, err := service.SaveAnnouncements(cfg)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}
