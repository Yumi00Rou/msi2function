package hftoken

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func setup(t *testing.T) (app, cli string) {
	t.Helper()
	d := t.TempDir()
	app, cli = filepath.Join(d, "cfg", "hf_token"), filepath.Join(d, "hf", "token")
	oa, oc := appFile, cliFile
	appFile = func() string { return app }
	cliFile = func() string { return cli }
	t.Cleanup(func() { appFile, cliFile = oa, oc })
	t.Setenv("HF_TOKEN", "")
	return app, cli
}

func TestLookupOrder(t *testing.T) {
	_, cli := setup(t)
	if tok, src := Lookup(); tok != "" || src != "" {
		t.Fatalf("empty: %q %q", tok, src)
	}
	os.MkdirAll(filepath.Dir(cli), 0o755)
	os.WriteFile(cli, []byte("hf_cli_token1234\n"), 0o600)
	if tok, src := Lookup(); tok != "hf_cli_token1234" || src != SourceCLI {
		t.Fatalf("cli: %q %q", tok, src)
	}
	t.Setenv("HF_TOKEN", " hf_env_token5678 ")
	if tok, src := Lookup(); tok != "hf_env_token5678" || src != SourceEnv {
		t.Fatalf("env: %q %q", tok, src)
	}
	if err := Save("hf_app_tokenABCD"); err != nil {
		t.Fatal(err)
	}
	if tok, src := Lookup(); tok != "hf_app_tokenABCD" || src != SourceApp {
		t.Fatalf("app: %q %q", tok, src)
	}
	st := CurrentStatus()
	if !st.Set || st.Source != SourceApp || st.Hint != "…ABCD" {
		t.Fatalf("status %+v", st)
	}
	if err := Save(""); err != nil {
		t.Fatal(err)
	}
	if _, src := Lookup(); src != SourceEnv {
		t.Fatalf("after clear: %q", src)
	}
	if Save("bad token") == nil {
		t.Fatal("whitespace accepted")
	}
}

func TestAuthHeaderOnlyForHuggingFace(t *testing.T) {
	setup(t)
	Save("hf_secret_token")
	cases := map[string]bool{
		"https://huggingface.co/datasets/x/y/resolve/main/a.tar.gz": true,
		"https://hf.co/x":                      true,
		"https://cdn-lfs.huggingface.co/x":     true,
		"http://huggingface.co/x":              false, // never over plain http
		"https://huggingface.co.evil.com/x":    false,
		"https://evil.com/huggingface.co/x":    false,
		"https://github.com/x/y/releases/a.gz": false,
		"/Users/me/Downloads/a.tar.gz":         false,
	}
	for u, want := range cases {
		if got := AuthHeader(u) != ""; got != want {
			t.Errorf("AuthHeader(%q) set = %v, want %v", u, got, want)
		}
	}
	if AuthHeader("https://huggingface.co/x") != "Bearer hf_secret_token" {
		t.Fatal("header value")
	}
}

func TestWhoami(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer good" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Write([]byte(`{"name":"Yumine00rou"}`))
	}))
	defer srv.Close()
	old := whoamiURL
	whoamiURL = srv.URL
	defer func() { whoamiURL = old }()
	if u, err := Whoami(context.Background(), " good "); err != nil || u != "Yumine00rou" {
		t.Fatalf("good: %q %v", u, err)
	}
	if _, err := Whoami(context.Background(), "bad"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad: %v", err)
	}
}
