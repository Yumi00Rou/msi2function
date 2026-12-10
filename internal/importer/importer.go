// Package importer copies user data into a project (guide §9 "imzML 导入")
// and validates region-label TSV files.
package importer

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/sysinfo"
)

// Source is a validated set of input files.
type Source struct {
	Format string   // "imzml" | "csv"
	Files  []string // absolute source paths; for imzml: [imzML, ibd]
	Bytes  int64
	Base   string // file base name without extension
	// Polarity is "negative" / "positive" when the imzML declares it, else "".
	Polarity string
}

// ImzMLPolarity reads the polarity cvParam from the start of an imzML file
// (where the referenceable param groups and the first spectra are):
// MS:1000129 negative scan, MS:1000130 positive scan. It returns "" when the
// file declares neither, or both (mixed polarity).
func ImzMLPolarity(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	buf := make([]byte, 8<<20)
	n, _ := io.ReadFull(f, buf)
	neg := bytes.Contains(buf[:n], []byte("MS:1000129"))
	pos := bytes.Contains(buf[:n], []byte("MS:1000130"))
	switch {
	case neg && !pos:
		return "negative"
	case pos && !neg:
		return "positive"
	}
	return ""
}

// FindPair resolves an .imzML (or .ibd) path to the matching pair in the
// same directory. The .ibd must share the base name; .ibd/.IBD/any case is
// accepted (msidataset pairs by name).
func FindPair(path string) (imzml, ibd string, err error) {
	dir := filepath.Dir(path)
	ext := filepath.Ext(path)
	base := strings.TrimSuffix(filepath.Base(path), ext)
	switch strings.ToLower(ext) {
	case ".imzml", ".ibd":
	default:
		return "", "", apperr.Msg("请选择 .imzML 文件。")
	}
	ents, err := os.ReadDir(dir)
	if err != nil {
		return "", "", apperr.New("无法读取所选文件所在的文件夹。", err)
	}
	for _, e := range ents {
		if e.IsDir() {
			continue
		}
		n := e.Name()
		x := filepath.Ext(n)
		if strings.TrimSuffix(n, x) != base {
			continue
		}
		switch strings.ToLower(x) {
		case ".imzml":
			imzml = filepath.Join(dir, n)
		case ".ibd":
			ibd = filepath.Join(dir, n)
		}
	}
	if imzml == "" {
		return "", "", apperr.Msg(fmt.Sprintf("在同一文件夹里没有找到 %s.imzML。", base))
	}
	if ibd == "" {
		return "", "", apperr.Msg(fmt.Sprintf("缺少与 %s.imzML 同名的 .ibd 文件，imzML 数据必须两个文件一起导入。", base))
	}
	return imzml, ibd, nil
}

// Inspect validates the user's selection and returns what will be copied.
func Inspect(path string) (*Source, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return nil, apperr.New("找不到所选文件。", err)
	}
	if fi.IsDir() {
		return nil, apperr.Msg("请选择文件，而不是文件夹。")
	}
	ext := strings.ToLower(filepath.Ext(path))
	switch ext {
	case ".imzml", ".ibd":
		a, b, err := FindPair(path)
		if err != nil {
			return nil, err
		}
		var total int64
		for _, f := range []string{a, b} {
			st, err := os.Stat(f)
			if err != nil {
				return nil, apperr.New("读取文件大小失败。", err)
			}
			total += st.Size()
		}
		base := strings.TrimSuffix(filepath.Base(a), filepath.Ext(a))
		return &Source{Format: "imzml", Files: []string{a, b}, Bytes: total, Base: base, Polarity: ImzMLPolarity(a)}, nil
	case ".csv":
		// TODO: the guide asks for an m/z list or a feature table alongside a
		// pixel CSV; the contract has no field for it yet (see GO_BACKEND.md).
		return &Source{Format: "csv", Files: []string{path}, Bytes: fi.Size(), Base: "pixels"}, nil
	}
	return nil, apperr.Msg("只支持 .imzML（带同名 .ibd）或像素表 .csv。")
}

// DestNames returns the file names inside data/ for src: the imzML pair
// keeps its base name with normalised .imzML/.ibd suffixes; a CSV becomes pixels.csv.
func DestNames(src *Source) []string {
	if src.Format == "csv" {
		return []string{"pixels.csv"}
	}
	return []string{src.Base + ".imzML", src.Base + ".ibd"}
}

// CacheFactor estimates checkpoint cache size relative to the input data
// (guide §8.3: every checkpoint saves the full object). Used only to warn.
const CacheFactor = 3

// CheckSpace returns an error when the volume holding dataDir cannot take
// the data plus a 512 MiB margin. The estimated checkpoint cache is
// returned as needCache so the UI can warn without blocking.
func CheckSpace(dataDir string, bytes int64) (free uint64, needCache int64, err error) {
	free, err = sysinfo.FreeBytesNearest(dataDir)
	if err != nil {
		return 0, 0, nil // unknown: do not block the import
	}
	need := uint64(bytes) + 512<<20
	if free < need {
		return free, 0, apperr.Msg(fmt.Sprintf("磁盘空间不足：需要约 %s，只剩 %s。", HumanBytes(int64(need)), HumanBytes(int64(free))))
	}
	return free, bytes * CacheFactor, nil
}

// Progress is called with copied and total bytes.
type Progress func(copied, total int64)

// Copy copies src into dataDir with progress and cancellation. Files are
// written as *.part and renamed after their size was checked. On error or
// cancel all partial files are removed. Returns the destination paths.
func Copy(ctx context.Context, src *Source, dataDir string, progress Progress) ([]string, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, apperr.New("无法创建项目的 data 文件夹。", err)
	}
	names := DestNames(src)
	var copied int64
	var parts, done []string
	cleanup := func() {
		for _, p := range parts {
			os.Remove(p)
		}
		for _, p := range done {
			os.Remove(p)
		}
	}
	for i, from := range src.Files {
		to := filepath.Join(dataDir, names[i])
		part := to + ".part"
		parts = append(parts, part)
		n, err := copyFile(ctx, from, part, func(n int64) {
			if progress != nil {
				progress(copied+n, src.Bytes)
			}
		})
		if err != nil {
			cleanup()
			if errors.Is(err, context.Canceled) {
				return nil, apperr.New("导入已取消。", err)
			}
			return nil, apperr.New("复制数据文件失败。", err)
		}
		st, err := os.Stat(from)
		if err != nil || st.Size() != n {
			cleanup()
			return nil, apperr.New("复制后的文件大小与原文件不一致，请重试。", fmt.Errorf("%s: copied %d bytes, source has %d", from, n, sizeOf(st)))
		}
		copied += n
		if err := os.Rename(part, to); err != nil {
			cleanup()
			return nil, apperr.New("复制数据文件失败。", err)
		}
		parts = parts[:len(parts)-1]
		done = append(done, to)
	}
	if progress != nil {
		progress(copied, src.Bytes)
	}
	return done, nil
}

func sizeOf(fi os.FileInfo) int64 {
	if fi == nil {
		return -1
	}
	return fi.Size()
}

func copyFile(ctx context.Context, from, to string, onBytes func(int64)) (int64, error) {
	in, err := os.Open(from)
	if err != nil {
		return 0, err
	}
	defer in.Close()
	out, err := os.Create(to)
	if err != nil {
		return 0, err
	}
	buf := make([]byte, 4<<20)
	var n int64
	for {
		if err := ctx.Err(); err != nil {
			out.Close()
			return n, err
		}
		r, rerr := in.Read(buf)
		if r > 0 {
			if _, werr := out.Write(buf[:r]); werr != nil {
				out.Close()
				return n, werr
			}
			n += int64(r)
			onBytes(n)
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			out.Close()
			return n, rerr
		}
	}
	if err := out.Close(); err != nil {
		return n, err
	}
	return n, nil
}

// HumanBytes formats a byte count for messages.
func HumanBytes(b int64) string {
	const unit = 1024
	if b < unit {
		return fmt.Sprintf("%d B", b)
	}
	div, exp := int64(unit), 0
	for n := b / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %cB", float64(b)/float64(div), "KMGTPE"[exp])
}
