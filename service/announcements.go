package service

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func DefaultAnnouncements() model.Announcements {
	return model.Announcements{Enabled: true, Items: []model.Announcement{
		{Enabled: true, Text: "TokenDance X 百亿 Token 补贴，一键登录即可接入，SD 2 Mini 低至 0.09元/秒", LinkText: "查看详情", LinkURL: "https://tokendance.space/"},
		{Enabled: true, Text: "无限画布现已支持 RunningHub X ComfyUI 工作流"},
		{Enabled: true, Text: "微信交流群现已开放", LinkText: "扫码加入", LinkURL: "https://qr.tdeh.uk/ai"},
		{Enabled: true, Text: "选生图、视频 API 前，先用", LinkText: "模真真", LinkURL: "https://mozhenzhen.com/go/infinite-canvas", Suffix: "免费查真假、比价格"},
	}}
}

func Announcements() (model.Announcements, error) {
	cfg, err := repository.GetAnnouncements()
	if err != nil {
		return model.Announcements{}, err
	}
	if cfg == nil {
		return DefaultAnnouncements(), nil
	}
	return *cfg, nil
}

func VisibleAnnouncements(cfg model.Announcements) []model.Announcement {
	visible := make([]model.Announcement, 0, len(cfg.Items))
	if cfg.Enabled {
		for _, item := range cfg.Items {
			if item.Enabled {
				visible = append(visible, item)
			}
		}
	}
	return visible
}

func normalizeAnnouncements(cfg model.Announcements) error {
	if len(cfg.Items) > 12 {
		return safeMessageError{message: "最多可添加 12 条顶部广告"}
	}
	for i := range cfg.Items {
		a := &cfg.Items[i]
		a.Text = strings.TrimSpace(a.Text)
		a.LinkText = strings.TrimSpace(a.LinkText)
		a.LinkURL = strings.TrimSpace(a.LinkURL)
		a.Suffix = strings.TrimSpace(a.Suffix)
		var problem string
		switch {
		case a.Text == "":
			problem = "请填写广告正文"
		case utf8.RuneCountInString(a.Text) > 200 || utf8.RuneCountInString(a.Suffix) > 100 || utf8.RuneCountInString(a.LinkText) > 30:
			problem = "正文、链接后文字和链接文字分别最多 200、100 和 30 个字"
		case a.LinkURL == "" && (a.LinkText != "" || a.Suffix != ""):
			problem = "请填写跳转地址"
		case a.LinkURL != "" && !validHomeBannerURL(a.LinkURL):
			problem = "请使用 HTTP、HTTPS 或站内地址"
		case a.LinkURL != "" && a.LinkText == "":
			a.LinkText = "查看详情"
		}
		if problem != "" {
			return safeMessageError{message: fmt.Sprintf("第 %d 条广告：%s", i+1, problem)}
		}
	}
	return nil
}

func SaveAnnouncements(cfg model.Announcements) (model.Announcements, error) {
	if err := normalizeAnnouncements(cfg); err != nil {
		return cfg, err
	}
	return cfg, repository.SaveAnnouncements(cfg, now())
}
