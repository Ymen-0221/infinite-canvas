package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/tigerowo/infinite-canvas/model"
)

func TestAdminImageGeneration(t *testing.T) {
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
	for _, tc := range []struct {
		model, result, preview string
		status                 int
	}{
		{"gpt-image-2.6-flare", `{"data":[{"b64_json":"` + png + `"}]}`, "data:image/png;base64," + png, 200},
		{"gpt-image-2.6-sunburst", `{"data":[{"url":"https://cdn.example/img.png"}]}`, "https://cdn.example/img.png", 200},
		{"custom-model", `{"data":[{"url":"https://cdn.example/test.webp"}]}`, "https://cdn.example/test.webp", 200},
		{"gpt-image-2", `{"data":[]}`, "", 200},
		{"gpt-image-2.5-flare", `{"error":{"message":"quota exceeded"}}`, "", 429},
		{"gpt-image-2.5", `{"data":[{"url":"javascript:alert(1)"}]}`, "", 200},
		{"gpt-image-2.5-sunburst", `{"error":{"message":"bad sample-key"}}`, "", 200},
		{"gpt-image-2.6", `{"data":[{"b64_json":"AAAA"}]}`, "", 200},
	} {
		t.Run(tc.model, func(t *testing.T) {
			calls := 0
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				var body map[string]any
				if r.URL.Path != "/v1/images/generations" || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer sample-key" || r.Header.Get("Content-Type") != "application/json" {
					t.Error("wrong endpoint or headers")
				}
				if json.NewDecoder(r.Body).Decode(&body) != nil || body["model"] != tc.model || body["n"] != float64(1) || body["messages"] != nil || body["prompt"] == nil {
					t.Error("unexpected payload")
				}
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.result))
			}))
			defer upstream.Close()
			c := model.ModelChannel{Protocol: "openai", BaseURL: upstream.URL + "/v1/", APIKey: "sample-key", ModelCapabilities: map[string]string{"custom-model": "image"}}
			if _, err := AdminTestChannelModel(context.Background(), nil, c, tc.model, false); err == nil || calls != 0 {
				t.Fatal("image test ran without confirmation")
			}
			got, err := AdminTestChannelModel(context.Background(), nil, c, tc.model, true)
			if calls != 1 {
				t.Fatalf("expected one request, got %d", calls)
			}
			if tc.preview == "" {
				if err == nil || strings.Contains(err.Error(), "sample-key") {
					t.Fatalf("wanted safe failure, got %v", err)
				}
			} else if err != nil || got != (adminImagePreview{Image: tc.preview}) {
				t.Fatalf("wrong preview %v, %v", got, err)
			}
		})
	}
}

func TestAdminImageTestOverrides(t *testing.T) {
	if adminImageTest(model.ModelChannel{Protocol: "openai", ModelCapabilities: map[string]string{"image-chat": "text"}}, "image-chat") ||
		adminImageTest(model.ModelChannel{Protocol: "gemini"}, "gemini-image") ||
		adminImageTest(model.ModelChannel{Protocol: "openai"}, "image-to-video") {
		t.Fatal("image route must respect capabilities and protocol")
	}
}
