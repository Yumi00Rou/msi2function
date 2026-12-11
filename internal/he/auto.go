package he

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/proc"
)

// EnvPython is the development override for the Python with SimpleITK
// (e.g. D:\MSI2Function_dev\pyenv\Scripts\python.exe).
const EnvPython = "MSI2FUNCTION_PYTHON"

// Python is the command prefix that runs Python: a python executable, or
// micromamba run -p <env> python.
type Python struct {
	Name string
	Args []string
	Env  []string
}

// Command builds the command for python <args…>.
func (p Python) Command(ctx context.Context, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, p.Name, append(append([]string{}, p.Args...), args...)...)
	cmd.Env = append(os.Environ(), append([]string{"PYTHONIOENCODING=utf-8", "PYTHONUTF8=1"}, p.Env...)...)
	return cmd
}

// String is the command as one line (R code tab).
func (p Python) String() string {
	return strings.Join(append([]string{p.Name}, p.Args...), " ")
}

// PythonStatus says whether Auto can run.
type PythonStatus struct {
	Available bool   `json:"available"`
	Python    string `json:"python,omitempty"`    // Python version
	SimpleITK string `json:"simpleitk,omitempty"` // SimpleITK version
	Message   string `json:"message,omitempty"`   // why not (Chinese; the app adds English)
	Detail    string `json:"detail,omitempty"`
}

// Check runs python and imports numpy and SimpleITK.
func Check(py Python) PythonStatus {
	const why = "自动配准需要分析环境中的 Python 和 SimpleITK，目前不可用；标志点配准仍可使用。"
	cmd := py.Command(context.Background(), "-c", "import sys, numpy, SimpleITK as s; print(sys.version.split()[0], s.Version_VersionString())")
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	p, err := proc.Start(cmd)
	if err != nil {
		return PythonStatus{Message: why, Detail: err.Error()}
	}
	select {
	case <-p.Done():
	case <-time.After(90 * time.Second):
		p.Stop()
		return PythonStatus{Message: why, Detail: "python did not answer within 90 s"}
	}
	if code, _ := p.Wait(); code != 0 {
		return PythonStatus{Message: why, Detail: strings.TrimSpace(errb.String())}
	}
	f := strings.Fields(out.String())
	if len(f) < 2 {
		return PythonStatus{Message: why, Detail: out.String()}
	}
	return PythonStatus{Available: true, Python: f[0], SimpleITK: f[1]}
}

// Request is he_register.py's request.json.
type Request struct {
	MSI       string  `json:"msi"`
	HE        string  `json:"he"`
	HEScale   float64 `json:"he_scale"` // original H&E pixels per registration-image pixel
	Init      *Affine `json:"init"`
	Transform string  `json:"transform"`
	Result    string  `json:"result"`
}

type scriptResult struct {
	Affine     Affine   `json:"affine"`
	Metric     *float64 `json:"metric"`
	Iterations int      `json:"iterations"`
	Stop       string   `json:"stop"`
	Tool       string   `json:"tool"`
	Version    string   `json:"version"`
}

// ErrCancelled is returned when ctx was cancelled.
var ErrCancelled = errors.New("cancelled")

// RunAuto writes req to reqPath and runs python script reqPath. The result
// is read from req.Result. Cancelling ctx stops the process tree.
func RunAuto(ctx context.Context, py Python, script, reqPath string, req Request) (*AutoInfo, []string, error) {
	if err := fsutil.WriteJSON(reqPath, req); err != nil {
		return nil, nil, apperr.New("配准文件写入失败。", err)
	}
	_ = os.Remove(req.Result)
	cmd := py.Command(context.Background(), script, reqPath)
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	p, err := proc.Start(cmd)
	if err != nil {
		return nil, nil, apperr.New("无法启动 Python。", err)
	}
	select {
	case <-p.Done():
	case <-ctx.Done():
		p.Stop()
		return nil, nil, ErrCancelled
	}
	code, _ := p.Wait()
	log := strings.Split(strings.TrimSpace(out.String()), "\n")
	if code != 0 {
		return nil, log, apperr.New("自动配准失败，详见日志。", errors.New(lastLines(log, 12)))
	}
	var r scriptResult
	if err := fsutil.ReadJSON(req.Result, &r); err != nil {
		return nil, log, apperr.New("自动配准没有写出结果。", err)
	}
	for _, row := range r.Affine {
		for _, v := range row {
			if math.IsNaN(v) || math.IsInf(v, 0) {
				return nil, log, apperr.Msg("自动配准的结果无效，请先放置几对标志点再试。")
			}
		}
	}
	if _, ok := r.Affine.Inverse(); !ok {
		return nil, log, apperr.Msg("自动配准的结果无效，请先放置几对标志点再试。")
	}
	return &AutoInfo{Affine: r.Affine, Metric: r.Metric, Iterations: r.Iterations, Stop: r.Stop, Tool: r.Tool, Version: r.Version, Init: req.Init != nil}, log, nil
}

func lastLines(l []string, n int) string {
	if len(l) > n {
		l = l[len(l)-n:]
	}
	return strings.Join(l, "\n")
}

// WriteMSIPNG writes grid values (row-major width × height, NaN = no pixel)
// as a 16-bit grey PNG scaled to the maximum (he_register.py normalises it again).
func WriteMSIPNG(path string, width, height int, values []float64) error {
	if len(values) != width*height {
		return apperr.Msg("MSI 图像的大小与数据网格不一致。")
	}
	hi := 0.0
	for _, v := range values {
		if !math.IsNaN(v) && v > hi {
			hi = v
		}
	}
	if hi <= 0 {
		hi = 1
	}
	img := image.NewGray16(image.Rect(0, 0, width, height))
	for i, v := range values {
		if math.IsNaN(v) || v < 0 {
			v = 0
		}
		img.SetGray16(i%width, i/width, color.Gray16{Y: uint16(math.Round(v / hi * 65535))})
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return apperr.New("配准文件写入失败。", err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return apperr.New("配准文件写入失败。", err)
	}
	if err := fsutil.WriteFileAtomic(path, buf.Bytes()); err != nil {
		return apperr.New("配准文件写入失败。", err)
	}
	return nil
}
