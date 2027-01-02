package playback

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"

	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

const maxScriptStreamBytes = 16 << 10

// JSON can use six bytes per captured byte in each of the two streams.
const maxScriptLogLineBytes = 12*maxScriptStreamBytes + MaxChainRunLogLineChars

// maskScriptOutput masks complete matches in place and returns the prefix safe
// to publish. A possible partial match is held until the next write or EOF.
func maskScriptOutput(data []byte, secrets []string, eof bool) int {
	if len(secrets) == 0 {
		return len(data)
	}
	for i := 0; i < len(data); {
		width := 1
		for _, secret := range secrets {
			if data[i] != secret[0] {
				continue
			}
			if bytes.HasPrefix(data[i:], []byte(secret)) {
				width = len(secret)
				for j := range width {
					data[i+j] = '*'
				}
				break
			}
			if !eof && bytes.HasPrefix([]byte(secret), data[i:]) {
				return i
			}
		}
		i += width
	}
	return len(data)
}

type scriptStream struct {
	secrets  []string
	pending  []byte
	captured []byte
	terminal io.Writer
	writeErr error
}

func (s *scriptStream) Write(p []byte) (int, error) {
	s.emit(p, false)
	return len(p), nil
}

func (s *scriptStream) emit(p []byte, eof bool) {
	if len(s.secrets) != 0 {
		data := append(s.pending, p...)
		safe := maskScriptOutput(data, s.secrets, eof)
		p = data[:safe]
		s.pending = bytes.Clone(data[safe:])
	}
	if len(p) == 0 {
		return
	}
	keep := min(len(p), maxScriptStreamBytes+1-len(s.captured))
	s.captured = append(s.captured, p[:keep]...)
	if s.terminal != nil && s.writeErr == nil {
		_, s.writeErr = s.terminal.Write(p)
	}
}

func (s *scriptStream) truncated() bool { return len(s.captured) > maxScriptStreamBytes }

func (s *scriptStream) text() string {
	return string(s.captured[:min(len(s.captured), maxScriptStreamBytes)])
}

type scriptLogRecord struct {
	Kind string `json:"kind"`
	runstate.SystemScriptLogDto
}

func (s *ChainRunLogStore) script(id string, result runstate.SystemScriptLogDto) {
	s.append(id, scriptLogRecord{Kind: "script", SystemScriptLogDto: result}, maxScriptLogLineBytes)
}

func (s *ChainRunLogStore) hasRun(id string) bool {
	if s == nil || !chainRunIDRe.MatchString(id) {
		return false
	}
	_, err := os.Stat(filepath.Join(s.Dir, id, ChainRunMetaFileName))
	return err == nil
}

func (r *ChainRunner) SystemScriptLogs(id string) ([]runstate.SystemScriptLogDto, error) {
	s := r.runLogs
	if s == nil || !chainRunIDRe.MatchString(id) {
		return nil, os.ErrNotExist
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	file, err := os.Open(filepath.Join(s.Dir, id, ChainRunLogFileName))
	if err != nil {
		return nil, err
	}
	defer file.Close()
	entries := []runstate.SystemScriptLogDto{}
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), maxChainRunLogBytes)
	for scanner.Scan() {
		var record scriptLogRecord
		if json.Unmarshal(scanner.Bytes(), &record) == nil && record.Kind == "script" {
			entries = append(entries, record.SystemScriptLogDto)
		}
	}
	return entries, scanner.Err()
}
