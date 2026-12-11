package he

import (
	"bufio"
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"

	_ "golang.org/x/image/tiff" // H&E as TIFF

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
)

const (
	// MaxSide is the largest H&E side the app decodes (memory: a 30000 ×
	// 30000 RGB image needs about 2.7 GB while it is read).
	MaxSide = 30000
	// ThumbSide is the longest side of the display thumbnail.
	ThumbSide = 2000
	// RegMin is the smallest longest side of the registration image.
	RegMin = 512

	ThumbFile = "he_thumb.jpg"
	RegFile   = "he_registration.png"
)

// wholeSlide lists whole-slide / vendor formats the app cannot read.
var wholeSlide = map[string]bool{
	".svs": true, ".ndpi": true, ".mrxs": true, ".scn": true, ".vsi": true, ".czi": true, ".bif": true, ".qptiff": true, ".isyntax": true,
}

// ImageInfo describes the H&E files in regions/registration/.
type ImageInfo struct {
	// Original is the copied original file (its own name), Name the name the user chose.
	Original string `json:"original"`
	Name     string `json:"name"`
	Width    int    `json:"width"`
	Height   int    `json:"height"`
	// Thumb is the display thumbnail; ThumbScale = thumbnail pixels per original pixel (≤ 1).
	Thumb       string  `json:"thumb"`
	ThumbWidth  int     `json:"thumbWidth"`
	ThumbHeight int     `json:"thumbHeight"`
	ThumbScale  float64 `json:"thumbScale"`
	// Reg is the downsampled image for automatic registration; RegScale =
	// registration-image pixels per original pixel (≤ 1).
	Reg       string  `json:"reg"`
	RegWidth  int     `json:"regWidth"`
	RegHeight int     `json:"regHeight"`
	RegScale  float64 `json:"regScale"`
}

// PrepareImage copies the H&E image src into dir (keeping its name), and
// writes the display thumbnail (longest side ThumbSide) and the registration
// image (longest side 4 × the MSI grid's longest side, at least RegMin, never
// larger than the original). gridSide is the MSI grid's longest side.
func PrepareImage(src, dir string, gridSide int) (*ImageInfo, error) {
	ext := strings.ToLower(filepath.Ext(src))
	if wholeSlide[ext] {
		return nil, apperr.Msg(fmt.Sprintf("不支持全切片格式（%s）。请在 QuPath 等软件中导出 JPG、PNG 或 TIFF（可先缩小）。", ext))
	}
	switch ext {
	case ".jpg", ".jpeg", ".png", ".tif", ".tiff":
	default:
		return nil, apperr.Msg("H&E 图像只支持 JPG、PNG 或 TIFF。")
	}
	f, err := os.Open(src)
	if err != nil {
		return nil, apperr.New("H&E 图像打不开。", err)
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(bufio.NewReader(f))
	if err != nil {
		return nil, apperr.New("H&E 图像读不出来。请使用普通的 JPG、PNG 或 TIFF（全切片格式如 SVS、NDPI 不支持）。", err)
	}
	if cfg.Width > MaxSide || cfg.Height > MaxSide {
		return nil, apperr.Msg(fmt.Sprintf("H&E 图像 %d×%d 太大（最大 %d×%d）。请先缩小后再导入。", cfg.Width, cfg.Height, MaxSide, MaxSide))
	}
	if cfg.Width < 16 || cfg.Height < 16 {
		return nil, apperr.Msg("H&E 图像太小。")
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, apperr.New("H&E 图像读不出来。", err)
	}
	img, _, err := image.Decode(bufio.NewReaderSize(f, 1<<20))
	if err != nil {
		return nil, apperr.New("H&E 图像读不出来。请使用普通的 JPG、PNG 或 TIFF（全切片格式如 SVS、NDPI 不支持）。", err)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, apperr.New("配准文件夹无法创建。", err)
	}
	name := filepath.Base(src)
	dst := filepath.Join(dir, name)
	if !samePath(src, dst) {
		if err := copyFile(src, dst); err != nil {
			return nil, apperr.New("H&E 图像复制失败。", err)
		}
	}
	b := img.Bounds()
	info := &ImageInfo{Original: name, Name: name, Width: b.Dx(), Height: b.Dy(), Thumb: ThumbFile, Reg: RegFile}
	tw, th, ts := fit(b.Dx(), b.Dy(), ThumbSide)
	regSide := max(RegMin, 4*gridSide)
	rw, rh, rs := fit(b.Dx(), b.Dy(), regSide)
	thumb, reg := downscale(img, [][2]int{{tw, th}, {rw, rh}})
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, thumb[0], &jpeg.Options{Quality: 88}); err != nil {
		return nil, apperr.New("H&E 缩略图写入失败。", err)
	}
	if err := fsutil.WriteFileAtomic(filepath.Join(dir, ThumbFile), buf.Bytes()); err != nil {
		return nil, apperr.New("H&E 缩略图写入失败。", err)
	}
	buf.Reset()
	if err := png.Encode(&buf, reg); err != nil {
		return nil, apperr.New("H&E 缩略图写入失败。", err)
	}
	if err := fsutil.WriteFileAtomic(filepath.Join(dir, RegFile), buf.Bytes()); err != nil {
		return nil, apperr.New("H&E 缩略图写入失败。", err)
	}
	info.ThumbWidth, info.ThumbHeight, info.ThumbScale = tw, th, ts
	info.RegWidth, info.RegHeight, info.RegScale = rw, rh, rs
	return info, nil
}

// fit scales w × h so the longest side is at most side (never up).
func fit(w, h, side int) (int, int, float64) {
	long := max(w, h)
	if long <= side {
		return w, h, 1
	}
	s := float64(side) / float64(long)
	return max(1, int(float64(w)*s+0.5)), max(1, int(float64(h)*s+0.5)), s
}

// downscale makes area-averaged RGB copies of img at the given sizes in one
// pass over the source: every source pixel adds to the destination pixel
// that contains its centre.
func downscale(img image.Image, sizes [][2]int) ([]*image.RGBA, *image.RGBA) {
	b := img.Bounds()
	sw, sh := b.Dx(), b.Dy()
	type acc struct {
		w, h    int
		sum     []float64 // r, g, b per pixel
		n       []float64
		colOf   []int
		rowOf   []int
		outImg  *image.RGBA
		curRow  int
		rowBase int
	}
	accs := make([]*acc, len(sizes))
	for k, s := range sizes {
		a := &acc{w: s[0], h: s[1], sum: make([]float64, 3*s[0]*s[1]), n: make([]float64, s[0]*s[1])}
		a.colOf = make([]int, sw)
		for x := range sw {
			a.colOf[x] = min(s[0]-1, int((float64(x)+0.5)*float64(s[0])/float64(sw)))
		}
		a.rowOf = make([]int, sh)
		for y := range sh {
			a.rowOf[y] = min(s[1]-1, int((float64(y)+0.5)*float64(s[1])/float64(sh)))
		}
		accs[k] = a
	}
	row := make([]uint8, 3*sw)
	for y := range sh {
		readRow(img, b.Min.Y+y, row)
		for _, a := range accs {
			base := a.rowOf[y] * a.w
			for x := range sw {
				i := base + a.colOf[x]
				a.sum[3*i] += float64(row[3*x])
				a.sum[3*i+1] += float64(row[3*x+1])
				a.sum[3*i+2] += float64(row[3*x+2])
				a.n[i]++
			}
		}
	}
	out := make([]*image.RGBA, len(accs))
	for k, a := range accs {
		m := image.NewRGBA(image.Rect(0, 0, a.w, a.h))
		for i := range a.n {
			n := max(a.n[i], 1)
			m.Pix[4*i] = uint8(a.sum[3*i]/n + 0.5)
			m.Pix[4*i+1] = uint8(a.sum[3*i+1]/n + 0.5)
			m.Pix[4*i+2] = uint8(a.sum[3*i+2]/n + 0.5)
			m.Pix[4*i+3] = 255
		}
		out[k] = m
	}
	return out, out[len(out)-1]
}

// readRow writes row y of img as 8-bit RGB (alpha composited on white).
func readRow(img image.Image, y int, dst []uint8) {
	b := img.Bounds()
	switch m := img.(type) {
	case *image.YCbCr:
		for x := b.Min.X; x < b.Max.X; x++ {
			yi, ci := m.YOffset(x, y), m.COffset(x, y)
			r, g, bl := color.YCbCrToRGB(m.Y[yi], m.Cb[ci], m.Cr[ci])
			j := 3 * (x - b.Min.X)
			dst[j], dst[j+1], dst[j+2] = r, g, bl
		}
		return
	case *image.RGBA:
		p := m.Pix[m.PixOffset(b.Min.X, y):]
		for x := 0; x < b.Dx(); x++ {
			a := p[4*x+3]
			dst[3*x], dst[3*x+1], dst[3*x+2] = onWhite(p[4*x], a, true), onWhite(p[4*x+1], a, true), onWhite(p[4*x+2], a, true)
		}
		return
	case *image.NRGBA:
		p := m.Pix[m.PixOffset(b.Min.X, y):]
		for x := 0; x < b.Dx(); x++ {
			a := p[4*x+3]
			dst[3*x], dst[3*x+1], dst[3*x+2] = onWhite(p[4*x], a, false), onWhite(p[4*x+1], a, false), onWhite(p[4*x+2], a, false)
		}
		return
	case *image.Gray:
		p := m.Pix[m.PixOffset(b.Min.X, y):]
		for x := 0; x < b.Dx(); x++ {
			dst[3*x], dst[3*x+1], dst[3*x+2] = p[x], p[x], p[x]
		}
		return
	}
	for x := b.Min.X; x < b.Max.X; x++ {
		c := color.NRGBAModel.Convert(img.At(x, y)).(color.NRGBA)
		j := 3 * (x - b.Min.X)
		dst[j], dst[j+1], dst[j+2] = onWhite(c.R, c.A, false), onWhite(c.G, c.A, false), onWhite(c.B, c.A, false)
	}
}

// onWhite composites one channel over white; premultiplied tells whether v
// is already multiplied by alpha.
func onWhite(v, a uint8, premultiplied bool) uint8 {
	if a == 255 {
		return v
	}
	if premultiplied {
		return uint8(int(v) + 255 - int(a))
	}
	return uint8((int(v)*int(a) + 255*(255-int(a)) + 127) / 255)
}

func samePath(a, b string) bool {
	pa, _ := filepath.Abs(a)
	pb, _ := filepath.Abs(b)
	return strings.EqualFold(filepath.Clean(pa), filepath.Clean(pb))
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".part"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(tmp)
		return err
	}
	if err := out.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}
