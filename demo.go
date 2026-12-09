package main

import (
	"bufio"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/paths"
	"msi2function/internal/project"
)

// Demo data ships read-only in the bundled tools tree (tools/demo, see its
// README). Projects never point at it: UseDemoData / CreateProject copy the
// files into the project's data folder, so the demo can be rerun from scratch.

// demoSets maps the UI's choice to tools/demo/workflow/<name>.
var demoSets = map[string]struct{ name, ionMode string }{
	"neg": {"kidney_neg", "negative"},
	"pos": {"kidney_pos", "positive"},
}

func demoRoot() string { return filepath.Join(paths.BundledToolsDir(), "demo") }

// UseDemoData fills a project with a bundled demo ("neg" or "pos"): copies the
// imzML/ibd and labels, picks cortex vs medulla (VESSEL left out) and sets the
// ion mode, so Run all works straight away.
func (a *App) UseDemoData(projectID, kind string) (*project.Project, error) {
	set, ok := demoSets[kind]
	if !ok {
		return nil, apperr.Msg(fmt.Sprintf("未知示例数据 %s。", kind))
	}
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	dir := filepath.Join(demoRoot(), "workflow", set.name)
	imz := filepath.Join(dir, set.name+".imzML")
	if _, err := os.Stat(imz); err != nil {
		return nil, apperr.New("示例数据缺失。", err)
	}
	if _, err := a.importData(projectID, imz, ""); err != nil {
		return nil, err
	}
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	if _, err := a.importLabels(p, filepath.Join(dir, "labels.tsv")); err != nil {
		return nil, err
	}
	s2, _ := json.Marshal(map[string]any{"reference": "cortex", "comparison": "medulla", "exclude": []string{"VESSEL"}})
	s4, _ := json.Marshal(map[string]any{"ionMode": set.ionMode, "workers": a.currentSettings().Workers})
	q, err := a.store.Update(projectID, func(q *project.Project) error {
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

// csvFeatureColumns counts the intensity columns of a pixel CSV (x, y, TIC, then one per m/z).
func csvFeatureColumns(path string) (int, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	r := csv.NewReader(bufio.NewReader(f))
	r.FieldsPerRecord = -1
	rec, err := r.Read()
	if err != nil {
		return 0, err
	}
	return len(rec) - 3, nil
}

// mzListLength counts the m/z values the way run_stage.R reads them: the column
// named "mz" if there is one, otherwise the last column; header rows that are not
// numbers do not count.
func mzListLength(path string) (int, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	b, err := io.ReadAll(f)
	if err != nil {
		return 0, err
	}
	lines := strings.Split(strings.ReplaceAll(string(b), "\r\n", "\n"), "\n")
	split := func(s string) []string {
		return strings.FieldsFunc(s, func(r rune) bool { return r == '\t' || r == ',' || r == ';' || r == ' ' })
	}
	col := -1
	n := 0
	for i, line := range lines {
		fields := split(line)
		if len(fields) == 0 {
			continue
		}
		if i == 0 {
			for j, h := range fields {
				if strings.EqualFold(strings.Trim(h, `"`), "mz") {
					col = j
				}
			}
		}
		k := col
		if k < 0 || k >= len(fields) {
			k = len(fields) - 1
		}
		if _, err := strconv.ParseFloat(strings.Trim(fields[k], `"`), 64); err == nil {
			n++
		}
	}
	return n, nil
}

// checkCSVPair refuses a pixel CSV whose intensity columns do not match the m/z list
// (msidataset would stop in step 01 with "Dimensions or feature IDs are invalid").
func checkCSVPair(csvPath, mzPath string) error {
	nc, err := csvFeatureColumns(csvPath)
	if err != nil {
		return apperr.New("像素表读不出来。", err)
	}
	nm, err := mzListLength(mzPath)
	if err != nil {
		return apperr.New("m/z 列表文件读不出来。", err)
	}
	if nc != nm {
		return apperr.Msg(fmt.Sprintf("像素表有 %d 个强度列，m/z 列表有 %d 个值，两者必须一致。请检查是否选错了 m/z 列表。", nc, nm))
	}
	return nil
}
