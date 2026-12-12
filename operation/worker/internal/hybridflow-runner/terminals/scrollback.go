package terminals

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Retain the current segment and its predecessor. Offsets survive rotation and
// restart, and a viewer falling behind can tell that its cursor was overtaken.
const segmentSize = 512 << 10

type scrollback struct {
	dir string
	end int64
}

func (s *scrollback) path(segment int64) string {
	return filepath.Join(s.dir, fmt.Sprintf("%016x.term", segment))
}

func (s *scrollback) restore() error {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return err
	}
	for i := len(entries) - 1; i >= 0; i-- {
		entry := entries[i]
		name, ok := strings.CutSuffix(entry.Name(), ".term")
		if !ok {
			continue
		}
		segment, err := strconv.ParseInt(name, 16, 64)
		if err != nil {
			return err
		}
		stat, err := entry.Info()
		if err != nil {
			return err
		}
		s.end = segment*segmentSize + stat.Size()
		break
	}
	return nil
}

func (s *scrollback) append(p []byte) (int, error) {
	written := 0
	for len(p) > 0 {
		segment, offset := s.end/segmentSize, s.end%segmentSize
		file, err := os.OpenFile(s.path(segment), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
		if err != nil {
			return written, err
		}
		n, err := file.Write(p[:min(int64(len(p)), segmentSize-offset)])
		err = errors.Join(err, file.Close())
		s.end += int64(n)
		written += n
		if n > 0 && offset == 0 && segment >= 2 {
			if rmErr := os.Remove(s.path(segment - 2)); !errors.Is(rmErr, os.ErrNotExist) {
				err = errors.Join(err, rmErr)
			}
		}
		if err != nil {
			return written, err
		}
		p = p[n:]
	}
	return written, nil
}

func (s *scrollback) read(cursor int64) ([]byte, int64, bool, error) {
	first := max(int64(0), ((s.end-1)/segmentSize-1)*segmentSize)
	at := max(first, cursor)
	if at >= s.end {
		return nil, s.end, cursor < first, nil
	}
	offset := at % segmentSize
	length := min(s.end-at, segmentSize-offset, 32<<10)
	file, err := os.Open(s.path(at / segmentSize))
	if err != nil {
		return nil, at, cursor < first, err
	}
	defer file.Close()
	data := make([]byte, length)
	n, err := io.ReadFull(io.NewSectionReader(file, offset, length), data)
	return data[:n], at + int64(n), cursor < first, err
}
