package shiny

import (
	"net"
	"net/http"
	"os"
	"strconv"
	"testing"
	"time"
)

// TestHelperProcess plays shiny::runApp: it listens on SHINY_PORT after a delay.
func TestHelperProcess(t *testing.T) {
	switch os.Getenv("SHINY_HELPER") {
	case "":
		return
	case "serve":
		time.Sleep(500 * time.Millisecond)
		l, err := net.Listen("tcp", "127.0.0.1:"+os.Getenv("SHINY_PORT"))
		if err != nil {
			os.Exit(2)
		}
		http.Serve(l, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("hello shiny")) }))
	case "crash":
		os.Stderr.WriteString("Error in library(shiny): there is no package called 'shiny'\n")
		os.Exit(1)
	}
}

func helperManager(mode string) *Manager {
	m := NewManager()
	m.Command = func(app App, port int) (string, []string) {
		os.Setenv("SHINY_HELPER", mode)
		os.Setenv("SHINY_PORT", strconv.Itoa(port))
		return os.Args[0], []string{"-test.run=^TestHelperProcess$"}
	}
	return m
}

func TestLaunchAndStop(t *testing.T) {
	defer os.Unsetenv("SHINY_HELPER")
	m := helperManager("serve")
	url, err := m.Launch(App{ID: "sha", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if again, _ := m.Launch(App{ID: "sha", Dir: t.TempDir()}); again != url {
		t.Errorf("relaunch of the same app should reuse %s, got %s", url, again)
	}
	m.Stop()
	if _, err := http.Get(url); err == nil {
		t.Error("app still answers after Stop")
	}
}

func TestLaunchCrash(t *testing.T) {
	defer os.Unsetenv("SHINY_HELPER")
	m := helperManager("crash")
	if _, err := m.Launch(App{ID: "shb", Dir: t.TempDir()}); err == nil {
		t.Fatal("crashing app must report an error")
	}
}

func TestRString(t *testing.T) {
	if got := rString(`C:\apps\it's`); got != `'C:\\apps\\it\'s'` {
		t.Errorf("rString = %s", got)
	}
	if p, err := FreePort(); err != nil || p <= 0 {
		t.Errorf("FreePort = %d %v", p, err)
	}
}
