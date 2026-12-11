package project

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"msi2function/internal/paths"
)

func doneAll(p *Project) {
	z := 0
	for _, s := range StepDefs {
		p.Steps[s.ID] = &StepState{Status: Done, LastRun: "r-" + s.ID, Exit: &z}
	}
}

func statuses(p *Project) []string {
	var out []string
	for _, s := range StepDefs {
		if st := p.Steps[s.ID]; st != nil {
			out = append(out, st.Status)
		} else {
			out = append(out, "")
		}
	}
	return out
}

func eq(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func withLabels(p *Project) *Project {
	p.Labels = &Labels{File: "data/labels.tsv", Regions: []Region{{Name: "periportal", Pixels: 10}, {Name: "pericentral", Pixels: 12}, {Name: "VESSEL", Pixels: 3}}}
	return p
}

// msidataset >= 0.2.1.9002 caches per stage: a region choice re-runs from step 02.
func TestStaleOnS2RegionsMarksFromS2(t *testing.T) {
	p := withLabels(New("x", "x", 4, time.Now()))
	doneAll(p)
	changed, err := ApplyParams(p, "s2", []byte(`{"reference":"periportal","comparison":"pericentral","exclude":["VESSEL"]}`))
	if err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	if want := []string{Done, Stale, Stale, Stale, Stale, Stale}; !eq(statuses(p), want) {
		t.Errorf("statuses = %v", statuses(p))
	}
	// Only the method changes: stored, nothing stale.
	doneAll(p)
	changed, err = ApplyParams(p, "s2", []byte(`{"reference":"periportal","comparison":"pericentral","exclude":["VESSEL"],"method":"import"}`))
	if err != nil || !changed || p.Params.S2.Method != "import" || statuses(p)[1] != Done {
		t.Errorf("method change: changed=%v err=%v method=%q statuses=%v", changed, err, p.Params.S2.Method, statuses(p))
	}
	if _, err := ApplyParams(p, "s2", []byte(`{"method":"magic"}`)); err == nil {
		t.Error("unknown method accepted")
	}
	// Same values again (exclude order differs): no change, nothing stale.
	doneAll(p)
	changed, _ = ApplyParams(p, "s2", []byte(`{"reference":"periportal","comparison":"pericentral","exclude":["VESSEL"]}`))
	if changed || statuses(p)[0] != Done {
		t.Errorf("unchanged params must not mark stale: %v", statuses(p))
	}
}

func TestStaleOnIonModeMarksFromS4(t *testing.T) {
	p := New("x", "x", 4, time.Now())
	doneAll(p)
	if _, err := ApplyParams(p, "s4", []byte(`{"ionMode":"positive","workers":4}`)); err != nil {
		t.Fatal(err)
	}
	if !eq(statuses(p), []string{Done, Done, Done, Stale, Stale, Stale}) {
		t.Errorf("statuses = %v", statuses(p))
	}
}

func TestStaleOnS4ParamMarksDownstream(t *testing.T) {
	p := New("x", "x", 4, time.Now())
	if _, err := ApplyParams(p, "s4", []byte(`{"ionMode":"negative","workers":4}`)); err != nil {
		t.Fatal(err)
	}
	doneAll(p)
	p.Steps["s2"].Status = Failed
	p.Steps["s6"].Status = Insufficient
	if _, err := ApplyParams(p, "s4", []byte(`{"ionMode":"negative","workers":4,"minRho":0.7}`)); err != nil {
		t.Fatal(err)
	}
	if want := []string{Done, Failed, Done, Stale, Stale, Stale}; !eq(statuses(p), want) {
		t.Errorf("statuses = %v, want %v", statuses(p), want)
	}
	// workers do not change results: nothing becomes stale
	doneAll(p)
	if changed, err := ApplyParams(p, "s4", []byte(`{"ionMode":"negative","workers":8,"minRho":0.7}`)); err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	if want := []string{Done, Done, Done, Done, Done, Done}; !eq(statuses(p), want) {
		t.Errorf("workers only: statuses = %v", statuses(p))
	}
}

func TestParams36(t *testing.T) {
	p := New("x", "x", 4, time.Now())
	doneAll(p)
	if _, err := ApplyParams(p, "s3", []byte(`{"log2fc":0.5}`)); err != nil {
		t.Fatal(err)
	}
	if got := p.EffectiveS3(); got.Log2FC != 0.5 || got.FDR != 0.05 || got.PAdjust != "BH" || got.TilePixels != 20 {
		t.Errorf("s3 defaults not filled: %+v", got)
	}
	if want := []string{Done, Done, Stale, Stale, Stale, Stale}; !eq(statuses(p), want) {
		t.Errorf("s3 change: %v", statuses(p))
	}
	doneAll(p)
	if _, err := ApplyParams(p, "s6", []byte(`{"kMode":"fixed","k":6}`)); err != nil {
		t.Fatal(err)
	}
	if want := []string{Done, Done, Done, Done, Done, Stale}; !eq(statuses(p), want) {
		t.Errorf("s6 change: %v", statuses(p))
	}
	for step, raw := range map[string]string{
		"s3": `{"fdr":2}`, "s5": `{"weights":{"ms1":1}}`, "s6": `{"kMin":9,"kMax":4}`,
	} {
		if _, err := ApplyParams(p, step, []byte(raw)); err == nil {
			t.Errorf("%s %s should fail", step, raw)
		}
	}
	// adducts of the other ion mode are dropped; all = empty
	if _, err := ApplyParams(p, "s4", []byte(`{"ionMode":"negative","adducts":["[M-H]-","[M+H]+"]}`)); err != nil {
		t.Fatal(err)
	}
	if a := p.Params.S4.Adducts; len(a) != 1 || a[0] != "[M-H]-" {
		t.Errorf("adducts = %v", a)
	}
}

func TestParamValidation(t *testing.T) {
	p := withLabels(New("x", "x", 4, time.Now()))
	bad := map[string]string{
		"s2": `{"reference":"periportal","comparison":"periportal"}`,
		"s4": `{"ionMode":"neutral"}`,
		"s7": `{}`,
	}
	for step, raw := range bad {
		if _, err := ApplyParams(p, step, []byte(raw)); err == nil {
			t.Errorf("%s %s should fail", step, raw)
		}
	}
	if _, err := ApplyParams(p, "s2", []byte(`{"reference":"periportal","comparison":"nowhere"}`)); err == nil {
		t.Error("unknown region should fail")
	}
	// exclude is cleaned and never nil
	ApplyParams(p, "s2", []byte(`{"reference":"periportal","comparison":"pericentral","exclude":["periportal",""," VESSEL ","VESSEL"]}`))
	if ex := p.Params.S2.Exclude; len(ex) != 1 || ex[0] != "VESSEL" {
		t.Errorf("exclude = %q", ex)
	}
	ApplyParams(p, "s2", []byte(`{"reference":"pericentral","comparison":"periportal"}`))
	if p.Params.S2.Exclude == nil {
		t.Error("exclude must be [] not nil")
	}
}

func TestPlanParamDoesNotMarkStale(t *testing.T) {
	p := New("x", "x", 4, time.Now())
	doneAll(p)
	changed, err := ApplyParams(p, "plan", []byte(`{"plan":["s3","s1","s2"]}`))
	if err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	if !eq(p.Plan, []string{"s1", "s2", "s3"}) || statuses(p)[0] != Done || statuses(p)[5] != Done {
		t.Errorf("plan=%v statuses=%v", p.Plan, statuses(p))
	}
	if _, err := ApplyParams(p, "plan", []byte(`{"plan":["s7"]}`)); err == nil {
		t.Error("unknown step in plan must fail")
	}
}

func TestView(t *testing.T) {
	p := New("x", "x", 4, time.Now())
	v := View(p, Requirements{MsiInstalled: true})
	if v.Steps["s1"].Status != Blocked || v.Steps["s1"].Reason != "data" {
		t.Errorf("s1 = %+v", v.Steps["s1"])
	}
	p.Data = &Data{Format: "imzml", Files: []string{"data/a.imzML", "data/a.ibd"}}
	v = View(p, Requirements{MsiInstalled: true})
	if v.Steps["s1"].Status != Ready || v.Steps["s2"].Reason != "labels" {
		t.Errorf("s1=%+v s2=%+v", v.Steps["s1"], v.Steps["s2"])
	}
	withLabels(p)
	p.Params.S2 = &S2Params{Reference: "periportal", Comparison: "pericentral", Exclude: []string{}}
	z := 0
	p.Steps["s1"] = &StepState{Status: Done, Exit: &z}
	v = View(p, Requirements{MsiInstalled: true})
	if v.Steps["s2"].Status != Ready || v.Steps["s3"].Reason != "upstream" || v.Steps["s4"].Reason != "tool:ref" {
		t.Errorf("s2=%+v s3=%+v s4=%+v", v.Steps["s2"], v.Steps["s3"], v.Steps["s4"])
	}
	p.Plan = []string{"s1", "s2", "s3"}
	v = View(p, Requirements{MsiInstalled: true, RefInstalled: true})
	if v.Steps["s4"].Status != Off {
		t.Errorf("s4 = %+v", v.Steps["s4"])
	}
	if p.Steps["s2"] != nil {
		t.Error("View must not modify the stored project")
	}
	if v2 := View(p, Requirements{}); v2.Steps["s1"].Status != Done {
		t.Error("stored results win over requirements")
	}
}

func TestStoreCRUD(t *testing.T) {
	l := paths.Layout{Root: t.TempDir()}
	s := NewStore(l)
	a, err := s.Create("Liver demo", "", 4)
	if err != nil || a.ID != "liver-demo" {
		t.Fatalf("a=%+v err=%v", a, err)
	}
	if _, err := s.Create("liver demo", "", 4); err == nil {
		t.Error("duplicate name in the same location accepted")
	}
	b, err := s.Create("Liver-demo", "", 4) // different name, same folder slug
	if err != nil || b.ID != "liver-demo-2" {
		t.Errorf("slug clash id = %v err=%v", b, err)
	}
	c, err := s.Create("肝脏 项目", "", 4)
	if err != nil || !paths.SafeID(c.ID) || c.Name != "肝脏 项目" {
		t.Fatalf("c=%+v err=%v", c, err)
	}
	if _, err := s.Rename(c.ID, "新名字 with space"); err != nil {
		t.Fatal(err)
	}
	got, _ := s.Get(c.ID)
	if got.Name != "新名字 with space" || got.Params.S4.IonMode != "negative" {
		t.Errorf("got %+v", got)
	}
	list, _ := s.List()
	if len(list) != 3 {
		t.Errorf("list = %d", len(list))
	}
	s.Update(a.ID, func(p *Project) error { p.Steps["s1"] = &StepState{Status: Running}; return nil })
	s.RecoverInterrupted()
	got, _ = s.Get(a.ID)
	if got.Steps["s1"].Status != Stopped {
		t.Errorf("running not recovered: %+v", got.Steps["s1"])
	}
	if _, err := s.Delete(a.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get(a.ID); err == nil {
		t.Error("deleted project still readable")
	}
	if _, err := s.Get("../etc"); err == nil {
		t.Error("bad id must fail")
	}
}

// A new project (no labels, no s2) must still give the UI both parameter
// objects: the Workflow page reads params.s2 directly (Mac test 2026-12-08).
func TestViewFillsDefaultParams(t *testing.T) {
	p := New("p1", "x", 4, time.Now())
	p.Params.S4 = nil
	v := View(p, Requirements{MsiInstalled: true})
	if v.Params.S2 == nil || v.Params.S2.Exclude == nil || v.Params.S4 == nil || v.Params.S4.IonMode != "negative" {
		t.Fatalf("view params = %+v", v.Params)
	}
	if p.Params.S2 != nil || p.Params.S4 != nil {
		t.Fatal("View must not change the stored project")
	}
	b, _ := json.Marshal(v)
	if !strings.Contains(string(b), `"s2":{"reference":"","comparison":"","exclude":[],"method":"segmentation"}`) {
		t.Fatalf("json = %s", b)
	}
	if v.Steps["s2"].Status != Blocked {
		t.Fatalf("s2 status = %s", v.Steps["s2"].Status)
	}
}

func TestDefaultS2(t *testing.T) {
	got := DefaultS2([]Region{{Name: "VESSEL", Pixels: 9000}, {Name: "medulla", Pixels: 2134}, {Name: "cortex", Pixels: 3072}})
	if got == nil || got.Reference != "cortex" || got.Comparison != "medulla" || len(got.Exclude) != 1 || got.Exclude[0] != "VESSEL" {
		t.Fatalf("DefaultS2 = %+v", got)
	}
	if DefaultS2([]Region{{Name: "cortex", Pixels: 10}, {Name: "VESSEL", Pixels: 5}}) != nil {
		t.Fatal("one usable region must give nil")
	}
}

func TestDeleteUndelete(t *testing.T) {
	l := paths.Layout{Root: t.TempDir()}
	_ = l.Ensure()
	s := NewStore(l)
	p, err := s.Create("Undo me", "", 1)
	if err != nil {
		t.Fatal(err)
	}
	d, err := s.Delete(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ps, _ := s.List(); len(ps) != 0 {
		t.Fatalf("deleted project still listed: %d", len(ps))
	}
	if left := s.LeftoverDeleted(); len(left) != 1 || left[0].ID != p.ID {
		t.Fatalf("staged deletion not found: %+v", left)
	}
	if err := s.Undelete(d); err != nil {
		t.Fatal(err)
	}
	if q, err := s.Get(p.ID); err != nil || q.Name != "Undo me" {
		t.Fatalf("not restored: %v", err)
	}
	if left := s.LeftoverDeleted(); len(left) != 0 {
		t.Fatalf("staging not cleaned: %+v", left)
	}
}
