package install

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDownloadInternationalRedirect(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/invalid", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://"+strings.Repeat("é", 257)+".example/file", http.StatusFound)
	})
	mux.HandleFunc("/release", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://bücher.example:8080/file", http.StatusFound)
	})
	mux.HandleFunc("/file", func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "xn--bcher-kva.example:8080" {
			t.Errorf("unexpected download host %q", r.Host)
		}
		io.WriteString(w, "fixture")
	})
	server := httptest.NewServer(mux)
	defer server.Close()

	// Keep redirect handling and HTTP encoding real, but route every host to the fixture.
	in := newInstaller(nil, &jobLog{})
	in.client.Timeout = 5 * time.Second
	in.client.Transport = &http.Transport{
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
		},
	}
	defer in.client.CloseIdleConnections()
	dest := filepath.Join(t.TempDir(), "archive")
	if err := in.download(server.URL+"/invalid", dest, ""); err == nil {
		t.Fatal("download followed a redirect with an oversized Unicode label")
	}
	if _, err := os.Stat(dest); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected no file after invalid redirect, stat error: %v", err)
	}
	if err := in.download(server.URL+"/release", dest, ""); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(dest); err != nil || string(data) != "fixture" {
		t.Fatalf("downloaded %q, %v", data, err)
	}
}
