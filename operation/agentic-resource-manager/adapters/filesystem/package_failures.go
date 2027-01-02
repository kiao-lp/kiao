package filesystem

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"maps"

	"kiao/agentic-resource-manager/core/entities"
	"kiao/agentic-resource-manager/lib/diagnostic"
)

// Accessed under the store lock. Keep the last failed attempt across manager
// restarts, independently of a reader's browser and the mutable agent draft.
func (s *Store) publicationFailures(id string) map[string]entities.PackageProblem {
	if failures, ok := s.packageFailures[id]; ok {
		return failures
	}
	failures := map[string]entities.PackageProblem{}
	if s.cache != nil {
		if data, err := s.cache.Read("package-failures:" + id); err == nil {
			_ = json.Unmarshal(data, &failures)
		}
	}
	if failures == nil {
		failures = map[string]entities.PackageProblem{}
	}
	s.packageFailures[id] = failures
	return failures
}

func (s *Store) recordPackageFailure(id, commit string, err error) {
	failures := s.publicationFailures(id)
	var problem entities.PackageProblem
	if err != nil {
		var op *entities.OperationError
		if errors.As(err, &op) {
			problem.Message = op.Message
		} else if message := diagnostic.Filesystem(err); message != "" {
			problem.Message = message
		} else {
			problem.Message = "The resource manager could not prepare the publication. Retry to see the current diagnostic."
		}
		problem.NeedsNewPublication = errors.Is(err, entities.ErrInvalid)
	}
	if failures[commit] == problem {
		return
	}
	if err == nil {
		delete(failures, commit)
	} else {
		failures[commit] = problem
	}
	if err := s.savePackageFailures(id, failures); err != nil {
		slog.Warn("could not save publication diagnostics", "error", err)
	}
}

func (s *Store) ClearPackageProblem(_ context.Context, id, commit string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !commitID.MatchString(commit) {
		return entities.Invalidf("a full Git commit is required")
	}
	if _, _, err := s.findMetadata(id); err != nil {
		return err
	}
	failures := s.publicationFailures(id)
	if _, found := failures[commit]; !found {
		return nil
	}
	next := maps.Clone(failures)
	delete(next, commit)
	if err := s.savePackageFailures(id, next); err != nil {
		return &entities.OperationError{Message: "Could not clear the preparation message in the resource manager's cache.", Cause: err}
	}
	s.packageFailures[id] = next
	return nil
}

func (s *Store) savePackageFailures(id string, failures map[string]entities.PackageProblem) error {
	if s.cache == nil {
		return nil
	}
	data, err := json.Marshal(failures)
	if err != nil {
		return err
	}
	return s.cache.Write("package-failures:"+id, data)
}
