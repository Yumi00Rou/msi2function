package paths

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

// Locations records projects created outside <root>/projects (the New project
// dialog's Location field). It is shared by every copy of a Layout and saved
// as <root>/locations.json: {"<project id>": "<absolute project folder>"}.
type Locations struct {
	mu   sync.Mutex
	file string
	dirs map[string]string
}

// LoadLocations reads file; a missing or unreadable file means "none".
func LoadLocations(file string) *Locations {
	l := &Locations{file: file, dirs: map[string]string{}}
	if b, err := os.ReadFile(file); err == nil {
		_ = json.Unmarshal(b, &l.dirs)
	}
	for id, d := range l.dirs {
		if !SafeID(id) || !filepath.IsAbs(d) {
			delete(l.dirs, id)
		}
	}
	return l
}

// Get returns the folder of a project kept outside <root>/projects.
func (l *Locations) Get(id string) (string, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	d, ok := l.dirs[id]
	return d, ok
}

// IDs lists the recorded project ids, sorted.
func (l *Locations) IDs() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]string, 0, len(l.dirs))
	for id := range l.dirs {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// Set records dir as the folder of project id and saves the file.
func (l *Locations) Set(id, dir string) error {
	if !SafeID(id) || !filepath.IsAbs(dir) {
		return errors.New("bad project location")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.dirs[id] = filepath.Clean(dir)
	return l.saveLocked()
}

// Remove forgets project id.
func (l *Locations) Remove(id string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, ok := l.dirs[id]; !ok {
		return nil
	}
	delete(l.dirs, id)
	return l.saveLocked()
}

func (l *Locations) saveLocked() error {
	if l.file == "" {
		return nil
	}
	b, err := json.MarshalIndent(l.dirs, "", "  ")
	if err != nil {
		return err
	}
	tmp := l.file + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, l.file)
}
