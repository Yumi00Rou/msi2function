package tools

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/hftoken"
	"msi2function/internal/proc"
)

// EnvRefSource overrides settings.referenceSource (dev/testing).
const EnvRefSource = "MSI2FUNCTION_REFERENCE_SOURCE"

// PackageInfo is PACKAGE.json written by scripts/pack_msidataset_reference.py.
type PackageInfo struct {
	Name             string `json:"name"`
	Version          string `json:"version"`
	NegativeComplete bool   `json:"negative_complete"`
	PositiveIncluded bool   `json:"positive_included"`
}

// installRef: download → extract → verify (MANIFEST.tsv) → trial (guide §7.5).
// Result: <root>/reference/<ver>/msidataset-reference-<ver>/ and reference/installed.json.
func (m *Manager) installRef(ctx context.Context, r reporter) (err error) {
	src := os.Getenv(EnvRefSource)
	if src == "" && m.Settings != nil {
		src = m.Settings().ReferenceSource
	}
	if src == "" {
		// TODO(release): set settings.DefaultReferenceSource once the pack is hosted.
		return apperr.Msg("参考资源的下载地址还没有配置，请在首选项里填写下载地址或本地文件路径。")
	}
	if err := m.Layout.Ensure(); err != nil {
		return apperr.New("无法创建数据目录。", err)
	}

	// 1. download (or use a local file)
	r.progress(PhaseDownload, 0)
	archive := src
	if strings.HasPrefix(src, "http://") || strings.HasPrefix(src, "https://") {
		dlDir := filepath.Join(m.Layout.Reference(), ".download")
		archive = filepath.Join(dlDir, "reference.tar.gz")
		auth := hftoken.AuthHeader(src) // only ever sent to huggingface.co
		if err := download(ctx, src, archive, auth, func(f float64) { r.progress(PhaseDownload, f) }); err != nil {
			os.Remove(archive)
			var hs *httpStatusError
			if errors.As(err, &hs) && ctx.Err() == nil {
				switch {
				case (hs.Code == http.StatusUnauthorized || hs.Code == http.StatusForbidden) && hftoken.IsHFURL(src) && auth == "":
					return apperr.New("下载参考资源需要 Hugging Face token：请在首选项「数据与存储」里填写，或选择本地文件。", err)
				case hs.Code == http.StatusUnauthorized || hs.Code == http.StatusForbidden:
					return apperr.New("Hugging Face 拒绝了下载：这个 token 没有参考资源仓库的读权限，请换一个 token 或联系仓库管理员。", err)
				case hs.Code == http.StatusNotFound && hftoken.IsHFURL(src) && auth == "":
					// a private repo answers 404 to anonymous requests
					return apperr.New("下载参考资源需要 Hugging Face token：请在首选项「数据与存储」里填写，或选择本地文件。", err)
				case hs.Code == http.StatusNotFound:
					return apperr.New("下载地址上没有这个参考资源包，请检查首选项里的地址。", err)
				}
			}
			return wrapCtx(ctx, "参考资源下载失败，请检查网络后重试。", err)
		}
		defer os.RemoveAll(dlDir)
		if want, err := fetchSHA256(ctx, src+".sha256", auth); err == nil && want != "" {
			got, err := fileSHA256(ctx, archive, nil)
			if err != nil {
				return wrapCtx(ctx, "参考资源校验失败。", err)
			}
			if got != want {
				return apperr.New("下载的参考资源包不完整，请重新下载。", fmt.Errorf("archive sha256 %s, expected %s", got, want))
			}
		}
	} else if !fsutil.Exists(src) {
		return apperr.New("找不到参考资源包文件。", fmt.Errorf("missing %s", src))
	}
	r.progress(PhaseDownload, 1)

	// 2. extract into a staging folder
	staging, err := os.MkdirTemp(m.Layout.Reference(), ".staging-")
	if err != nil {
		return apperr.New("无法创建临时文件夹。", err)
	}
	defer os.RemoveAll(staging)
	if err := ExtractTarGz(ctx, archive, staging, func(f float64) { r.progress(PhaseExtract, f) }); err != nil {
		return wrapCtx(ctx, "参考资源包解压失败，文件可能已损坏。", err)
	}
	top, pkg, err := findPackage(staging)
	if err != nil {
		return apperr.New("这不是 msidataset 参考资源包。", err)
	}
	if !pkg.NegativeComplete {
		return apperr.Msg("这个参考资源包不完整（缺少负离子资源），请换一个完整的包。")
	}
	if pkg.Version == "" || strings.ContainsAny(pkg.Version, `/\ `) || pkg.Version == "." || pkg.Version == ".." {
		return apperr.New("参考资源包的版本号不合法。", fmt.Errorf("version %q", pkg.Version))
	}
	verDir := filepath.Join(m.Layout.Reference(), pkg.Version)
	target := filepath.Join(verDir, filepath.Base(top))
	_ = os.RemoveAll(verDir)
	if err := os.MkdirAll(verDir, 0o755); err != nil {
		return apperr.New("无法创建参考资源文件夹。", err)
	}
	if err := os.Rename(top, target); err != nil {
		return apperr.New("无法移动参考资源文件。", err)
	}
	defer func() {
		if err != nil {
			_ = os.RemoveAll(verDir)
		}
	}()
	_ = proc.RemoveQuarantine(target)

	// 3. verify every SHA-256 in MANIFEST.tsv
	if err := VerifyManifest(ctx, target, func(f float64) { r.progress(PhaseVerify, f) }); err != nil {
		return wrapCtx(ctx, "参考资源校验失败：有文件与清单不一致，请重新下载。", err)
	}

	// 4. trial: the layout msidataset expects (guide §3.3)
	r.progress(PhaseTrial, 0)
	for _, p := range []string{"reference_lock.yaml", "vector_library", "spectral_libraries", "ms1_library"} {
		if !fsutil.Exists(filepath.Join(target, p)) {
			return apperr.New("参考资源包缺少必要的内容。", fmt.Errorf("missing %s", p))
		}
	}
	r.progress(PhaseTrial, 1)
	return fsutil.WriteJSON(m.refStateFile(), RefState{
		Version: pkg.Version, Root: target, Positive: pkg.PositiveIncluded && fsutil.Exists(filepath.Join(target, "positive", "resources.yaml")),
		InstalledAt: time.Now().UTC().Format(time.RFC3339),
	})
}

func wrapCtx(ctx context.Context, msg string, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return apperr.Wrap(msg, err)
}

func findPackage(staging string) (string, *PackageInfo, error) {
	ents, err := os.ReadDir(staging)
	if err != nil {
		return "", nil, err
	}
	for _, e := range ents {
		if !e.IsDir() {
			continue
		}
		dir := filepath.Join(staging, e.Name())
		var pkg PackageInfo
		if err := fsutil.ReadJSON(filepath.Join(dir, "PACKAGE.json"), &pkg); err == nil {
			return dir, &pkg, nil
		}
	}
	return "", nil, errors.New("no top-level folder with PACKAGE.json")
}

// countingReader reports bytes read.
type countingReader struct {
	r  io.Reader
	n  int64
	fn func(int64)
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	if c.fn != nil && n > 0 {
		c.fn(c.n)
	}
	return n, err
}

// ratelimit wraps a fraction callback so it fires at most every 100 ms.
func ratelimit(fn func(float64)) func(float64) {
	var last time.Time
	return func(f float64) {
		if fn == nil {
			return
		}
		if now := time.Now(); now.Sub(last) >= 100*time.Millisecond || f >= 1 {
			last = now
			fn(f)
		}
	}
}

// httpStatusError is a non-200 answer from the download server.
type httpStatusError struct {
	URL  string
	Code int
	Text string
}

func (e *httpStatusError) Error() string { return fmt.Sprintf("GET %s: %s", e.URL, e.Text) }

// download fetches url into dst. auth ("Bearer …" or "") is set on the first
// request only; http.Client drops it on redirects to another domain.
func download(ctx context.Context, url, dst, auth string, progress func(float64)) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return &httpStatusError{URL: url, Code: resp.StatusCode, Text: resp.Status}
	}
	f, err := os.Create(dst)
	if err != nil {
		return err
	}
	total := resp.ContentLength
	p := ratelimit(progress)
	cr := &countingReader{r: resp.Body, fn: func(n int64) {
		if total > 0 {
			p(float64(n) / float64(total))
		}
	}}
	if _, err := io.Copy(f, cr); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if total > 0 && cr.n != total {
		return fmt.Errorf("short download: %d of %d bytes", cr.n, total)
	}
	return nil
}

// fetchSHA256 reads "<hex>  <file>" from url (the pack script writes it).
func fetchSHA256(ctx context.Context, url, auth string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", nil
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if err != nil {
		return "", err
	}
	f := strings.Fields(string(b))
	if len(f) == 0 || len(f[0]) != 64 {
		return "", nil
	}
	return strings.ToLower(f[0]), nil
}

// ExtractTarGz unpacks a .tar.gz into dst. Absolute paths, ".." and links
// are rejected. progress gets the fraction of compressed bytes consumed.
func ExtractTarGz(ctx context.Context, archive, dst string, progress func(float64)) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	st, _ := f.Stat()
	p := ratelimit(progress)
	cr := &countingReader{r: bufio.NewReaderSize(f, 1<<20), fn: func(n int64) {
		if st != nil && st.Size() > 0 {
			p(float64(n) / float64(st.Size()))
		}
	}}
	gz, err := gzip.NewReader(cr)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	root := filepath.Clean(dst)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		name := filepath.Clean(filepath.FromSlash(h.Name))
		if filepath.IsAbs(name) || filepath.VolumeName(name) != "" || name == ".." || strings.HasPrefix(name, ".."+string(filepath.Separator)) {
			return fmt.Errorf("unsafe path in archive: %q", h.Name)
		}
		target := filepath.Join(root, name)
		switch h.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
			if err != nil {
				return err
			}
			if _, err := io.Copy(out, tr); err != nil {
				out.Close()
				return err
			}
			if err := out.Close(); err != nil {
				return err
			}
		case tar.TypeXGlobalHeader:
		default:
			return fmt.Errorf("unsupported entry %q (type %c) in archive", h.Name, h.Typeflag)
		}
	}
	p(1)
	return nil
}

// ManifestEntry is one row of MANIFEST.tsv (path, sha256, bytes, role, source).
type ManifestEntry struct {
	Path   string
	SHA256 string
	Bytes  int64
}

// ReadManifest parses MANIFEST.tsv.
func ReadManifest(file string) ([]ManifestEntry, error) {
	f, err := os.Open(file)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	var out []ManifestEntry
	line := 0
	for sc.Scan() {
		line++
		t := strings.TrimRight(sc.Text(), "\r")
		if line == 1 || t == "" {
			continue // header
		}
		c := strings.Split(t, "\t")
		if len(c) < 3 {
			return nil, fmt.Errorf("MANIFEST.tsv line %d: %d columns", line, len(c))
		}
		n, err := strconv.ParseInt(c[2], 10, 64)
		if err != nil {
			return nil, fmt.Errorf("MANIFEST.tsv line %d: bytes %q", line, c[2])
		}
		out = append(out, ManifestEntry{Path: c[0], SHA256: strings.ToLower(c[1]), Bytes: n})
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, errors.New("MANIFEST.tsv lists no files")
	}
	return out, nil
}

// VerifyManifest checks the size and SHA-256 of every file listed in
// dir/MANIFEST.tsv. progress gets the fraction of bytes hashed.
func VerifyManifest(ctx context.Context, dir string, progress func(float64)) error {
	entries, err := ReadManifest(filepath.Join(dir, "MANIFEST.tsv"))
	if err != nil {
		return err
	}
	var total, doneBytes int64
	for _, e := range entries {
		total += e.Bytes
	}
	p := ratelimit(progress)
	var bad []string
	for _, e := range entries {
		rel := filepath.Clean(filepath.FromSlash(e.Path))
		if filepath.IsAbs(rel) || strings.HasPrefix(rel, "..") {
			return fmt.Errorf("unsafe path in MANIFEST.tsv: %q", e.Path)
		}
		full := filepath.Join(dir, rel)
		st, err := os.Stat(full)
		if err != nil {
			bad = append(bad, e.Path+": missing")
			doneBytes += e.Bytes
			continue
		}
		if st.Size() != e.Bytes {
			bad = append(bad, fmt.Sprintf("%s: %d bytes, expected %d", e.Path, st.Size(), e.Bytes))
			doneBytes += e.Bytes
			continue
		}
		base := doneBytes
		got, err := fileSHA256(ctx, full, func(n int64) {
			if total > 0 {
				p(float64(base+n) / float64(total))
			}
		})
		if err != nil {
			return err
		}
		doneBytes += e.Bytes
		if got != e.SHA256 {
			bad = append(bad, e.Path+": sha256 mismatch")
		}
	}
	p(1)
	if len(bad) > 0 {
		if len(bad) > 10 {
			bad = append(bad[:10], fmt.Sprintf("… and %d more", len(bad)-10))
		}
		return fmt.Errorf("%d file(s) failed verification: %s", len(bad), strings.Join(bad, "; "))
	}
	return nil
}

func fileSHA256(ctx context.Context, path string, onBytes func(int64)) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	buf := make([]byte, 4<<20)
	var n int64
	for {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		r, rerr := f.Read(buf)
		if r > 0 {
			h.Write(buf[:r])
			n += int64(r)
			if onBytes != nil {
				onBytes(n)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return "", rerr
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
