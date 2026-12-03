package main

import (
	"encoding/json"
	"io"
	"sort"
	"sync/atomic"
	"time"
)

type trafficAccount struct {
	username            string
	upload, download    atomic.Uint64
	connections, active uint64 // Mutated under gate.mu.
}
type trafficCounters struct {
	Upload      uint64 `json:"uploadBytes"`
	Download    uint64 `json:"downloadBytes"`
	Connections uint64 `json:"connections"`
	Active      uint64 `json:"activeConnections"`
}
type accountSample struct {
	Username string `json:"username"`
	trafficCounters
}

func (a *trafficAccount) counters() trafficCounters {
	return trafficCounters{a.upload.Load(), a.download.Load(), a.connections, a.active}
}

type trafficWriter struct {
	writer io.Writer
	bytes  *atomic.Uint64
}

func (w trafficWriter) Write(data []byte) (int, error) {
	n, err := w.writer.Write(data)
	w.bytes.Add(uint64(n))
	return n, err
}

// One account can authorize several devices behind a NAT. A connection opened
// against more than one live grant cannot be assigned to any individual user.
func (g *gate) admitStream(ipGrants grantSet) *trafficAccount {
	account := &g.shared
	if len(ipGrants) == 1 {
		for _, grant := range ipGrants {
			account = g.accounts[grant.username]
			if account == nil {
				account = &trafficAccount{username: grant.username}
				g.accounts[grant.username] = account
			}
		}
	}
	account.active++
	account.connections++
	return account
}

func (g *gate) publishAccounts(control *sessionControl, now time.Time) error {
	g.mu.Lock()
	users := make([]accountSample, 0, len(g.accounts))
	for _, account := range g.accounts {
		users = append(users, accountSample{account.username, account.counters()})
	}
	shared := g.shared.counters()
	g.mu.Unlock()
	sort.Slice(users, func(i, j int) bool { return users[i].Username < users[j].Username })
	snapshot := struct {
		Version   int             `json:"version"`
		Epoch     string          `json:"epoch"`
		SampledAt int64           `json:"sampledAt"`
		Users     []accountSample `json:"users"`
		Shared    trafficCounters `json:"shared"`
	}{1, control.boot, now.UnixMilli(), users, shared}
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return err
	}
	return publishFile(control.directory, "accounts.json", raw)
}
