package apperr

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Every literal message passed to apperr.Msg/New/Wrap or wrapCtx must have
// an English version, so the UI never shows Chinese in English mode.
func TestEnglishCoversAllMessages(t *testing.T) {
	re := regexp.MustCompile(`(?:apperr\.(?:Msg|New|Wrap)|wrapCtx)\((?:ctx, )?(?:fmt\.Sprintf\()?"([^"]*)"`)
	root := filepath.Join("..", "..")
	var missing []string
	seen := 0
	err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && (d.Name() == "node_modules" || d.Name() == "frontend" || d.Name() == ".git" || d.Name() == ".claude" || p == filepath.Join(root, "tools") || d.Name() == "build") {
			return filepath.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		for _, m := range re.FindAllStringSubmatch(string(b), -1) {
			seen++
			if _, ok := en[m[1]]; !ok {
				missing = append(missing, fmt.Sprintf("%s: %s", p, m[1]))
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if seen < 100 {
		t.Fatalf("only %d messages found: the scan is skipping files", seen)
	}
	if len(missing) > 0 {
		t.Fatalf("messages without English (add them to en.go):\n%s", strings.Join(missing, "\n"))
	}
}

func TestEnglishTemplates(t *testing.T) {
	cases := map[string]string{
		"导入已取消。": "Import cancelled.",
		fmt.Sprintf("标注文件里没有区域 %q。", "liver core"):                       `The label file has no region "liver core".`,
		fmt.Sprintf("标注文件第 %d 行与第 %d 行的坐标重复（x=%d, y=%d）。", 3, 9, 10, -2): "Label file rows 3 and 9 have the same coordinates (x=10, y=-2).",
		fmt.Sprintf("磁盘空间不足：需要约 %s，只剩 %s。", "1.2 GB", "300 MB"):          "Not enough disk space: about 1.2 GB needed, 300 MB free.",
		"不在表里的消息": "",
	}
	for zh, want := range cases {
		if got := English(zh); got != want {
			t.Errorf("English(%q) = %q, want %q", zh, got, want)
		}
	}
	var out map[string]string
	if err := json.Unmarshal([]byte(Msg("导入已取消。").Error()), &out); err != nil || out["messageEn"] != "Import cancelled." {
		t.Fatalf("Error() JSON = %v (%v)", out, err)
	}
}
