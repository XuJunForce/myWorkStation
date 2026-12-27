package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

// Tool servers are explicitly installed by the owner. DNS is resolved at
// connect time and the validated numeric address itself is dialed. Never send
// a workspace credential to a redirect, a proxy, or a local service.
func publicIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.Zone() != "" {
		return false
	}
	for _, block := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4", "::/96", "64:ff9b::/96", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32", "2002::/16"} {
		if netip.MustParsePrefix(block).Contains(ip) {
			return false
		}
	}
	return true
}
func integrationURL(s string) (*url.URL, bool) {
	u, e := url.Parse(s)
	if e != nil || u.Scheme != "https" || u.Opaque != "" || u.User != nil || u.Hostname() == "" || u.RawQuery != "" || u.Fragment != "" || len(s) > 2048 || strings.ContainsAny(u.Hostname(), "%\\ ") {
		return nil, false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if ip, e := netip.ParseAddr(host); e == nil {
		if !publicIP(ip) {
			return nil, false
		}
	} else if !strings.Contains(host, ".") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".localhost") {
		return nil, false
	}
	return u, true
}
func publicServiceTransport() *http.Transport {
	return &http.Transport{TLSHandshakeTimeout: 8 * time.Second, ResponseHeaderTimeout: 15 * time.Second, IdleConnTimeout: 15 * time.Second, MaxConnsPerHost: 4, MaxResponseHeaderBytes: 64 << 10,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
			if err != nil {
				return nil, err
			}
			d := net.Dialer{Timeout: 6 * time.Second}
			for _, ip := range addrs {
				if !publicIP(ip) {
					continue
				}
				if conn, err := d.DialContext(ctx, network, net.JoinHostPort(ip.String(), port)); err == nil {
					return conn, nil
				}
			}
			return nil, errors.New("远程服务不可访问")
		}}
}

type integrationTransport struct {
	base      http.RoundTripper
	host, key string
}
type limitedHTTPBody struct {
	io.Reader
	io.Closer
}

func (t integrationTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.URL.Scheme != "https" || req.URL.Host != t.host || req.URL.User != nil {
		return nil, errors.New("服务地址已更改")
	}
	copy := req.Clone(req.Context())
	if t.key != "" {
		copy.Header.Set("Authorization", "Bearer "+t.key)
	}
	res, err := t.base.RoundTrip(copy)
	if err != nil {
		return nil, err
	}
	limit := int64(2 << 20)
	if strings.HasPrefix(req.URL.Path, "/collab/api/file/") {
		limit = 21 << 20
	}
	if req.URL.Path == "/collab/api/rooms" {
		limit = 8 << 20
	}
	res.Body = &limitedHTTPBody{io.LimitReader(res.Body, limit), res.Body}
	return res, nil
}
func serviceClient(u *url.URL, key string, transport http.RoundTripper) *http.Client {
	if transport == nil {
		transport = publicServiceTransport()
	}
	return &http.Client{Transport: integrationTransport{base: transport, host: u.Host, key: key}, Timeout: 22 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}
