// Shared verbatim by the independently buildable SOCKS5 and WhatsApp images.
package main

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/netip"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const auditFile = "sessions-v1.json"
const auditJournal = ".sessions-v1.journal"
const auditClosedLimit = 2048
const auditCheckpointEvents = 512

type auditRow struct {
	ID            string  `json:"id"`
	Username      *string `json:"username"`
	SourceIP      string  `json:"sourceIp"`
	StartedAt     int64   `json:"startedAt"`
	LastSeenAt    int64   `json:"lastSeenAt"`
	EndedAt       *int64  `json:"endedAt"`
	UploadBytes   uint64  `json:"uploadBytes"`
	DownloadBytes uint64  `json:"downloadBytes"`
	State         string  `json:"state"`
}
type auditSnapshot struct {
	Version    int        `json:"version"`
	Generation string     `json:"generation"`
	SampledAt  int64      `json:"sampledAt"`
	Sequence   uint64     `json:"sequence"`
	Evicted    uint64     `json:"evicted"`
	Sessions   []auditRow `json:"sessions"`
}
type auditEvent struct {
	Sequence uint64   `json:"sequence"`
	Row      auditRow `json:"row"`
}
type auditSession struct {
	row              auditRow
	upload, download atomic.Uint64
}

func (s *auditSession) sample(now int64) auditRow {
	row := s.row
	row.LastSeenAt = max(now, row.LastSeenAt)
	row.UploadBytes, row.DownloadBytes = s.upload.Load(), s.download.Load()
	return row
}

type auditWriter struct {
	target io.Writer
	bytes  *atomic.Uint64
}

func (w auditWriter) Write(data []byte) (int, error) {
	n, err := w.target.Write(data)
	w.bytes.Add(uint64(n))
	return n, err
}

type sessionAudit struct {
	mu                            sync.Mutex
	dir, generation               string
	journal                       *os.File
	active                        map[string]*auditSession
	closed                        []auditRow // Circular buffer, oldest row at head when full.
	head                          int
	sequence, checkpoint, evicted uint64
	lastPublished                 time.Time
}

func (a *sessionAudit) retain(r auditRow) {
	if len(a.closed) < auditClosedLimit {
		a.closed = append(a.closed, r)
		return
	}
	a.closed[a.head] = r
	a.head = (a.head + 1) % auditClosedLimit
	a.evicted++
}

// Both the SFTP restore path and the root-run portal may encounter files that
// were created outside the relay. Never write through a link or open a FIFO.
func openAuditFile(dir, name string, flags int) (*os.File, error) {
	f, err := os.OpenFile(filepath.Join(dir, name), flags|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0600)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Sys().(*syscall.Stat_t).Nlink != 1 || info.Size() > 16<<20 {
		f.Close()
		return nil, errors.New("invalid session audit file")
	}
	return f, nil
}

func (a *sessionAudit) restore(row auditRow) error {
	ip, err := netip.ParseAddr(row.SourceIP)
	if !hexToken(row.ID, 32) || err != nil || ip.Unmap().String() != row.SourceIP || ip.Zone() != "" || row.StartedAt < 1 || row.LastSeenAt < row.StartedAt {
		return errors.New("invalid stored session")
	}
	switch row.State {
	case "active":
		if row.EndedAt != nil || len(a.active) >= 512 {
			return errors.New("invalid active session")
		}
		s := &auditSession{row: row}
		s.upload.Store(row.UploadBytes)
		s.download.Store(row.DownloadBytes)
		a.active[row.ID] = s
	case "closed", "interrupted":
		if row.State == "closed" && (row.EndedAt == nil || *row.EndedAt != row.LastSeenAt) || row.State == "interrupted" && row.EndedAt != nil {
			return errors.New("invalid session end")
		}
		delete(a.active, row.ID)
		a.retain(row)
	default:
		return errors.New("invalid session state")
	}
	return nil
}

func openSessionAudit(dir, generation string) (*sessionAudit, error) {
	a := &sessionAudit{dir: dir, generation: generation, active: make(map[string]*auditSession)}
	f, err := openAuditFile(dir, auditFile, os.O_RDONLY)
	if err == nil {
		var prev auditSnapshot
		raw, e := io.ReadAll(io.LimitReader(f, (16<<20)+1))
		f.Close()
		if e != nil || len(raw) > 16<<20 || json.Unmarshal(raw, &prev) != nil || prev.Version != 1 || !hexToken(prev.Generation, 32) || prev.Sessions == nil || len(prev.Sessions) > 512+auditClosedLimit {
			return nil, errors.New("invalid session audit snapshot")
		}
		a.sequence, a.evicted = prev.Sequence, prev.Evicted
		for _, row := range prev.Sessions {
			if err := a.restore(row); err != nil {
				return nil, err
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	a.journal, err = openAuditFile(dir, auditJournal, os.O_CREATE|os.O_RDWR|os.O_APPEND)
	if err != nil {
		return nil, err
	}
	if err = a.recoverJournal(); err == nil {
		for _, s := range a.active {
			row := s.row
			row.State = "interrupted"
			a.retain(row)
		}
		clear(a.active)
		err = a.publishLocked()
	}
	if err != nil {
		a.journal.Close()
		return nil, err
	}
	return a, nil
}

func (a *sessionAudit) recoverJournal() error {
	// A crash can leave only the final append incomplete. Snapshot sequence
	// skips records already committed before journal truncation.
	r := bufio.NewReaderSize(a.journal, 4096)
	for {
		line, err := r.ReadSlice('\n')
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		var e auditEvent
		if err := json.Unmarshal(line, &e); err != nil {
			return errors.New("invalid session audit journal")
		}
		if e.Sequence <= a.sequence {
			continue
		}
		if e.Sequence != a.sequence+1 {
			return errors.New("session audit journal sequence gap")
		}
		if err := a.restore(e.Row); err != nil {
			return err
		}
		a.sequence = e.Sequence
	}
}

func (a *sessionAudit) recordLocked(row auditRow) {
	a.sequence++
	raw, _ := json.Marshal(auditEvent{a.sequence, row})
	_, err := a.journal.Write(append(raw, '\n'))
	if err == nil {
		err = a.journal.Sync()
	}
	// A checkpoint can also recover from a partial journal write using the
	// in-memory rows. Never discard the previous snapshot on a write failure.
	if err != nil || a.sequence-a.checkpoint >= auditCheckpointEvents {
		if checkpointErr := a.publishLocked(); checkpointErr != nil {
			log.Printf("persist session audit: %v", checkpointErr)
		}
	}
}

func (a *sessionAudit) start(username string, ip netip.Addr) *auditSession {
	var id [16]byte
	rand.Read(id[:])
	now := time.Now().UnixMilli()
	s := &auditSession{row: auditRow{ID: hex.EncodeToString(id[:]), SourceIP: ip.Unmap().String(), StartedAt: now, LastSeenAt: now, State: "active"}}
	if username != "" {
		s.row.Username = &username
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.active[s.row.ID] = s
	a.recordLocked(s.row)
	return s
}

func (a *sessionAudit) finish(s *auditSession) {
	a.mu.Lock()
	defer a.mu.Unlock()
	row := s.sample(time.Now().UnixMilli())
	row.State = "closed"
	ended := row.LastSeenAt
	row.EndedAt = &ended
	delete(a.active, row.ID)
	a.retain(row)
	a.recordLocked(row)
}

func (a *sessionAudit) flush() error {
	if a == nil {
		return nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if len(a.active) == 0 && a.sequence == a.checkpoint && time.Since(a.lastPublished) < time.Minute {
		return nil
	}
	return a.publishLocked()
}

func (a *sessionAudit) publishLocked() error {
	now := time.Now()
	rows := make([]auditRow, 0, len(a.closed)+len(a.active))
	rows = append(rows, a.closed[a.head:]...)
	rows = append(rows, a.closed[:a.head]...)
	for _, s := range a.active {
		rows = append(rows, s.sample(now.UnixMilli()))
	}
	snap := auditSnapshot{1, a.generation, now.UnixMilli(), a.sequence, a.evicted, rows}
	tmp, err := os.CreateTemp(a.dir, ".session-audit-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err = json.NewEncoder(tmp).Encode(snap); err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(tmp.Name(), filepath.Join(a.dir, auditFile)); err != nil {
		return err
	}
	dir, err := os.Open(a.dir)
	if err != nil {
		return err
	}
	defer dir.Close()
	if err = dir.Sync(); err != nil {
		return err
	}
	if err = a.journal.Truncate(0); err != nil {
		return err
	}
	a.checkpoint, a.lastPublished = a.sequence, now
	return nil
}
