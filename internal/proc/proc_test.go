package proc

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestHelperProcess(t *testing.T) {
	switch os.Getenv("PROC_HELPER") {
	case "":
		return
	case "exit7":
		fmt.Println("bye")
		os.Exit(7)
	case "parent":
		// Start a grandchild that would outlive us if the tree were not killed.
		c := exec.Command(os.Args[0], "-test.run=^TestHelperProcess$")
		c.Env = append(os.Environ(), "PROC_HELPER=sleep")
		c.Start()
		fmt.Printf("child %d\n", c.Process.Pid)
		time.Sleep(60 * time.Second)
	case "sleep":
		time.Sleep(60 * time.Second)
	}
	os.Exit(0)
}

func helper(mode string) *exec.Cmd {
	c := exec.Command(os.Args[0], "-test.run=^TestHelperProcess$")
	c.Env = append(os.Environ(), "PROC_HELPER="+mode)
	return c
}

func TestExitCode(t *testing.T) {
	c := helper("exit7")
	var out strings.Builder
	c.Stdout = &out
	p, err := Start(c)
	if err != nil {
		t.Fatal(err)
	}
	code, _ := p.Wait()
	if code != 7 || !strings.Contains(out.String(), "bye") || p.StoppedByUser() {
		t.Errorf("code=%d out=%q", code, out.String())
	}
}

func TestStopKillsTree(t *testing.T) {
	old := GracePeriod
	GracePeriod = 2 * time.Second
	defer func() { GracePeriod = old }()
	c := helper("parent")
	var out syncBuf
	c.Stdout = &out
	p, err := Start(c)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(20 * time.Second)
	for !strings.Contains(out.String(), "child") && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	var childPid int
	fmt.Sscanf(strings.TrimSpace(out.String()), "child %d", &childPid)
	if childPid == 0 {
		t.Fatalf("no grandchild: %q", out.String())
	}
	start := time.Now()
	p.Stop()
	if !p.StoppedByUser() || time.Since(start) > 10*time.Second {
		t.Errorf("stop took %s", time.Since(start))
	}
	time.Sleep(300 * time.Millisecond)
	if alive(childPid) {
		t.Errorf("grandchild %d survived Stop", childPid)
	}
	if Live() != 0 {
		t.Errorf("registry not empty: %d", Live())
	}
}

type syncBuf struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}
