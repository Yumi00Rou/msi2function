package project

import (
	"os"
	"path/filepath"
	"testing"

	"msi2function/internal/paths"
)

func TestCreateAtOtherLocation(t *testing.T) {
	root, elsewhere := t.TempDir(), t.TempDir()
	l := paths.Layout{Root: root}
	l.Ext = paths.LoadLocations(l.LocationsFile())
	if err := l.Ensure(); err != nil {
		t.Fatal(err)
	}
	s := NewStore(l)
	in, err := s.CreateAt("Inside", "", "", 4)
	if err != nil {
		t.Fatal(err)
	}
	out, err := s.CreateAt("Outside", "", elsewhere, 4)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(elsewhere, out.ID); l.Project(out.ID) != want {
		t.Fatalf("project dir = %s, want %s", l.Project(out.ID), want)
	}
	if _, err := os.Stat(filepath.Join(elsewhere, out.ID, "project.json")); err != nil {
		t.Fatal(err)
	}
	// A fresh Layout reads locations.json back.
	l2 := paths.Layout{Root: root}
	l2.Ext = paths.LoadLocations(l2.LocationsFile())
	ps, err := NewStore(l2).List()
	if err != nil || len(ps) != 2 {
		t.Fatalf("List = %d projects, err %v", len(ps), err)
	}
	// The same name in the same place is refused; elsewhere it is fine.
	if _, err := s.CreateAt("outside", "", elsewhere, 4); err == nil {
		t.Fatal("duplicate name in the same location accepted")
	}
	if _, err := s.CreateAt("Outside", "", "", 4); err != nil {
		t.Fatalf("same name in another location: %v", err)
	}
	d, err := s.Delete(out.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := PurgeDeleted(d); err != nil {
		t.Fatal(err)
	}
	if _, ok := l.Ext.Get(out.ID); ok {
		t.Fatal("deleted project still recorded")
	}
	if _, err := os.Stat(filepath.Join(elsewhere, out.ID)); !os.IsNotExist(err) {
		t.Fatal("project folder not removed")
	}
	if _, err := s.CreateAt("Bad", "", "relative/dir", 4); err == nil {
		t.Fatal("relative location accepted")
	}
	if _, err := s.CreateAt("Missing", "", filepath.Join(elsewhere, "nope"), 4); err == nil {
		t.Fatal("missing location accepted")
	}
	_ = in
}
