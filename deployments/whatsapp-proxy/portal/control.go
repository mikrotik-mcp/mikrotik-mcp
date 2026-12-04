// The same reader ships inside the independently buildable WhatsApp portal.
package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type sessionControl struct {
	directory string
	boot      string
	published time.Time
	completed map[string]time.Time
}

func newControl(directory string) (*sessionControl, error) {
	var token [16]byte
	if _, err := rand.Read(token[:]); err != nil {
		return nil, err
	}
	return &sessionControl{directory: directory, boot: hex.EncodeToString(token[:]), completed: make(map[string]time.Time)}, nil
}

func publishFile(directory, name string, data []byte) error {
	file, err := os.CreateTemp(directory, ".publish-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(file.Name(), filepath.Join(directory, name))
}

func hexToken(s string, size int) bool {
	if len(s) != size {
		return false
	}
	for _, c := range s {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

// Only the current process may acknowledge a request. Unlink after closing so
// the dashboard can distinguish confirmed completion from a stale runtime.
func (c *sessionControl) poll(now time.Time, disconnect func(string) error) error {
	if now.Sub(c.published) >= 20*time.Second {
		if err := publishFile(c.directory, "disconnect-v1", []byte(c.boot)); err != nil {
			return err
		}
		c.published = now
	}
	entries, err := os.ReadDir(c.directory)
	if err != nil {
		return err
	}
	for name, until := range c.completed {
		if now.After(until) {
			delete(c.completed, name)
		}
	}
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasPrefix(name, "disconnect-") || !entry.Type().IsRegular() {
			continue
		}
		fields := strings.Split(name, "-")
		if len(fields) != 4 || len(fields[1]) != 13 || !hexToken(fields[2], 32) || !hexToken(fields[3], 64) {
			continue
		}
		ms, err := strconv.ParseInt(fields[1], 10, 64)
		if err != nil {
			continue
		}
		age := now.Sub(time.UnixMilli(ms))
		path := filepath.Join(c.directory, name)
		if age > 5*time.Minute {
			_ = os.Remove(path)
			continue
		}
		if age < -30*time.Second || age > time.Minute {
			continue
		}
		if _, done := c.completed[name]; !done {
			file, err := os.Open(path)
			if err != nil {
				continue
			}
			info, statErr := file.Stat()
			var data []byte
			if statErr == nil && info.Mode().IsRegular() && info.Size() == int64(len(c.boot)) {
				data, err = io.ReadAll(io.LimitReader(file, 33))
			}
			file.Close()
			if err != nil || string(data) != c.boot {
				continue
			}
			if err := disconnect(fields[3]); err != nil {
				return err
			}
			c.completed[name] = now.Add(2 * time.Minute)
		}
		if err := os.Remove(path); err == nil || errors.Is(err, os.ErrNotExist) {
			delete(c.completed, name)
		}
	}
	return nil
}
