package toolsrv

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestBlocksAndCode(t *testing.T) {
	src := filepath.Join("..", "..", "tools", "msidataset", "msi_tools.R")
	b, err := os.ReadFile(src)
	if err != nil {
		t.Fatal(err)
	}
	blocks := Blocks(string(b))
	for _, deps := range codeDeps {
		for _, d := range deps {
			if !strings.Contains(blocks[d], d+" <- function(") {
				t.Errorf("block %s missing or wrong", d)
			}
		}
	}
	if got := rCells([]any{5.0, 1.0, 2.0, 3.0, 9.0, 10.0}); got != "c(1:3, 5, 9:10)" {
		t.Errorf("rCells = %s", got)
	}
	code, err := Code(src, `C:\data\a.imzML`, "diff", json.RawMessage(`{"cells_a":[1,2,3],"cells_b":[7,8],"method":"t","fc":1,"padj":0.05,"top_n":30}`))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`ds <- mt_load("C:/data/a.imzML")`, "cells_a <- c(1:3)", "cells_b <- c(7:8)",
		`res <- mt_diff(ds, cells_a, cells_b, method = "t", fc = 1, padj = 0.05, top_n = 30L)`, "mt_diff <- function("} {
		if !strings.Contains(code, want) {
			t.Errorf("code lacks %q", want)
		}
	}
}

// TestWorkerIntegration drives the real R worker. Set TOOLS_IT_RSCRIPT, TOOLS_IT_RLIBS
// and TOOLS_IT_DATA (an .imzML with its .ibd) to run it.
func TestWorkerIntegration(t *testing.T) {
	rscript, data := os.Getenv("TOOLS_IT_RSCRIPT"), os.Getenv("TOOLS_IT_DATA")
	if rscript == "" || data == "" {
		t.Skip("set TOOLS_IT_RSCRIPT and TOOLS_IT_DATA")
	}
	dir, _ := filepath.Abs(filepath.Join("..", "..", "tools", "msidataset"))
	cache := t.TempDir()
	var progress []Progress
	s := &Server{
		Command: func() (string, []string, []string, error) {
			return rscript, []string{filepath.Join(dir, "tools_worker.R"), "--cache", cache}, []string{"R_LIBS=" + os.Getenv("TOOLS_IT_RLIBS")}, nil
		},
		Emit: func(name string, p any) { progress = append(progress, p.(Progress)) },
	}
	defer s.Close()
	info, err := s.Load(data, 4)
	if err != nil {
		t.Fatalf("load: %v\n%s", err, strings.Join(s.Log(), "\n"))
	}
	var ds struct {
		Width, Height, Pixels, Peaks int
		MzMin                        float64 `json:"mz_min"`
	}
	_ = json.Unmarshal(info, &ds)
	if ds.Pixels == 0 || ds.Peaks == 0 || len(progress) == 0 {
		t.Fatalf("info %s, %d progress events", info, len(progress))
	}
	params := json.RawMessage(`{"mz":[` + jsonNum(ds.MzMin+1) + `],"tol":20,"unit":"ppm","normalize":"tic","upper":0.99}`)
	start := time.Now()
	img, err := s.Run("ion_image", params, 4)
	if err != nil {
		t.Fatal(err)
	}
	if d := time.Since(start); d > 3*time.Second {
		t.Errorf("ion image took %v", d)
	}
	for _, c := range []struct{ cmd, p string }{
		{"mean_spectrum", `{"n_peaks":20}`},
		{"segment", `{"method":"kmeans","k":3,"seed":1,"r":1,"s":3}`},
		{"roi_stats", `{"rois":[{"name":"a","cells":[0,1,2,3]}],"mz":` + jsonNum(ds.MzMin+1) + `}`},
		{"diff", `{"cells_a":[0,1,2,3,4,5],"cells_b":[10,11,12,13,14,15],"method":"t","fc":1,"padj":0.05}`},
	} {
		if _, err := s.Run(c.cmd, json.RawMessage(c.p), 4); err != nil && !strings.Contains(err.Error(), "at least 3 pixels") {
			t.Errorf("%s: %v", c.cmd, err)
		}
	}

	// Cancel during a run: the request fails with ErrCancelled and the next run reloads.
	go func() { time.Sleep(400 * time.Millisecond); s.Cancel() }()
	_, err = s.Run("segment", json.RawMessage(`{"method":"ssc","k":4,"seed":1}`), 4)
	if err != nil && !errors.Is(err, ErrCancelled) {
		t.Errorf("cancelled run: %v", err)
	}
	if _, err := s.Run("ion_image", params, 4); err != nil {
		t.Fatalf("run after cancel: %v", err)
	}
	// Cancel while idle, then load straight away (the Tools page does this on "Change dataset").
	s.Cancel()
	if _, err := s.Load(data, 4); err != nil {
		t.Fatalf("load right after cancel: %v", err)
	}

	// The R code view reproduces the app's ion image.
	code, err := Code(filepath.Join(dir, "msi_tools.R"), data, "ion_image", params)
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(t.TempDir(), "check.R")
	res := filepath.ToSlash(filepath.Join(filepath.Dir(out), "res.json"))
	code += "\njsonlite::write_json(res, \"" + res + "\", auto_unbox = TRUE, digits = 6, na = \"null\")\n"
	if err := os.WriteFile(out, []byte(code), 0o644); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(rscript, out)
	cmd.Env = append(os.Environ(), "R_LIBS="+os.Getenv("TOOLS_IT_RLIBS"))
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("generated code failed: %v\n%s", err, b)
	}
	b, _ := os.ReadFile(filepath.FromSlash(res))
	var a, c struct{ Layers []struct{ Values []*float64 } }
	_ = json.Unmarshal(img, &a)
	_ = json.Unmarshal(b, &c)
	if len(a.Layers) != 1 || len(c.Layers) != 1 || len(a.Layers[0].Values) != len(c.Layers[0].Values) {
		t.Fatalf("layers differ: app %d, script %d", len(a.Layers), len(c.Layers))
	}
	for i, v := range a.Layers[0].Values {
		w := c.Layers[0].Values[i]
		if (v == nil) != (w == nil) || (v != nil && abs(*v-*w) > 1e-6*(1+abs(*v))) {
			t.Fatalf("value %d differs: %v vs %v", i, v, w)
		}
	}
	_ = runtime.GOOS
}

func jsonNum(f float64) string { b, _ := json.Marshal(f); return string(b) }

func abs(x float64) float64 {
	if x < 0 {
		return -x
	}
	return x
}
