package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

const usageDirectory = "/run/socks-usage"
const usageFile = "usage-v1.json"
const maxSnapshotBytes = 16 << 20
const heartbeatInterval = 10 * time.Minute

type userUsage struct {
	Username          string `json:"username"`
	UploadBytes       uint64 `json:"uploadBytes"`
	DownloadBytes     uint64 `json:"downloadBytes"`
	Connections       uint64 `json:"connections"`
	ActiveConnections uint64 `json:"activeConnections"`
}

type usageSnapshot struct {
	Version   int         `json:"version"`
	Epoch     string      `json:"epoch"`
	SampledAt int64       `json:"sampledAt"`
	Users     []userUsage `json:"users"`
}

type accounting struct {
	mu            sync.Mutex
	persistMu     sync.Mutex
	lastPublished time.Time
	directory     string
	epoch         string
	users         map[string]*userUsage
	dirty         bool
}

func loadAccounting(directory string) (*accounting, error) {
	a := &accounting{directory: directory, users: make(map[string]*userUsage), dirty: true}
	file, err := os.Open(filepath.Join(directory, usageFile))
	if errors.Is(err, os.ErrNotExist) {
		var epoch [16]byte
		if _, err := rand.Read(epoch[:]); err != nil {
			return nil, err
		}
		a.epoch = hex.EncodeToString(epoch[:])
		return a, a.flush()
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, maxSnapshotBytes+1))
	if err != nil || len(raw) > maxSnapshotBytes {
		return nil, errors.New("cannot read accounting snapshot")
	}
	var saved usageSnapshot
	if err := json.Unmarshal(raw, &saved); err != nil {
		return nil, errors.New("invalid accounting snapshot")
	}
	epochBytes, err := hex.DecodeString(saved.Epoch)
	if err != nil || len(epochBytes) != 16 || saved.Version != 1 || saved.SampledAt <= 0 || saved.Users == nil {
		return nil, errors.New("invalid accounting snapshot metadata")
	}
	a.epoch = saved.Epoch
	for i := range saved.Users {
		u := &saved.Users[i]
		if u.Username == "" || a.users[u.Username] != nil || u.ActiveConnections > u.Connections {
			return nil, errors.New("invalid accounting user")
		}
		u.ActiveConnections = 0 // Connections from the previous process are closed.
		a.users[u.Username] = u
	}
	return a, a.flush()
}

func (a *accounting) start(username string) *userUsage {
	a.mu.Lock()
	defer a.mu.Unlock()
	u := a.users[username]
	if u == nil {
		u = &userUsage{Username: username}
		a.users[username] = u
	}
	u.Connections++
	u.ActiveConnections++
	a.dirty = true
	return u
}

func (a *accounting) finish(u *userUsage) {
	a.mu.Lock()
	defer a.mu.Unlock()
	u.ActiveConnections--
	a.dirty = true
}

type countedWriter struct {
	writer io.Writer
	usage  *accounting
	total  *uint64
}

func (w countedWriter) Write(b []byte) (int, error) {
	n, err := w.writer.Write(b)
	if n > 0 {
		w.usage.mu.Lock()
		*w.total += uint64(n)
		w.usage.dirty = true
		w.usage.mu.Unlock()
	}
	return n, err
}

// Publish complete snapshots without holding the traffic lock during filesystem I/O.
func (a *accounting) flush() (err error) {
	a.persistMu.Lock()
	defer a.persistMu.Unlock()
	a.mu.Lock()
	if !a.dirty && time.Since(a.lastPublished) < heartbeatInterval {
		a.mu.Unlock()
		return nil
	}
	state := usageSnapshot{Version: 1, Epoch: a.epoch, SampledAt: time.Now().UnixMilli(), Users: make([]userUsage, 0, len(a.users))}
	for _, u := range a.users {
		state.Users = append(state.Users, *u)
	}
	a.dirty = false
	a.mu.Unlock()
	defer func() {
		if err != nil {
			a.mu.Lock()
			a.dirty = true
			a.mu.Unlock()
		}
	}()
	sort.Slice(state.Users, func(i, j int) bool { return state.Users[i].Username < state.Users[j].Username })
	temp, err := os.CreateTemp(a.directory, ".usage-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if err = json.NewEncoder(temp).Encode(state); err == nil {
		err = temp.Sync()
	}
	closeErr := temp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(temp.Name(), filepath.Join(a.directory, usageFile)); err != nil {
		return err
	}
	dir, err := os.Open(a.directory)
	if err != nil {
		return err
	}
	defer dir.Close()
	if err := dir.Sync(); err != nil {
		return err
	}
	a.lastPublished = time.Now()
	return nil
}
