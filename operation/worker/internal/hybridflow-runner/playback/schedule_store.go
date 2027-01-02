package playback

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"kiao/worker/internal/core/filesystem"
	"kiao/worker/internal/hybridflow-runner/boards"
)

// The activation lives until Stop or loss of the claim, independently of log retention.
type scheduleStore interface {
	Save(scheduleActivation) error
	Remove(string) error
	List() ([]scheduleActivation, error)
}

type localSchedules string

func (s localSchedules) dir() string {
	return filepath.Join(string(s), "recurring-schedules")
}

func (s localSchedules) Save(a scheduleActivation) error {
	if err := os.MkdirAll(s.dir(), 0700); err != nil {
		return err
	}
	data, err := json.Marshal(a)
	if err != nil {
		return err
	}
	return filesystem.WriteFileAtomic(filepath.Join(s.dir(), a.ID+".json"), data, 0600)
}

func (s localSchedules) Remove(id string) error {
	err := os.Remove(filepath.Join(s.dir(), id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func (s localSchedules) List() ([]scheduleActivation, error) {
	files, err := os.ReadDir(s.dir())
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var active []scheduleActivation
	for _, file := range files {
		id, ok := strings.CutSuffix(file.Name(), ".json")
		if !ok || !chainRunIDRe.MatchString(id) || !file.Type().IsRegular() {
			continue
		}
		var a scheduleActivation
		data, err := os.ReadFile(filepath.Join(s.dir(), file.Name()))
		if err != nil || json.Unmarshal(data, &a) != nil || a.ID != id || a.Handle == "" || a.Node == "" {
			boards.LogChainRun.Warn("cannot load recurring schedule", "run", id)
			continue
		}
		active = append(active, a)
	}
	return active, nil
}
