package entities

import (
	"regexp"
	"strings"
	"time"
)

// Durations use positive h/m/s/ms components, up to Go's time.Duration limit.
var durationShape = regexp.MustCompile(`^(?:[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h))+$`)

func ReadDuration(raw string) string {
	said := strings.TrimSpace(raw)
	if nodeContextReference.MatchString(said) {
		return said
	}
	if !durationShape.MatchString(said) {
		return ""
	}
	duration, err := time.ParseDuration(said)
	if err != nil || duration <= 0 {
		return ""
	}
	return said
}

var recurringSchedule = regexp.MustCompile(`^(daily|weekly (Mon|Tue|Wed|Thu|Fri|Sat|Sun)|monthly ([1-9]|[12][0-9]|3[01])) ([01][0-9]|2[0-3]):[0-5][0-9]$`)

func ValidateSchedule(at, duration string) error {
	if strings.TrimSpace(at) != "" && ReadSchedule(at) == "" {
		return Invalidf("choose a local datetime, a value reference or a daily, weekly or monthly schedule")
	}
	if strings.TrimSpace(at) != "" && strings.TrimSpace(duration) != "" {
		return Invalidf("choose either a schedule or a duration")
	}
	if strings.TrimSpace(duration) != "" && ReadDuration(duration) == "" {
		return Invalidf("duration must be positive, such as 30s, 15m or 1h30m, or use a value reference")
	}
	return nil
}

func (r PlayResult) ValidateOccurrence() error {
	if r.RepeatAt != "" && (r.Status != StatusDone || r.Workflow != nil || !recurringSchedule.MatchString(r.RepeatAt)) {
		return Invalidf("only a successful recurring Scheduler can keep its claim")
	}
	return nil
}

// Naming a nonempty alternative switches modes in the same write.
func NormalizeSchedulePatch(at, duration **string) error {
	var a, d string
	if *at != nil {
		a = **at
	}
	if *duration != nil {
		d = **duration
	}
	if err := ValidateSchedule(a, d); err != nil {
		return err
	}
	if *at != nil {
		a = ReadSchedule(a)
		*at = &a
	}
	if *duration != nil {
		d = ReadDuration(d)
		*duration = &d
	}
	empty := ""
	if a != "" {
		*duration = &empty
	}
	if d != "" {
		*at = &empty
	}
	return nil
}
