package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"strings"
	"time"
)

const renewCookie = "__Host-wa-renew"

var errStaleNetworkChange = errors.New("network or browser session changed")
var errNetworkCSRF = errors.New("invalid request token")
var errNetworkCapacity = errors.New("lease capacity reached")

type networkProof struct {
	ChangeID string `json:"changeId,omitempty"`
	CSRF     string `json:"csrf,omitempty"`
}

// Ephemeral, per browser. The notification retains only the change ID. Switching
// away and back to the same IP must also invalidate the previous notification.
type networkChange struct {
	peer netip.Addr
	networkProof
}

type networkState struct {
	State  string `json:"state"`
	Reason string `json:"reason,omitempty"`
	networkProof
}

func (g *gate) browserNetwork(id string, ip netip.Addr, now time.Time, ttl time.Duration, proof *networkProof) (networkState, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	session, err := g.validBrowserLocked(id, now)
	if err != nil || session.Username == "" {
		return networkState{State: "signed-out"}, err
	}
	if proof != nil {
		if session.change.peer != ip || session.change.ChangeID == "" || subtle.ConstantTimeCompare([]byte(session.change.ChangeID), []byte(proof.ChangeID)) != 1 {
			return networkState{}, errStaleNetworkChange
		}
		if subtle.ConstantTimeCompare([]byte(session.change.CSRF), []byte(proof.CSRF)) != 1 {
			return networkState{}, errNetworkCSRF
		}
		_, _, err := g.renewBrowserLocked(id, session, ip, now, ttl)
		return networkState{State: "current"}, err
	}
	reason := "network-changed"
	if !session.ip.IsValid() {
		reason = "lease-missing"
	} else if session.ip == ip {
		if g.leases[ip][keyFor(session.Username)].owners[id].After(now) {
			if session.change.ChangeID != "" {
				session.change = networkChange{}
				g.sessions.records[id] = session
			}
			return networkState{State: "current"}, nil
		}
		reason = "lease-expired"
	}
	if session.change.peer != ip {
		var raw [40]byte
		if _, err := rand.Read(raw[:]); err != nil {
			return networkState{}, err
		}
		session.change = networkChange{peer: ip, networkProof: networkProof{
			ChangeID: hex.EncodeToString(raw[:16]), CSRF: hex.EncodeToString(raw[16:]),
		}}
		g.sessions.records[id] = session
	}
	return networkState{State: "changed", Reason: reason, networkProof: session.change.networkProof}, nil
}

func (p *loginPortal) serveNetwork(w http.ResponseWriter, r *http.Request, ip netip.Addr) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	fail := func(status int, msg string) {
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(map[string]string{"error": msg})
	}
	renew := r.URL.Path == "/network-renew"
	method := http.MethodGet
	if renew {
		method = http.MethodPost
	}
	if r.Method != method {
		w.Header().Set("Allow", method)
		fail(http.StatusMethodNotAllowed, "Method unavailable")
		return
	}
	origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
	if (site != "" && site != "same-origin") || ((origin != "" || renew) && !strings.EqualFold(origin, "https://"+r.Host)) {
		fail(http.StatusForbidden, "Same-origin request required")
		return
	}
	id := browserID(r)
	if id == "" {
		if renew {
			w.WriteHeader(http.StatusUnauthorized)
		}
		json.NewEncoder(w).Encode(networkState{State: "signed-out"})
		return
	}
	var proof *networkProof
	if renew {
		mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mediaType != "application/json" {
			fail(http.StatusUnsupportedMediaType, "JSON request required")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		proof = new(networkProof)
		if decoder.Decode(proof) != nil || decoder.Decode(new(any)) != io.EOF || !hexToken(proof.ChangeID, 32) {
			fail(http.StatusBadRequest, "Invalid renewal request")
			return
		}
		cookie, err := r.Cookie(renewCookie)
		if err != nil || !hexToken(proof.CSRF, 48) || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(proof.CSRF)) != 1 {
			fail(http.StatusForbidden, errNetworkCSRF.Error())
			return
		}
	}
	state, err := p.gate.browserNetwork(id, ip, time.Now(), p.leaseTTL, proof)
	switch {
	case errors.Is(err, errStaleNetworkChange), errors.Is(err, errNetworkCapacity):
		fail(http.StatusConflict, err.Error())
		return
	case errors.Is(err, errNetworkCSRF):
		fail(http.StatusForbidden, err.Error())
		return
	case err != nil:
		fail(http.StatusServiceUnavailable, "Session temporarily unavailable")
		return
	case state.State == "signed-out" && renew:
		w.WriteHeader(http.StatusUnauthorized)
	case state.State == "changed":
		http.SetCookie(w, &http.Cookie{Name: renewCookie, Value: state.CSRF, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: 600})
	}
	json.NewEncoder(w).Encode(state)
}
