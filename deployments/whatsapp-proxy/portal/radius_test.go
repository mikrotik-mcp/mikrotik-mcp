package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"layeh.com/radius"
	"layeh.com/radius/rfc2865"
	"layeh.com/radius/rfc2869"
	"net"
	"testing"
	"time"
)

// The mock NAS exchange keeps signed, unsigned, rejected, and damaged replies
// reproducible without a live router. Nothing in this test leaves loopback.
func TestRadiusRequiresBothResponseAuthenticators(t *testing.T) {
	for _, test := range []struct {
		name    string
		granted bool
	}{
		{"valid", true}, {"no-timeout", true}, {"long-timeout", true}, {"missing", false}, {"duplicate", false}, {"short", false}, {"wrong-message", false},
		{"wrong-response", false}, {"wrong-id", false}, {"rejected", false}, {"expired", false},
	} {
		t.Run(test.name, func(t *testing.T) {
			s, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			secret := []byte("loopback-test-only-credential")
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			done := make(chan struct{})
			go func() {
				defer close(done)
				buf := make([]byte, 4096)
				s.SetReadDeadline(time.Now().Add(time.Second))
				n, peer, e := s.ReadFromUDP(buf)
				if e != nil {
					t.Error(e)
					return
				}
				request, e := radius.Parse(buf[:n], secret)
				if e != nil {
					t.Error(e)
					return
				}
				macs, e := rfc2869.MessageAuthenticator_Gets(request)
				if e != nil || len(macs) != 1 {
					t.Error("wrong request MAC count")
					return
				}
				mac, e := messageMAC(request, request.Authenticator)
				if e != nil || !hmac.Equal(mac, macs[0]) || rfc2865.UserPassword_GetString(request) != "correct" {
					t.Error("invalid outgoing PAP request")
					return
				}
				reply := request.Response(radius.CodeAccessAccept)
				if test.name == "rejected" {
					reply.Code = radius.CodeAccessReject
				}
				if test.name == "wrong-id" {
					reply.Identifier++
				}
				timeout := rfc2865.SessionTimeout(8)
				if test.name == "expired" {
					timeout = 0
				}
				if test.name == "long-timeout" {
					timeout = 8 * 24 * 60 * 60
				}
				if test.name != "no-timeout" {
					if e := rfc2865.SessionTimeout_Set(reply, timeout); e != nil {
						t.Error(e)
						return
					}
				}
				if test.name != "missing" {
					want, e := messageMAC(reply, request.Authenticator)
					if e != nil {
						t.Error(e)
						return
					}
					switch test.name {
					case "wrong-message":
						want = bytes.Repeat([]byte{77}, 16)
					case "short":
						want = want[:3]
					}
					if e := rfc2869.MessageAuthenticator_Set(reply, want); e != nil {
						t.Error(e)
						return
					}
					if test.name == "duplicate" {
						rfc2869.MessageAuthenticator_Add(reply, want)
					}
				}
				encoded, e := reply.Encode()
				if e != nil {
					t.Error(e)
					return
				}
				if test.name == "wrong-response" {
					encoded[4] ^= 1
				}
				if _, e := s.WriteToUDP(encoded, peer); e != nil {
					t.Error(e)
				}
			}()
			nas := radiusNAS{server: s.LocalAddr().String(), secret: secret, ttl: time.Minute}
			got, err := nas.login(ctx, "alice", "correct")
			<-done
			if (err == nil) != test.granted {
				t.Fatalf("expected granted=%v: %v", test.granted, err)
			}
			want := 8 * time.Second
			switch test.name {
			case "no-timeout":
				want = nas.ttl
			case "long-timeout":
				want = maxBrowserLifetime
			}
			if test.granted && got != want {
				t.Fatalf("unexpected RADIUS lease %v", got)
			}
		})
	}
}
