package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBotsShortcutRejectsForeignAndUnmarkedRequests(t *testing.T) {
	const origin = "http://127.0.0.1:47821"
	for _, tc := range []struct{ origin, site, marker, query string }{
		{"", "same-origin", "1", ""},
		{"http://127.0.0.1:47822", "same-origin", "1", ""},
		{origin, "cross-site", "1", ""},
		{origin, "same-origin", "", ""},
		{origin, "same-origin", "1", "?key=Q"},
	} {
		req := httptest.NewRequest(http.MethodPost, origin+"/api/bots/close-shortcut"+tc.query, nil)
		req.Header.Set("Origin", tc.origin)
		req.Header.Set("Sec-Fetch-Site", tc.site)
		req.Header.Set("X-Workstation-Bots", tc.marker)
		res := httptest.NewRecorder()
		botsCloseShortcut(res, req)
		if res.Code != http.StatusForbidden {
			t.Errorf("got %d for %+v", res.Code, tc)
		}
	}
}
