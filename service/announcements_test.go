package service

import (
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestAnnouncementVisibility(t *testing.T) {
	cfg := DefaultAnnouncements()
	if err := normalizeAnnouncements(cfg); err != nil {
		t.Fatal(err)
	}
	if got := VisibleAnnouncements(cfg); len(got) != 4 || got[1].LinkURL != "" || got[3].Suffix != "免费查真假、比价格" {
		t.Fatal("original announcements changed")
	}
	cfg.Items[1].Enabled = false
	if got := VisibleAnnouncements(cfg); len(got) != 3 || got[1] != cfg.Items[2] {
		t.Fatal("hidden item or incorrect ordering")
	}
	cfg.Enabled = false
	if got := VisibleAnnouncements(cfg); got == nil || len(got) != 0 {
		t.Fatal("disabled announcements should be an empty array")
	}
	cfg.Enabled = true
	if len(VisibleAnnouncements(cfg)) != 3 {
		t.Fatal("toggle lost saved items")
	}
	cfg.Items = []model.Announcement{}
	if got := VisibleAnnouncements(cfg); got == nil || len(got) != 0 {
		t.Fatal("an empty list should stay empty")
	}
}

func TestAnnouncementContent(t *testing.T) {
	cfg := model.Announcements{Items: []model.Announcement{{Text: " 新功能 ", LinkURL: " /canvas "}}}
	if err := normalizeAnnouncements(cfg); err != nil || cfg.Items[0].Text != "新功能" || cfg.Items[0].LinkURL != "/canvas" || cfg.Items[0].LinkText != "查看详情" {
		t.Fatal("unexpected normalized content")
	}
	for _, item := range []model.Announcement{
		{Text: "  "}, {Text: strings.Repeat("字", 201)}, {Text: "正文", LinkText: "无地址"},
		{Text: "正文", Suffix: "无链接"}, {Text: "正文", LinkURL: "javascript:void(0)"}, {Text: "正文", LinkURL: "//example.org"},
	} {
		cfg.Items[0] = item
		if normalizeAnnouncements(cfg) == nil {
			t.Errorf("accepted invalid announcement %+v", item)
		}
	}
}
