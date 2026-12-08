package main

import (
	"embed"
	"encoding/json"
	"os"
	"path/filepath"

	"msi2function/internal/apperr"
	"msi2function/internal/project"
)

// Negative-ion demo data (SIMULATED kidney-like section, 2026-12-08), made by
// tools/msidataset/demo_negative/make_demo_negative.R. Shipped inside the app
// so a new user can run all six steps without their own data.
//
//go:embed tools/msidataset/demo_negative/pixels.csv tools/msidataset/demo_negative/mz.tsv tools/msidataset/demo_negative/labels.tsv
var demoFS embed.FS

const demoDir = "tools/msidataset/demo_negative"

// CreateDemoProject creates a project from the bundled negative-ion demo:
// data, region labels and parameters (cortex vs medulla, VESSEL excluded,
// negative mode) are filled in, so "Run all" works straight away.
func (a *App) CreateDemoProject() (*project.Project, error) {
	tmp, err := os.MkdirTemp("", "msi2function-demo-")
	if err != nil {
		return nil, apperr.New("无法准备示例数据。", err)
	}
	defer os.RemoveAll(tmp)
	for _, n := range []string{"pixels.csv", "mz.tsv", "labels.tsv"} {
		b, err := demoFS.ReadFile(demoDir + "/" + n)
		if err != nil {
			return nil, apperr.New("示例数据缺失。", err)
		}
		if err := os.WriteFile(filepath.Join(tmp, n), b, 0o644); err != nil {
			return nil, apperr.New("无法准备示例数据。", err)
		}
	}
	p, err := a.store.Create(
		a.tr("示例：负离子模拟肾脏切片", "Demo: simulated kidney section (negative ion)"),
		a.tr("模拟数据，110 × 80 像素，皮质 / 髓质 / 血管，72 个 HMDB 化合物 + 16 个噪声特征。结果只用于熟悉流程。",
			"Simulated data, 110 × 80 pixels, cortex / medulla / vessels, 72 HMDB compounds + 16 noise features. For learning the workflow only."),
		a.currentSettings().Workers)
	if err != nil {
		return nil, err
	}
	if _, err := a.importData(p.ID, filepath.Join(tmp, "pixels.csv"), filepath.Join(tmp, "mz.tsv")); err != nil {
		return nil, err
	}
	if p, err = a.store.Get(p.ID); err != nil {
		return nil, err
	}
	if _, err := a.importLabels(p, filepath.Join(tmp, "labels.tsv")); err != nil {
		return nil, err
	}
	s2, _ := json.Marshal(map[string]any{"reference": "cortex", "comparison": "medulla", "exclude": []string{"VESSEL"}})
	s4, _ := json.Marshal(map[string]any{"ionMode": "negative", "workers": a.currentSettings().Workers})
	q, err := a.store.Update(p.ID, func(q *project.Project) error {
		if _, err := project.ApplyParams(q, "s2", s2); err != nil {
			return err
		}
		_, err := project.ApplyParams(q, "s4", s4)
		return err
	})
	if err != nil {
		return nil, err
	}
	return a.view(q), nil
}
