package main

import (
	"io"
	"net/http"
)

// This page has no workspace data, user parameters or identity. The parent
// sends the chosen revision after a user gesture. A second sandbox keeps
// untrusted HTML out of the receiver. The response policy also applies to
// srcdoc, including frame-src for attempted child navigations.
func previewContainer(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Sec-Fetch-Dest") != "iframe" || r.Header.Get("Sec-Fetch-Site") != "same-origin" {
		fail(w, 403, "请从工作站的成果或文件预览中打开")
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-DNS-Prefetch-Control", "off")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), display-capture=(), fullscreen=(), payment=(), usb=(), serial=(), clipboard-read=(), clipboard-write=()")
	w.Header().Set("Content-Security-Policy", "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'")
	_, _ = io.WriteString(w, `<!doctype html><meta charset="utf-8"><title>HTML 交互预览</title>
<style>body{margin:0;background:#fff}iframe{display:block;border:0;width:100vw;height:100vh}</style>
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="交互页面内容"></iframe>
<script>
function accept(e) {
 if(e.source!==parent||e.origin!==new URL(location.href).origin||typeof e.data!=='string')return;
 removeEventListener('message',accept);
 document.querySelector('iframe').srcdoc=e.data;
}
addEventListener('message',accept);
</script>`)
}
