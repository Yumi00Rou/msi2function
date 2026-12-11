// Package regions turns every way of defining regions (an imported label
// table or label image, a segmentation) into the same output: one label per
// data pixel. Files in <project>/regions/:
//
//	coords.json      cached data pixel coordinates (data order)
//	labels_raw.tsv   x, y, region as imported or segmented ("unassigned" = no label)
//	labels.tsv       labels_raw.tsv with the region edits applied (the pipeline reads this)
//	regions.tsv      label_id, name, color, pixel_count of labels.tsv
//	segmentation.json the segmentation result shown in step 02 (segmentation only)
package regions

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
)

// Unassigned is the region of data pixels without a label.
const Unassigned = "unassigned"

// Coords are the data pixel positions in data order (the order msidataset
// reads them: spectrum order for imzML, row order for a pixel CSV).
type Coords struct {
	X, Y                      []int
	XMin, YMin, Width, Height int

	idxOnce sync.Once
	idx     map[[2]int]int
}

// Grid is the bounding box of the data coordinates.
type Grid struct {
	Width  int `json:"width"`
	Height int `json:"height"`
	XMin   int `json:"xmin"`
	YMin   int `json:"ymin"`
	Pixels int `json:"pixels"`
}

// Grid reports the bounding box and the pixel count.
func (c *Coords) Grid() Grid {
	return Grid{Width: c.Width, Height: c.Height, XMin: c.XMin, YMin: c.YMin, Pixels: len(c.X)}
}

// Cell is the 0-based row-major grid cell of pixel i, as in msi_tools.R:
// (y - ymin) * width + (x - xmin).
func (c *Coords) Cell(i int) int { return (c.Y[i]-c.YMin)*c.Width + c.X[i] - c.XMin }

// Index maps (x, y) to the pixel's position in data order.
func (c *Coords) Index() map[[2]int]int {
	c.idxOnce.Do(func() {
		c.idx = make(map[[2]int]int, len(c.X))
		for i := range c.X {
			c.idx[[2]int{c.X[i], c.Y[i]}] = i
		}
	})
	return c.idx
}

func (c *Coords) finish() error {
	if len(c.X) == 0 {
		return apperr.Msg("数据里没有找到像素坐标。")
	}
	c.XMin, c.YMin = c.X[0], c.Y[0]
	xmax, ymax := c.X[0], c.Y[0]
	for i := range c.X {
		c.XMin, xmax = min(c.XMin, c.X[i]), max(xmax, c.X[i])
		c.YMin, ymax = min(c.YMin, c.Y[i]), max(ymax, c.Y[i])
	}
	c.Width, c.Height = xmax-c.XMin+1, ymax-c.YMin+1
	if int64(c.Width)*int64(c.Height) > 1<<31 {
		return apperr.Msg("数据坐标范围太大，无法建立像素网格。")
	}
	return nil
}

// ---------------------------------------------------------------- imzML

const (
	accPosX = "IMS:1000050"
	accPosY = "IMS:1000051"
)

// ReadImzML streams an .imzML file and returns the position of every
// <spectrum> (cvParams IMS:1000050 / IMS:1000051, directly in the spectrum
// or in a referenceableParamGroup it references). The binary .ibd is not read.
func ReadImzML(path string) (*Coords, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, apperr.New("数据文件打不开。", err)
	}
	defer f.Close()
	c, err := scanImzML(bufio.NewReaderSize(f, 1<<20))
	if err != nil {
		return nil, err
	}
	return c, c.finish()
}

type pos struct {
	x, y       int
	hasX, hasY bool
}

func (p *pos) set(acc string, tag []byte) error {
	v := strings.TrimSpace(attr(tag, "value"))
	n, err := strconv.Atoi(v)
	if err != nil {
		f, ferr := strconv.ParseFloat(v, 64)
		if ferr != nil || f != float64(int(f)) {
			return fmt.Errorf("position %q", v)
		}
		n = int(f)
	}
	if acc == accPosX {
		p.x, p.hasX = n, true
	} else {
		p.y, p.hasY = n, true
	}
	return nil
}

func scanImzML(br *bufio.Reader) (*Coords, error) {
	c := &Coords{}
	groups := map[string]*pos{}
	var group *pos    // inside <referenceableParamGroup>
	var spec *pos     // inside <spectrum>
	var refs []string // param groups referenced by the current spectrum
	var tagBuf []byte // tag spanning several buffer reads
	bad := func(err error) error {
		return apperr.New(fmt.Sprintf("imzML 第 %d 个谱的像素坐标读不出来。", len(c.X)+1), err)
	}
	endSpectrum := func() error {
		p := *spec
		for _, r := range refs {
			if g := groups[r]; g != nil {
				if !p.hasX && g.hasX {
					p.x, p.hasX = g.x, true
				}
				if !p.hasY && g.hasY {
					p.y, p.hasY = g.y, true
				}
			}
		}
		if !p.hasX || !p.hasY {
			return bad(errors.New("no IMS:1000050/IMS:1000051 cvParam"))
		}
		c.X = append(c.X, p.x)
		c.Y = append(c.Y, p.y)
		spec, refs = nil, refs[:0]
		return nil
	}
	for {
		// Skip text up to the next tag.
		if _, err := br.ReadSlice('<'); err != nil {
			if errors.Is(err, bufio.ErrBufferFull) {
				continue
			}
			if errors.Is(err, io.EOF) {
				break
			}
			return nil, apperr.New("数据文件读不出来。", err)
		}
		tag, err := br.ReadSlice('>')
		if errors.Is(err, bufio.ErrBufferFull) {
			tagBuf = append(tagBuf[:0], tag...)
			for errors.Is(err, bufio.ErrBufferFull) {
				tag, err = br.ReadSlice('>')
				tagBuf = append(tagBuf, tag...)
			}
			tag = tagBuf
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return nil, apperr.New("数据文件读不出来。", err)
		}
		tag = tag[:len(tag)-1] // drop '>'
		if len(tag) == 0 {
			continue
		}
		switch tag[0] {
		case '?':
			continue
		case '!':
			// Comments may contain '>': read on to "-->".
			if bytes.HasPrefix(tag, []byte("!--")) {
				for !bytes.HasSuffix(tag, []byte("--")) {
					if tag, err = br.ReadSlice('>'); err != nil && !errors.Is(err, bufio.ErrBufferFull) {
						break
					}
					tag = bytes.TrimSuffix(tag, []byte(">"))
				}
			}
			continue
		case '/':
			switch string(bytes.TrimSpace(tag[1:])) {
			case "spectrum":
				if spec != nil {
					if err := endSpectrum(); err != nil {
						return nil, err
					}
				}
			case "referenceableParamGroup":
				group = nil
			}
			continue
		}
		selfClose := tag[len(tag)-1] == '/'
		switch tagName(tag) {
		case "referenceableParamGroup":
			group = &pos{}
			groups[attr(tag, "id")] = group
			if selfClose {
				group = nil
			}
		case "spectrum":
			spec = &pos{}
			if selfClose {
				if err := endSpectrum(); err != nil {
					return nil, err
				}
			}
		case "referenceableParamGroupRef":
			if spec != nil {
				refs = append(refs, attr(tag, "ref"))
			}
		case "cvParam":
			acc := attr(tag, "accession")
			if acc != accPosX && acc != accPosY {
				continue
			}
			target := spec
			if target == nil {
				target = group
			}
			if target == nil {
				continue
			}
			if err := target.set(acc, tag); err != nil {
				return nil, bad(err)
			}
		}
	}
	return c, nil
}

func tagName(tag []byte) string {
	end := bytes.IndexAny(tag, " \t\r\n/")
	if end < 0 {
		end = len(tag)
	}
	name := tag[:end]
	if i := bytes.IndexByte(name, ':'); i >= 0 { // namespace prefix
		name = name[i+1:]
	}
	return string(name)
}

// attr returns the value of attribute name in a start tag ("" if absent).
func attr(tag []byte, name string) string {
	for off := 0; ; {
		i := bytes.Index(tag[off:], []byte(name))
		if i < 0 {
			return ""
		}
		i += off
		j := i + len(name)
		off = j
		if i == 0 || !isSpace(tag[i-1]) {
			continue
		}
		for j < len(tag) && isSpace(tag[j]) {
			j++
		}
		if j >= len(tag) || tag[j] != '=' {
			continue
		}
		j++
		for j < len(tag) && isSpace(tag[j]) {
			j++
		}
		if j >= len(tag) || (tag[j] != '"' && tag[j] != '\'') {
			continue
		}
		q := tag[j]
		k := bytes.IndexByte(tag[j+1:], q)
		if k < 0 {
			return ""
		}
		return string(tag[j+1 : j+1+k])
	}
}

func isSpace(b byte) bool { return b == ' ' || b == '\t' || b == '\r' || b == '\n' }

// ---------------------------------------------------------------- pixel CSV

// ReadPixelCSV reads x and y (the first two columns) of a pixel CSV, the way
// read_msi_data() does (no header; a first line that is not numeric is skipped).
func ReadPixelCSV(path string) (*Coords, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, apperr.New("数据文件打不开。", err)
	}
	defer f.Close()
	br := bufio.NewReaderSize(f, 1<<20)
	c := &Coords{}
	var sep byte
	for line := 1; ; line++ {
		head, rest := br.ReadSlice('\n')
		if len(bytes.TrimSpace(head)) > 0 {
			if sep == 0 {
				sep = detectSep(head)
			}
			fields := bytes.SplitN(head, []byte{sep}, 3)
			var x, y int64
			var ex, ey error = errors.New("missing"), errors.New("missing")
			if len(fields) >= 2 {
				x, ex = parseCoord(string(fields[0]))
				y, ey = parseCoord(string(fields[1]))
			}
			switch {
			case ex == nil && ey == nil:
				c.X = append(c.X, int(x))
				c.Y = append(c.Y, int(y))
			case line == 1: // header
			default:
				return nil, apperr.Msg(fmt.Sprintf("像素表第 %d 行的 x、y 不是整数。", line))
			}
		}
		// Only the first two fields matter; skip the rest of a long line
		// (after parsing: ReadSlice reuses the buffer).
		for errors.Is(rest, bufio.ErrBufferFull) {
			_, rest = br.ReadSlice('\n')
		}
		if rest != nil {
			if errors.Is(rest, io.EOF) {
				break
			}
			return nil, apperr.New("数据文件读不出来。", rest)
		}
	}
	return c, c.finish()
}

func detectSep(line []byte) byte {
	best, n := byte(','), bytes.Count(line, []byte{','})
	for _, s := range []byte{'\t', ';'} {
		if k := bytes.Count(line, []byte{s}); k > n {
			best, n = s, k
		}
	}
	return best
}

func parseCoord(s string) (int64, error) {
	s = strings.TrimSpace(strings.Trim(strings.TrimSpace(s), `"`))
	if v, err := strconv.ParseInt(s, 10, 64); err == nil {
		return v, nil
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || f != float64(int64(f)) {
		return 0, fmt.Errorf("not an integer: %q", s)
	}
	return int64(f), nil
}

// ---------------------------------------------------------------- cache

type cacheFile struct {
	Source string `json:"source"`
	Size   int64  `json:"size"`
	Mtime  int64  `json:"mtime"`
	X      []int  `json:"x"`
	Y      []int  `json:"y"`
}

var (
	memMu sync.Mutex
	mem   = map[string]*Coords{}
)

// Load returns the coordinates of a data file ("imzml" or "csv"), cached in
// memory and in cacheFile (e.g. <project>/regions/coords.json). The cache is
// keyed by the data file's path, size and modification time.
func Load(dataPath, format, cachePath string) (*Coords, error) {
	fi, err := os.Stat(dataPath)
	if err != nil {
		return nil, apperr.New("找不到项目的数据文件。", err)
	}
	abs, _ := filepath.Abs(dataPath)
	key := fmt.Sprintf("%s|%d|%d", abs, fi.Size(), fi.ModTime().UnixNano())
	memMu.Lock()
	c := mem[key]
	memMu.Unlock()
	if c != nil {
		return c, nil
	}
	var cf cacheFile
	if cachePath != "" && fsutil.ReadJSON(cachePath, &cf) == nil && cf.Source == abs && cf.Size == fi.Size() &&
		cf.Mtime == fi.ModTime().UnixNano() && len(cf.X) == len(cf.Y) && len(cf.X) > 0 {
		c = &Coords{X: cf.X, Y: cf.Y}
		if err := c.finish(); err != nil {
			return nil, err
		}
	} else {
		if format == "csv" {
			c, err = ReadPixelCSV(dataPath)
		} else {
			c, err = ReadImzML(dataPath)
		}
		if err != nil {
			return nil, err
		}
		if cachePath != "" {
			_ = os.MkdirAll(filepath.Dir(cachePath), 0o755)
			_ = fsutil.WriteJSON(cachePath, cacheFile{Source: abs, Size: fi.Size(), Mtime: fi.ModTime().UnixNano(), X: c.X, Y: c.Y})
		}
	}
	memMu.Lock()
	mem[key] = c
	memMu.Unlock()
	return c, nil
}
