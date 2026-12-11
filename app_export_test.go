package main

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"msi2function/internal/exporter"
	"msi2function/internal/project"
	"msi2function/internal/settings"
)

const exportSVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#2f6fdb"/><text x="2" y="14" font-size="10">区域</text></svg>`

// TestExportBindings runs ExportBegin → ExportFigure → ExportFinish on a
// project with one finished step (synthetic run folder).
func TestExportBindings(t *testing.T) {
	t.Setenv("MSI2FUNCTION_RSCRIPT", "")
	root := t.TempDir()
	a := &App{imports: map[string]context.CancelFunc{}}
	a.settings = settings.Defaults()
	a.configure(root)
	p, err := a.CreateProject("Kidney neg", "")
	if err != nil {
		t.Fatal(err)
	}
	runID := "20261211-100000-s3"
	out := filepath.Join(a.layout.Run(p.ID, runID), "outputs")
	if err := os.MkdirAll(out, 0o755); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		"manifest.json":   `{"step":"s3","files":[{"name":"de_features.tsv","kind":"table","title":"Differential features"}]}`,
		"de_features.tsv": "id\tmz\nF1\t100.5\n",
		"../run.log":      "log line\n",
		"../config.json":  `{"step":"s3","pipeline":{"input":{"path":"x.imzML","format":"imzml","mz":null},"ion_mode":"negative"}}`,
	}
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(out, filepath.FromSlash(name)), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := a.store.Update(p.ID, func(p *project.Project) error {
		p.Steps["s3"] = &project.StepState{Status: project.Done, LastRun: runID}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	all := exporter.Parts{Figures: true, Tables: true, Code: true, Params: true, Logs: true}
	ses, err := a.ExportBegin(p.ID, exporter.Options{Steps: map[string]exporter.Parts{"s3": all}, PDF: true, Table: "xlsx", Repro: true, Report: true})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(ses.Path, filepath.Join(a.layout.Project(p.ID), "exports")) {
		t.Errorf("default dest = %s", ses.Path)
	}
	if err := a.ExportFigure(ses.ID, exporter.Figure{Step: "s3", Name: "volcano", Title: "Volcano", SVG: exportSVG}); err != nil {
		t.Fatal(err)
	}
	res, err := a.ExportFinish(ses.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, rel := range []string{
		"03_differences/Kidney_neg_step03_volcano.pdf",
		"03_differences/Kidney_neg_step03_tables.xlsx",
		"03_differences/Kidney_neg_step03_params.yaml",
		"03_differences/Kidney_neg_step03_run.log",
		"Kidney_neg_report.html",
		"reproducibility/sessionInfo.txt",
		"reproducibility/Kidney_neg_params.yaml",
	} {
		if _, err := os.Stat(filepath.Join(res.Path, filepath.FromSlash(rel))); err != nil {
			t.Errorf("missing %s", rel)
		}
	}
	y, _ := os.ReadFile(filepath.Join(res.Path, "03_differences", "Kidney_neg_step03_params.yaml"))
	if !strings.Contains(string(y), "ion_mode: negative") || !strings.Contains(string(y), "run: "+runID) {
		t.Errorf("step params.yaml:\n%s", y)
	}
	if _, err := a.ExportFinish(ses.ID); err == nil {
		t.Error("finished session still open")
	}
	if _, err := a.ExportBegin(p.ID, exporter.Options{}); err == nil {
		t.Error("empty export accepted")
	}
}

// TestExportReal exports a real project of a copied data root:
// EXPORT_REAL_ROOT=<data root> EXPORT_REAL_PROJECT=<id> (plus the MSI2FUNCTION_* dev
// variables for sessionInfo). Never point it at a data root in use: it writes exports/.
func TestExportReal(t *testing.T) {
	root, id := os.Getenv("EXPORT_REAL_ROOT"), os.Getenv("EXPORT_REAL_PROJECT")
	if root == "" || id == "" {
		t.Skip("set EXPORT_REAL_ROOT and EXPORT_REAL_PROJECT")
	}
	a := &App{imports: map[string]context.CancelFunc{}}
	a.settings = settings.Defaults()
	a.configure(root)
	all := exporter.Parts{Figures: true, Tables: true, Code: true, Params: true, Logs: true}
	steps := map[string]exporter.Parts{}
	for _, d := range project.StepDefs {
		steps[d.ID] = all
	}
	for _, zipped := range []bool{false, true} {
		ses, err := a.ExportBegin(id, exporter.Options{Steps: steps, PNG: 300, SVG: true, PDF: true, Table: "xlsx", Repro: true, Report: true, Zip: zipped})
		if err != nil {
			t.Fatal(err)
		}
		res, err := a.ExportFinish(ses.ID)
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("%s: %d files", res.Path, res.Files)
		if zipped {
			zr, err := zip.OpenReader(res.Path)
			if err != nil {
				t.Fatal(err)
			}
			zr.Close()
		}
	}
}
