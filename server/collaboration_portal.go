package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// This is a separate allowlist, not a proxy to the workstation router.
// Only this listener may be put behind an HTTPS reverse proxy.
func (a *App) collaborationPortal(dist, origin string) http.Handler {
	mux := http.NewServeMux()
	if a.bots != nil && a.agec == nil {
		mux.HandleFunc("POST /collab/api/bots/{rule}", a.receiveBotEvent)
		mux.HandleFunc("GET /collab/api/bots/{rule}/{receipt}", a.botReceipt)
	}
	page := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if strings.HasPrefix(r.URL.Path, "/collab/view/") && origin != "" {
			w.Header().Set("Content-Security-Policy", portalCSP+"; frame-ancestors https:")
		}
		fmt.Fprint(w, `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>工作区协作</title><link rel="stylesheet" href="/collab/portal.css"></head><body><div id="root"></div><script defer src="/collab/portal.js"></script></body></html>`)
	}
	mux.HandleFunc("GET /collab/{$}", page)
	mux.HandleFunc("GET /collab/shared/{peer}", page)
	mux.HandleFunc("POST /collab/api/participants", a.peerParticipants)
	for _, route := range []string{"GET rooms", "GET reviews/{review}", "POST reviews/{review}", "GET file/{id}/{file}", "POST message", "POST change"} {
		method, path, _ := strings.Cut(route, " ")
		mux.HandleFunc(method+" /collab/api/peers/{peer}/"+path, a.sharedPeerRequest)
	}
	if origin == "" {
		mux.HandleFunc("GET /collab/peer/{id}", func(w http.ResponseWriter, r *http.Request) {
			if _, ok := a.agents.linkedRoom(r.PathValue("id")); !ok {
				http.NotFound(w, r)
				return
			}
			page(w, r)
		})
	}
	mux.HandleFunc("GET /collab/join/{token}", page)
	mux.HandleFunc("GET /collab/view/{token}", page)
	for _, file := range []string{"portal.js", "portal.css"} {
		mux.HandleFunc("GET /collab/"+file, func(w http.ResponseWriter, r *http.Request) {
			http.ServeFile(w, r, filepath.Join(dist, file))
		})
	}
	mux.HandleFunc("GET /collab/api/public/{token}", a.publicReview)
	mux.HandleFunc("GET /collab/api/invite/{token}", a.checkInvitation)
	mux.HandleFunc("POST /collab/api/invite/{token}", a.portalAccept)
	mux.HandleFunc("POST /collab/api/login", a.portalLogin)
	mux.HandleFunc("POST /collab/api/logout", a.portalLogout)
	mux.HandleFunc("GET /collab/api/rooms", a.portalRooms)
	mux.HandleFunc("GET /collab/api/manage", a.portalManage)
	mux.HandleFunc("POST /collab/api/manage", a.portalManage)
	mux.HandleFunc("POST /collab/api/manage/invite", func(w http.ResponseWriter, r *http.Request) { a.inviteMembers(w, r, true) })
	mux.HandleFunc("POST /collab/api/manage/revoke/{id}", func(w http.ResponseWriter, r *http.Request) { a.revokeMemberInvitation(w, r, true) })
	mux.HandleFunc("GET /collab/api/reviews/{review}", a.portalReview)
	mux.HandleFunc("POST /collab/api/reviews/{review}", a.portalReview)
	mux.HandleFunc("POST /collab/api/change", a.portalChange)
	mux.HandleFunc("POST /collab/api/message", a.portalMessage)
	mux.HandleFunc("GET /collab/api/file/{id}/{file}", a.portalAttachment)
	mux.HandleFunc("GET /collab/api/export", a.exportPersonal)
	mux.HandleFunc("POST /collab/api/device/register", a.deviceRegister)
	mux.HandleFunc("POST /collab/api/device/poll", a.devicePoll)
	var mu sync.Mutex
	minute := int64(0)
	writes, logins := 0, 0
	checked := http.NewCrossOriginProtection().Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Content-Security-Policy", portalCSP+"; frame-ancestors 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		site := origin
		if site == "" {
			site = "http://" + r.Host
		}
		if origin != "" && "https://"+r.Host != origin || r.Header.Get("Origin") != "" && r.Header.Get("Origin") != site {
			fail(w, 403, "地址不匹配")
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			mu.Lock()
			m := time.Now().Unix() / 60
			if m != minute {
				writes = 0
				logins = 0
				minute = m
			}
			writes++
			login := r.URL.Path == "/collab/api/login" || strings.HasPrefix(r.URL.Path, "/collab/api/invite/")
			if login {
				logins++
			}
			over := writes > 300 || login && logins > 40
			mu.Unlock()
			if over {
				w.Header().Set("Retry-After", "60")
				fail(w, 429, "请求频繁，请一分钟后重试")
				return
			}
			limit := int64(160 << 10)
			if r.URL.Path == "/collab/api/message" || strings.HasPrefix(r.URL.Path, "/collab/api/peers/") && strings.HasSuffix(r.URL.Path, "/message") {
				limit = 20 << 20
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		checked.ServeHTTP(w, r)
	})
}

const portalCSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'"

func (a *App) startCollaborationPortal(ctx context.Context, dist string) (func(), error) {
	h := a.agents
	addr := strings.TrimSpace(os.Getenv("MWS_COLLAB_ADDR"))
	origin := strings.TrimRight(strings.TrimSpace(os.Getenv("MWS_COLLAB_PUBLIC_URL")), "/")
	if addr == "" && origin == "" {
		return func() {}, nil
	}
	host, _, e := net.SplitHostPort(addr)
	u, err := url.Parse(origin)
	if e != nil || err != nil || u.Scheme != "https" || u.Host == "" || origin != "https://"+u.Host || host != "127.0.0.1" && host != "::1" {
		return nil, errors.New("成员入口需要本机独立端口 MWS_COLLAB_ADDR 与反向代理的 HTTPS 域名 MWS_COLLAB_PUBLIC_URL")
	}
	listener, e := net.Listen("tcp", addr)
	if e != nil {
		return nil, e
	}
	h.portalOrigin = origin
	h.mailer = configuredMailer()
	srv := &http.Server{Handler: a.collaborationPortal(dist, origin), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 45 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 50 * time.Second, MaxHeaderBytes: 16 << 10}
	go func() {
		if e := srv.Serve(listener); e != nil && !errors.Is(e, http.ErrServerClosed) {
			log.Print("成员入口已停止")
		}
	}()
	stop := func() { _ = srv.Close() }
	context.AfterFunc(ctx, stop)
	return stop, nil
}
