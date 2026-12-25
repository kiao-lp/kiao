package httpbroker

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"mime"
	"net/http"
	"os"
)

const maxArtifactBudget = 512 << 20

type artifactResponse struct {
	mediaType string
	size      int64
	file      *os.File
}

func (a *artifactResponse) close() {
	_ = a.file.Close()
	_ = os.Remove(a.file.Name())
}

type contextReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r contextReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.reader.Read(p)
}

func (a *Artifact) digest(resource map[string]any) (string, bool) {
	v, _ := at(resource, a.SHA256FromResource)
	digest, _ := v.(string)
	return digest, sha256hex.MatchString(digest)
}

func (s *Session) reserveArtifact(size int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.artifactBudget < size {
		return false
	}
	s.artifactBudget -= size
	return true
}

func (s *Session) readArtifact(resp *http.Response, policy *Artifact, resource map[string]any, private []string, live func() bool) (*publicResponse, error) {
	defer resp.Body.Close()
	if !live() {
		return nil, denied
	}
	if err := providerStatus(resp.StatusCode); err != nil {
		return nil, err
	}
	mediaType, params, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || len(params) != 0 || mediaType != policy.MediaType || resp.StatusCode != http.StatusOK ||
		resp.ContentLength > policy.MaxBytes || resp.Header.Get("Content-Range") != "" ||
		private != nil && (len(resp.Header.Values("Content-Type")) != 1 || !identityEncoding(resp)) {
		return nil, upstream
	}
	file, err := os.CreateTemp(s.Registry.dir, ".artifact-*")
	if err != nil {
		return nil, upstream
	}
	artifact := &artifactResponse{mediaType: mediaType, file: file}
	keep := false
	defer func() {
		if !keep {
			artifact.close()
		}
	}()

	// No bytes reach the caller until the complete object matches the grant.
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(file, hash), io.LimitReader(resp.Body, policy.MaxBytes+1))
	if !live() {
		return nil, denied
	}
	digest, _ := policy.digest(resource)
	if err != nil || size > policy.MaxBytes || hex.EncodeToString(hash.Sum(nil)) != digest {
		return nil, upstream
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		return nil, upstream
	}
	if len(private) != 0 {
		if !artifactIsPublic(file, private) {
			return nil, upstream
		}
		if _, err = file.Seek(0, io.SeekStart); err != nil {
			return nil, upstream
		}
		if !live() {
			return nil, denied
		}
	}
	keep = true
	artifact.size = size
	return &publicResponse{status: http.StatusOK, artifact: artifact}, nil
}

// Keep the end of each block so a reflected locator split across reads is detected.
func artifactIsPublic(r io.Reader, private []string) bool {
	overlap := 0
	for _, value := range private {
		overlap = max(overlap, len(value)-1)
	}
	buf := make([]byte, (32<<10)+overlap)
	kept := 0
	for {
		n, err := r.Read(buf[kept:])
		end := kept + n
		if containsSecret(string(buf[:end]), private) {
			return false
		}
		if err != nil {
			return err == io.EOF
		}
		kept = copy(buf, buf[end-min(end, overlap):end])
	}
}
