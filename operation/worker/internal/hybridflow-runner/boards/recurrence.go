package boards

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

var recurrencePattern = regexp.MustCompile(`^(?:daily|weekly (Mon|Tue|Wed|Thu|Fri|Sat|Sun)|monthly ([1-9]|[12][0-9]|3[01])) ([01][0-9]|2[0-3]):([0-5][0-9])$`)

// Recurrence is a local wall time with an optional weekday or day of the month.
type Recurrence struct {
	weekday           string
	day, hour, minute int
}

func ParseRecurrence(at string) (Recurrence, bool) {
	parts := recurrencePattern.FindStringSubmatch(strings.TrimSpace(at))
	if parts == nil {
		return Recurrence{}, false
	}
	day, _ := strconv.Atoi(parts[2])
	hour, _ := strconv.Atoi(parts[3])
	minute, _ := strconv.Atoi(parts[4])
	return Recurrence{parts[1], day, hour, minute}, true
}

// Next chooses one instant per matching date, strictly after the previous wait.
// Walk calendar dates independently of the zone so a short month or a missing
// wall time cannot roll over into another occurrence.
func (r Recurrence) Next(after time.Time) time.Time {
	y, m, d := after.Date()
	for date := time.Date(y, m, d, 0, 0, 0, 0, time.UTC); ; date = date.AddDate(0, 0, 1) {
		if r.day != 0 && date.Day() != r.day || r.weekday != "" && date.Format("Mon") != r.weekday {
			continue
		}
		y, m, d = date.Date()
		when := time.Date(y, m, d, r.hour, r.minute, 0, 0, after.Location())
		if when.After(after) && when.Day() == d && when.Hour() == r.hour && when.Minute() == r.minute {
			return when
		}
	}
}
