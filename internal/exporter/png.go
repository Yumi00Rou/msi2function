package exporter

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"image"
	_ "image/jpeg" // data URIs in SVG may hold JPEG
	"image/png"
	"math"
)

var pngSig = []byte("\x89PNG\r\n\x1a\n")

// SetPNGDPI returns png with its pHYs chunk set to dpi (replacing any old
// one), so image viewers and journals read the intended physical size.
func SetPNGDPI(b []byte, dpi float64) ([]byte, error) {
	if !bytes.HasPrefix(b, pngSig) {
		return nil, errors.New("not a PNG file")
	}
	ppm := uint32(math.Round(dpi / 0.0254))
	var phys [9]byte
	binary.BigEndian.PutUint32(phys[0:], ppm)
	binary.BigEndian.PutUint32(phys[4:], ppm)
	phys[8] = 1 // unit: metre
	out := append([]byte{}, pngSig...)
	pos := len(pngSig)
	wrote := false
	for pos+8 <= len(b) {
		n := int(binary.BigEndian.Uint32(b[pos:]))
		typ := string(b[pos+4 : pos+8])
		end := pos + 12 + n
		if n < 0 || end > len(b) {
			return nil, errors.New("truncated PNG chunk")
		}
		if typ != "pHYs" {
			out = append(out, b[pos:end]...)
		}
		if typ == "IHDR" && !wrote {
			out = appendChunk(out, "pHYs", phys[:])
			wrote = true
		}
		pos = end
		if typ == "IEND" {
			break
		}
	}
	if !wrote {
		return nil, errors.New("PNG without IHDR")
	}
	return out, nil
}

func appendChunk(out []byte, typ string, data []byte) []byte {
	var l [4]byte
	binary.BigEndian.PutUint32(l[:], uint32(len(data)))
	out = append(out, l[:]...)
	start := len(out)
	out = append(out, typ...)
	out = append(out, data...)
	var c [4]byte
	binary.BigEndian.PutUint32(c[:], crc32.ChecksumIEEE(out[start:]))
	return append(out, c[:]...)
}

// PNGInfo returns a PNG's pixel size and dpi (pHYs; 0 when absent).
func PNGInfo(b []byte) (w, h int, dpi float64, err error) {
	cfg, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return 0, 0, 0, err
	}
	pos := len(pngSig)
	for pos+8 <= len(b) {
		n := int(binary.BigEndian.Uint32(b[pos:]))
		typ := string(b[pos+4 : pos+8])
		if typ == "pHYs" && n == 9 && pos+17 <= len(b) && b[pos+16] == 1 {
			dpi = float64(binary.BigEndian.Uint32(b[pos+8:])) * 0.0254
			break
		}
		if typ == "IDAT" || typ == "IEND" {
			break
		}
		pos += 12 + n
	}
	return cfg.Width, cfg.Height, dpi, nil
}

// RasterSVG wraps a PNG in an SVG document of its physical size (CSS px at
// 96 per inch), for the SVG export of figures R drew as PNG.
func RasterSVG(pngData []byte) ([]byte, error) {
	w, h, dpi, err := PNGInfo(pngData)
	if err != nil {
		return nil, err
	}
	if dpi <= 0 {
		dpi = 96
	}
	cw, ch := float64(w)*96/dpi, float64(h)*96/dpi
	href := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngData)
	return []byte(fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="%s" height="%s" viewBox="0 0 %s %s"><image x="0" y="0" width="%s" height="%s" preserveAspectRatio="none" href="%s" xlink:href="%s"/></svg>`,
		ff(cw), ff(ch), ff(cw), ff(ch), ff(cw), ff(ch), href, href)), nil
}

// decodeDataURI decodes "data:image/png;base64,…" (or jpeg).
func decodeDataURI(uri string) (image.Image, error) {
	i := bytes.IndexByte([]byte(uri), ',')
	if i < 0 || !bytes.Contains([]byte(uri[:i]), []byte("base64")) {
		return nil, errors.New("unsupported image href")
	}
	raw, err := base64.StdEncoding.DecodeString(uri[i+1:])
	if err != nil {
		return nil, err
	}
	img, _, err := image.Decode(bytes.NewReader(raw))
	return img, err
}
