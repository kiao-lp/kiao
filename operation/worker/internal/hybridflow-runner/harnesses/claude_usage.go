package harnesses

import (
	"time"
)

const UsageCacheTTL = 30 * time.Second

// UsageError carries instructions safe for the client alongside the cause for worker logs.
type UsageError struct {
	Message string
	Cause   error
}

func (e *UsageError) Error() string { return e.Cause.Error() }

func (e *UsageError) Unwrap() error { return e.Cause }
