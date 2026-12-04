package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/md5" // RADIUS Message-Authenticator requires HMAC-MD5.
	"errors"
	"time"

	"layeh.com/radius"
	"layeh.com/radius/rfc2865"
	"layeh.com/radius/rfc2869"
)

type radiusNAS struct {
	server string
	secret []byte
	ttl    time.Duration
}

// RFC 2869 uses the request authenticator, including for response MACs.
// Attribute order is significant; Set preserves the existing attribute position.
func messageMAC(p *radius.Packet, authenticator [16]byte) ([]byte, error) {
	copyPacket := *p
	copyPacket.Attributes = append(radius.Attributes(nil), p.Attributes...)
	copyPacket.Authenticator = authenticator
	if err := rfc2869.MessageAuthenticator_Set(&copyPacket, make([]byte, 16)); err != nil {
		return nil, err
	}
	raw, err := copyPacket.MarshalBinary()
	if err != nil {
		return nil, err
	}
	h := hmac.New(md5.New, p.Secret)
	h.Write(raw)
	return h.Sum(nil), nil
}

func (n radiusNAS) login(ctx context.Context, user, password string) (time.Duration, error) {
	p := radius.New(radius.CodeAccessRequest, n.secret)
	if err := rfc2865.UserName_SetString(p, user); err != nil {
		return 0, err
	}
	if err := rfc2865.UserPassword_SetString(p, password); err != nil {
		return 0, err
	}
	if err := rfc2865.NASIdentifier_SetString(p, "whatsapp-portal"); err != nil {
		return 0, err
	}
	mac, err := messageMAC(p, p.Authenticator)
	if err != nil {
		return 0, err
	}
	if err := rfc2869.MessageAuthenticator_Set(p, mac); err != nil {
		return 0, err
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	// Exchange uses a connected UDP socket and validates the Response Authenticator.
	client := radius.Client{Net: "udp4", MaxPacketErrors: 1}
	reply, err := client.Exchange(ctx, p, n.server)
	if err != nil {
		return 0, err
	}
	if reply.Code != radius.CodeAccessAccept || reply.Identifier != p.Identifier {
		return 0, errors.New("RADIUS rejected credentials")
	}
	values, err := rfc2869.MessageAuthenticator_Gets(reply)
	if err != nil || len(values) != 1 || len(values[0]) != 16 {
		return 0, errors.New("invalid RADIUS response MAC")
	}
	expected, err := messageMAC(reply, p.Authenticator)
	if err != nil || !hmac.Equal(expected, values[0]) {
		return 0, errors.New("invalid RADIUS response MAC")
	}
	// PAP must not be used with an unsupported Access-Challenge.
	ttls, err := rfc2865.SessionTimeout_Gets(reply)
	if err != nil || len(ttls) > 1 {
		return 0, errors.New("invalid RADIUS Session-Timeout")
	}
	ttl := n.ttl
	if len(ttls) == 1 {
		ttl = min(maxBrowserLifetime, time.Duration(ttls[0])*time.Second)
	}
	if ttl <= 0 {
		return 0, errors.New("RADIUS session expired")
	}
	return ttl, nil
}

func validSecret(s []byte) bool {
	return len(s) >= 16 && len(s) <= 253 && !bytes.ContainsAny(s, "\x00\r\n")
}
