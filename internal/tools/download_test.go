package tools

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The token goes to the first host only: a redirect to another host (the
// Hugging Face LFS/Xet CDN) must not receive it.
func TestDownloadAuthAndRedirect(t *testing.T) {
	var cdnAuth = "unset"
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cdnAuth = r.Header.Get("Authorization")
		w.Write([]byte("payload"))
	}))
	defer cdn.Close()
	cdnURL := strings.Replace(cdn.URL, "127.0.0.1", "localhost", 1) // different host than hub
	hub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Header.Get("Authorization") != "Bearer tok":
			w.WriteHeader(http.StatusUnauthorized)
		case r.URL.Path == "/missing":
			w.WriteHeader(http.StatusNotFound)
		default:
			http.Redirect(w, r, cdnURL+"/blob", http.StatusFound)
		}
	}))
	defer hub.Close()

	dst := filepath.Join(t.TempDir(), "a.tar.gz")
	if err := download(context.Background(), hub.URL+"/ok", dst, "Bearer tok", nil); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(dst); string(b) != "payload" {
		t.Fatalf("content %q", b)
	}
	if cdnAuth != "" {
		t.Fatalf("token leaked to the redirect host: %q", cdnAuth)
	}

	var hs *httpStatusError
	if err := download(context.Background(), hub.URL+"/ok", dst, "", nil); !errors.As(err, &hs) || hs.Code != http.StatusUnauthorized {
		t.Fatalf("no token: %v", err)
	}
	if err := download(context.Background(), hub.URL+"/missing", dst, "Bearer tok", nil); !errors.As(err, &hs) || hs.Code != http.StatusNotFound {
		t.Fatalf("missing: %v", err)
	}
	if strings.Contains(hs.Error(), "tok") && !strings.Contains(hub.URL, "tok") {
		t.Fatalf("error text contains the token: %s", hs.Error())
	}
}
