package main

import (
	"bufio"
	"encoding/csv"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/paths"
)

// Test data (demo_data, see its README) is read-only. Projects never point at
// it: the user adds an .imzML from it like any other data, and the import
// copies the files into the project. The Tools page reads demo_data_tools in place.
func (a *App) demoDir() string {
	if d := a.currentSettings().DemoDataDir; d != "" {
		return d
	}
	return paths.DefaultDemoDataDir()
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
