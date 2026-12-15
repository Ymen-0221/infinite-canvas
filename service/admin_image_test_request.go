package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
)

type adminImagePreview struct {
	Image string `json:"image"`
}

func adminImageTest(channel model.ModelChannel, name string) bool {
	switch strings.ToLower(strings.TrimSpace(channel.Protocol)) {
	case ModelChannelProtocolOpenAI, "88api":
	default:
		return false
	}
	if kind := channel.ModelCapabilities[name]; kind != "" {
		return kind == "image"
	}
	name = strings.ToLower(strings.TrimSpace(name))
	return !isVideoModelName(name) && (isImageModelName(name) || strings.Contains(name, "dall-e") || strings.Contains(name, "dalle"))
}

func testImageGeneration(ctx context.Context, channel model.ModelChannel, name string) (adminImagePreview, error) {
	var empty adminImagePreview
	body, err := json.Marshal(map[string]any{
		"model": name, "prompt": "A small orange cat on a pale blue background, simple illustration.", "n": 1,
	})
	if err != nil {
		return empty, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, BuildModelChannelURL(channel, "/images/generations"), bytes.NewReader(body))
	if err != nil {
		return empty, safeMessageError{message: "请检查图片渠道的接口地址"}
	}
	req.Header.Set("Content-Type", "application/json")
	SetModelChannelAuthHeader(req, channel)
	client := HTTPClientForChannel(channel)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return empty, safeMessageError{message: "生图测试未收到响应，请先检查上游任务和用量，避免重复扣费"}
	}
	defer resp.Body.Close()
	const limit = 32 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(raw) > limit {
		return empty, safeMessageError{message: "图片响应读取失败或超过 32 MB，请先检查上游用量"}
	}
	var payload struct {
		Data []struct {
			URL    string `json:"url"`
			Base64 string `json:"b64_json"`
		} `json:"data"`
		Error json.RawMessage `json:"error"`
	}
	parseErr := json.Unmarshal(raw, &payload)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || (len(payload.Error) > 0 && string(payload.Error) != "null") {
		msg := readAdminChannelError(raw, resp.StatusCode, "生图测试失败").Error()
		return empty, safeMessageError{message: strings.ReplaceAll(msg, channel.APIKey, "[密钥]")}
	}
	if parseErr == nil {
		for _, item := range payload.Data {
			link := strings.TrimSpace(item.URL)
			if parsed, err := url.Parse(link); err == nil && (parsed.Scheme == "https" || parsed.Scheme == "http") && parsed.Hostname() != "" && parsed.User == nil {
				return adminImagePreview{Image: link}, nil
			}
			if strings.HasPrefix(link, "data:image/") {
				item.Base64 = link
			}
			encoded := strings.TrimSpace(item.Base64)
			if strings.HasPrefix(encoded, "data:image/") {
				_, encoded, _ = strings.Cut(encoded, ";base64,")
			}
			if data, err := base64.StdEncoding.DecodeString(encoded); err == nil {
				if image := adminPreviewData(data); image != "" {
					return adminImagePreview{Image: image}, nil
				}
			}
		}
	}
	if image := adminPreviewData(raw); image != "" {
		return adminImagePreview{Image: image}, nil
	}
	return empty, safeMessageError{message: "上游未返回可预览的图片，请检查任务状态和用量，避免重复扣费"}
}

func adminPreviewData(data []byte) string {
	mime := http.DetectContentType(data)
	switch mime {
	case "image/jpeg", "image/png", "image/webp", "image/gif":
		return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
	}
	return ""
}
