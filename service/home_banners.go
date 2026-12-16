package service

import (
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func DefaultHomeBanners() model.HomeBanners {
	return model.HomeBanners{Enabled: true, Items: []model.HomeBanner{
		{Enabled: true, ImageURL: "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.7/img/infinite-canvas/88.webp", LinkURL: "https://88api.net/sign-up?aff=25ty", Alt: "Seedance 系列"},
		{Enabled: true, ImageURL: "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.6/img/infinite-canvas/metaso.webp", LinkURL: "https://metaso.cn/minimax-h3/?s=tt", Alt: "MiniMax H3"},
		{Enabled: true, ImageURL: "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.5/img/infinite-canvas/3ddirectortl.webp", Alt: "3D 导演台与角色站位"},
		{Enabled: true, ImageURL: "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.4/img/infinite-canvas/agent.webp", VideoURL: "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.4/img/infinite-canvas/agent.webm", Alt: "画布助手演示"},
		{Enabled: true, ImageURL: "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.4/img/infinite-canvas/panorama.webp", Alt: "全景创作"},
		{Enabled: true, ImageURL: "https://gcore.jsdelivr.net/gh/tigerowo/cdn-tdeh@v0.4/img/infinite-canvas/3ddirector.webp", Alt: "3D 导演台"},
	}}
}

func HomeBanners() (model.HomeBanners, error) {
	cfg, err := repository.GetHomeBanners()
	if err != nil {
		return model.HomeBanners{}, err
	}
	// 只在从未配置时使用原轮播。清空和关闭是管理员的明确选择。
	if cfg == nil {
		return DefaultHomeBanners(), nil
	}
	return *cfg, nil
}

func VisibleHomeBanners(cfg model.HomeBanners) []model.HomeBanner {
	visible := make([]model.HomeBanner, 0, len(cfg.Items))
	if cfg.Enabled {
		for _, item := range cfg.Items {
			if item.Enabled {
				visible = append(visible, item)
			}
		}
	}
	return visible
}

func validHomeBannerURL(raw string) bool {
	if raw == "" || len(raw) > 4096 || strings.ContainsAny(raw, "\\\r\n\t") {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return false
	}
	if strings.HasPrefix(raw, "/") {
		return !strings.HasPrefix(raw, "//")
	}
	return (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != ""
}

func normalizeHomeBanners(cfg model.HomeBanners) error {
	if len(cfg.Items) > 30 {
		return safeMessageError{message: "最多可设置 30 张轮播图"}
	}
	for i := range cfg.Items {
		b := &cfg.Items[i]
		b.ImageURL = strings.TrimSpace(b.ImageURL)
		b.Alt = strings.TrimSpace(b.Alt)
		b.LinkURL = strings.TrimSpace(b.LinkURL)
		b.VideoURL = strings.TrimSpace(b.VideoURL)
		if b.Alt == "" {
			b.Alt = fmt.Sprintf("轮播图 %d", i+1)
		}
		if utf8.RuneCountInString(b.Alt) > 100 {
			return safeMessageError{message: fmt.Sprintf("第 %d 张轮播图的描述过长", i+1)}
		}
		if !validHomeBannerURL(b.ImageURL) || (b.LinkURL != "" && !validHomeBannerURL(b.LinkURL)) || (b.VideoURL != "" && !validHomeBannerURL(b.VideoURL)) {
			return safeMessageError{message: fmt.Sprintf("第 %d 张轮播图请使用 HTTP、HTTPS 或站内地址", i+1)}
		}
		if b.LinkURL != "" && b.VideoURL != "" {
			return safeMessageError{message: fmt.Sprintf("第 %d 张轮播图只能设置一种点击动作", i+1)}
		}
	}
	return nil
}

func SaveHomeBanners(cfg model.HomeBanners) (model.HomeBanners, error) {
	if err := normalizeHomeBanners(cfg); err != nil {
		return cfg, err
	}
	return cfg, repository.SaveHomeBanners(cfg, now())
}

const homeBannerDir = "data/home-banners"

var homeBannerName = regexp.MustCompile(`^[0-9a-f]{64}\.(jpg|png|webp|gif)$`)

func HomeBannerImagePath(name string) string {
	if !homeBannerName.MatchString(name) {
		return ""
	}
	return filepath.Join(homeBannerDir, name)
}

// 仅存储管理员上传的图片，外链由浏览器加载。相同内容共用一个不可变地址。
func SaveHomeBannerImage(input io.Reader) (string, error) {
	const limit = 8 << 20
	data, err := io.ReadAll(io.LimitReader(input, limit+1))
	if err != nil {
		return "", err
	}
	if len(data) > limit {
		return "", safeMessageError{message: "图片不能超过 8 MB"}
	}
	ext := map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}[http.DetectContentType(data)]
	if ext == "" {
		return "", safeMessageError{message: "仅支持 JPG、PNG、WebP 和 GIF 图片"}
	}
	if err := os.MkdirAll(homeBannerDir, 0750); err != nil {
		return "", err
	}
	name := fmt.Sprintf("%x.%s", sha256.Sum256(data), ext)
	f, err := os.CreateTemp(homeBannerDir, ".upload-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", closeErr
	}
	if err := os.Rename(f.Name(), HomeBannerImagePath(name)); err != nil {
		return "", err
	}
	return "/api/home-banners/images/" + name, nil
}
