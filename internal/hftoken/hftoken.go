// Package hftoken finds and stores the Hugging Face access token used to
// download the reference pack from the private dataset repo.
//
// Lookup order:
//  1. the token saved in MSI2Function (Preferences), <config>/MSI2Function/hf_token, mode 0600;
//  2. $HF_TOKEN (a macOS app started from Finder does not see shell variables);
//  3. the token written by `hf auth login`: $HF_HOME/token or ~/.cache/huggingface/token.
//
// The token is never sent to the frontend; Status shows only where it came
// from and its last four characters.
package hftoken

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"msi2function/internal/paths"
)

// Sources reported by Lookup / Status.
const (
	SourceApp = "app"    // saved in Preferences
	SourceEnv = "env"    // $HF_TOKEN
	SourceCLI = "hf-cli" // `hf auth login`
)

// Overridable in tests.
var (
	appFile   = func() string { return filepath.Join(filepath.Dir(paths.SettingsFile()), "hf_token") }
	cliFile   = defaultCLIFile
	whoamiURL = "https://huggingface.co/api/whoami-v2"
)

func defaultCLIFile() string {
	if h := os.Getenv("HF_HOME"); h != "" {
		return filepath.Join(h, "token")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".cache", "huggingface", "token")
}

func readToken(file string) string {
	if file == "" {
		return ""
	}
	b, err := os.ReadFile(file)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// Lookup returns the token to use and where it came from ("" when none).
func Lookup() (token, source string) {
	if t := readToken(appFile()); t != "" {
		return t, SourceApp
	}
	if t := strings.TrimSpace(os.Getenv("HF_TOKEN")); t != "" {
		return t, SourceEnv
	}
	if t := readToken(cliFile()); t != "" {
		return t, SourceCLI
	}
	return "", ""
}

// Save stores token for MSI2Function only (0600). An empty token clears it.
func Save(token string) error {
	token = strings.TrimSpace(token)
	f := appFile()
	if token == "" {
		if err := os.Remove(f); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	if strings.ContainsAny(token, " \t\r\n") {
		return errors.New("token contains whitespace")
	}
	if err := os.MkdirAll(filepath.Dir(f), 0o700); err != nil {
		return err
	}
	tmp := f + ".tmp"
	if err := os.WriteFile(tmp, []byte(token+"\n"), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, f)
}

// Status is what the UI may see about the token.
type Status struct {
	Set    bool   `json:"set"`
	Source string `json:"source"` // app | env | hf-cli | ""
	Hint   string `json:"hint"`   // "…abcd"
}

// CurrentStatus describes the token Lookup would use.
func CurrentStatus() Status {
	t, src := Lookup()
	if t == "" {
		return Status{}
	}
	return Status{Set: true, Source: src, Hint: Hint(t)}
}

// Hint is "…" plus the last four characters.
func Hint(t string) string {
	if len(t) <= 4 {
		return "…"
	}
	return "…" + t[len(t)-4:]
}

// IsHFURL reports whether raw points at Hugging Face, the only host that
// ever receives the token. Redirects to other hosts (the LFS/Xet CDN) drop
// the Authorization header: Go's http.Client does that across domains.
func IsHFURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" {
		return false
	}
	h := strings.ToLower(u.Hostname())
	return h == "huggingface.co" || h == "hf.co" || strings.HasSuffix(h, ".huggingface.co")
}

// AuthHeader returns "Bearer <token>" for Hugging Face URLs when a token is
// available, else "".
func AuthHeader(raw string) string {
	if !IsHFURL(raw) {
		return ""
	}
	if t, _ := Lookup(); t != "" {
		return "Bearer " + t
	}
	return ""
}

// Whoami checks token against Hugging Face and returns the user name.
func Whoami(ctx context.Context, token string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, whoamiURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(token))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return "", ErrInvalid
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("whoami: %s", resp.Status)
	}
	var v struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&v); err != nil {
		return "", err
	}
	return v.Name, nil
}

// ErrInvalid means Hugging Face rejected the token.
var ErrInvalid = errors.New("token rejected by Hugging Face")
