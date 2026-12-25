package agentclient

import (
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"
)

func TestAgentLookupOverHTTPS(t *testing.T) {
	origin := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS == nil || r.URL.Path != "/agents/test" || r.Header.Get("Authorization") != "Bearer fixture" {
			t.Error("expected an authenticated HTTPS lookup at the resource manager")
		}
		io.WriteString(w, `{"id":"test"}`)
	}))
	origin.EnableHTTP2 = true
	origin.StartTLS()
	defer origin.Close()

	for _, route := range []string{"direct", "https-proxy"} {
		t.Run(route, func(t *testing.T) {
			client, err := New(origin.URL, "fixture", nil, false)
			if err != nil {
				t.Fatal(err)
			}
			tr := origin.Client().Transport.(*http.Transport).Clone()
			client.http.Transport = tr
			defer tr.CloseIdleConnections()
			var tunnels atomic.Int32
			if route == "https-proxy" {
				target := origin.Listener.Addr().String()
				proxy := lookupProxy(t, target, &tunnels)
				tr.Proxy = http.ProxyURL(proxy)

				// GO-2026-7049: the HTTP and HTTPS requests share a host, port and pool.
				resp, err := client.http.Get("http://" + target + "/public")
				if err != nil {
					t.Fatal(err)
				}
				resp.Body.Close()
				if resp.StatusCode != http.StatusNoContent {
					t.Fatalf("HTTP request via proxy: %s", resp.Status)
				}
			}
			for range 2 {
				agent, err := client.FindAgent(t.Context(), "test")
				if err != nil || agent.ID != "test" {
					t.Fatalf("agent lookup failed: %v", err)
				}
			}
			if route == "https-proxy" && tunnels.Load() != 1 {
				t.Errorf("got %d CONNECT tunnels, want one reused tunnel", tunnels.Load())
			}
		})
	}
}

func lookupProxy(t *testing.T, target string, tunnels *atomic.Int32) *url.URL {
	proxy := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			t.Error("proxy received the service credential")
		}
		if r.Host != target {
			t.Error("proxy received the wrong authority")
		}
		if r.Method == http.MethodGet && r.URL.Path == "/public" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodConnect {
			t.Error("proxy received a private request outside the tunnel")
			w.WriteHeader(http.StatusForbidden)
			return
		}
		upstream, err := net.DialTimeout("tcp", target, 5*time.Second)
		if err != nil {
			t.Error(err)
			return
		}
		defer upstream.Close()
		conn, rw, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		tunnels.Add(1)
		io.WriteString(conn, "HTTP/1.1 200 Connection Established\r\n\r\n")
		go func() {
			io.Copy(upstream, rw.Reader)
			upstream.Close()
		}()
		io.Copy(conn, upstream)
	}))
	proxy.EnableHTTP2 = true
	proxy.TLS = &tls.Config{NextProtos: []string{"h2", "http/1.1"}}
	proxy.StartTLS()
	t.Cleanup(proxy.Close)
	u, err := url.Parse(proxy.URL)
	if err != nil {
		t.Fatal(err)
	}
	return u
}
