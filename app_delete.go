package main

import (
	"log"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/project"
)

// UndoWindow is how long a deleted project can be restored from the app before
// its folder goes to the system recycle bin (where it can still be restored by hand).
const UndoWindow = 8 * time.Second

type pendingDelete struct {
	d     *project.Deleted
	timer *time.Timer
}

var (
	delMu    sync.Mutex
	deletes  = map[string]*pendingDelete{}
	delToken atomic.Int64
)

// DeleteProject takes the project out of the list at once and returns a token
// for UndoDeleteProject. After UndoWindow the folder goes to the recycle bin.
func (a *App) DeleteProject(id string) (string, error) {
	if err := a.ensureIdle(id); err != nil {
		return "", err
	}
	d, err := a.store.Delete(id)
	if err != nil {
		return "", err
	}
	tok := strconv.FormatInt(delToken.Add(1), 10)
	pd := &pendingDelete{d: d}
	delMu.Lock()
	deletes[tok] = pd
	delMu.Unlock()
	pd.timer = time.AfterFunc(UndoWindow+500*time.Millisecond, func() { purgeToken(tok) })
	return tok, nil
}

// UndoDeleteProject restores a project deleted less than UndoWindow ago.
func (a *App) UndoDeleteProject(token string) (*project.Project, error) {
	delMu.Lock()
	pd, ok := deletes[token]
	if ok {
		delete(deletes, token)
	}
	delMu.Unlock()
	if !ok || !pd.timer.Stop() {
		return nil, apperr.Msg("已经过了撤销时间，项目已移入回收站。")
	}
	if err := a.store.Undelete(pd.d); err != nil {
		return nil, err
	}
	p, err := a.store.Get(pd.d.ID)
	if err != nil {
		return nil, err
	}
	return a.view(p), nil
}

func purgeToken(tok string) {
	delMu.Lock()
	pd, ok := deletes[tok]
	delete(deletes, tok)
	delMu.Unlock()
	if ok {
		purge(pd.d)
	}
}

func purge(d *project.Deleted) {
	if err := project.PurgeDeleted(d); err != nil {
		log.Printf("project %s: could not move %s to the recycle bin: %v", d.ID, d.Staged, err)
	}
}

// flushDeletes sends every pending deletion to the recycle bin now (on quit),
// plus any left over from a session that crashed inside the undo window.
func (a *App) flushDeletes() {
	delMu.Lock()
	list := make([]*pendingDelete, 0, len(deletes))
	for tok, pd := range deletes {
		pd.timer.Stop()
		list = append(list, pd)
		delete(deletes, tok)
	}
	delMu.Unlock()
	for _, pd := range list {
		purge(pd.d)
	}
	for _, d := range a.store.LeftoverDeleted() {
		purge(d)
	}
}
