// Package scheduler manages recurring cron-scheduled Pi tasks.
package scheduler

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Schedule represents a parsed 5-field cron expression:
// minute (0-59), hour (0-23), day-of-month (1-31), month (1-12), day-of-week (0-6, Sunday=0).
type Schedule struct {
	minute [60]bool
	hour   [24]bool
	dom    [32]bool
	month  [13]bool
	dow    [7]bool
	domAny bool
	dowAny bool
}

// ParseCron parses a standard 5-field cron expression (or @hourly/@daily/@weekly).
func ParseCron(expr string) (Schedule, error) {
	expr = strings.TrimSpace(expr)
	switch expr {
	case "@hourly":
		expr = "0 * * * *"
	case "@daily", "@midnight":
		expr = "0 0 * * *"
	case "@weekly":
		expr = "0 0 * * 0"
	}
	fields := strings.Fields(expr)
	if len(fields) != 5 {
		return Schedule{}, errors.New("cron expression must have 5 fields (minute hour day month weekday)")
	}
	var s Schedule
	var err error
	if err = parseField(fields[0], 0, 59, s.minute[:]); err != nil {
		return Schedule{}, fmt.Errorf("minute: %w", err)
	}
	if err = parseField(fields[1], 0, 23, s.hour[:]); err != nil {
		return Schedule{}, fmt.Errorf("hour: %w", err)
	}
	s.domAny = fields[2] == "*"
	if err = parseField(fields[2], 1, 31, s.dom[:]); err != nil {
		return Schedule{}, fmt.Errorf("day of month: %w", err)
	}
	if err = parseField(fields[3], 1, 12, s.month[:]); err != nil {
		return Schedule{}, fmt.Errorf("month: %w", err)
	}
	s.dowAny = fields[4] == "*"
	if err = parseDOW(fields[4], s.dow[:]); err != nil {
		return Schedule{}, fmt.Errorf("day of week: %w", err)
	}
	return s, nil
}

func parseDOW(field string, dst []bool) error {
	var tmp [8]bool
	if err := parseField(field, 0, 7, tmp[:]); err != nil {
		return err
	}
	for i := range 7 {
		dst[i] = tmp[i]
	}
	if tmp[7] {
		dst[0] = true
	}
	return nil
}

func parseField(field string, minVal, maxVal int, dst []bool) error {
	for part := range strings.SplitSeq(field, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			return errors.New("empty list item")
		}
		rangePart, stepPart, hasStep := strings.Cut(part, "/")
		step := 1
		if hasStep {
			n, err := strconv.Atoi(stepPart)
			if err != nil || n <= 0 {
				return fmt.Errorf("invalid step %q", stepPart)
			}
			step = n
		}
		var start, end int
		switch {
		case rangePart == "*":
			start, end = minVal, maxVal
		case strings.Contains(rangePart, "-"):
			loStr, hiStr, _ := strings.Cut(rangePart, "-")
			lo, err1 := strconv.Atoi(loStr)
			hi, err2 := strconv.Atoi(hiStr)
			if err1 != nil || err2 != nil || lo < minVal || hi > maxVal || lo > hi {
				return fmt.Errorf("invalid range %q", rangePart)
			}
			start, end = lo, hi
		default:
			v, err := strconv.Atoi(rangePart)
			if err != nil || v < minVal || v > maxVal {
				return fmt.Errorf("value %q out of range %d-%d", rangePart, minVal, maxVal)
			}
			start = v
			if hasStep {
				end = maxVal
			} else {
				end = v
			}
		}
		for i := start; i <= end; i += step {
			dst[i] = true
		}
	}
	return nil
}

func (s Schedule) matchesDay(t time.Time) bool {
	domMatch := s.dom[t.Day()]
	dowMatch := s.dow[int(t.Weekday())]
	if !s.domAny && !s.dowAny {
		return domMatch || dowMatch
	}
	return domMatch && dowMatch
}

// nextAfter advances to candidate unless time.Date normalized a nonexistent
// local time (such as a DST spring-forward hour) backwards; in that case it
// steps by one minute so the loop always makes progress.
func nextAfter(current, candidate time.Time) time.Time {
	if candidate.After(current) {
		return candidate
	}
	return current.Add(time.Minute)
}

// Next returns the earliest time strictly after t that matches the schedule.
func (s Schedule) Next(after time.Time) (time.Time, error) {
	t := after.Truncate(time.Minute).Add(time.Minute)
	limit := t.AddDate(5, 0, 0)
	for t.Before(limit) {
		if !s.month[int(t.Month())] {
			t = nextAfter(t, time.Date(t.Year(), t.Month()+1, 1, 0, 0, 0, 0, t.Location()))
			continue
		}
		if !s.matchesDay(t) {
			t = nextAfter(t, time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, t.Location()))
			continue
		}
		if !s.hour[t.Hour()] {
			t = nextAfter(t, time.Date(t.Year(), t.Month(), t.Day(), t.Hour()+1, 0, 0, 0, t.Location()))
			continue
		}
		if !s.minute[t.Minute()] {
			t = t.Add(time.Minute)
			continue
		}
		return t, nil
	}
	return time.Time{}, errors.New("no matching run time within 5 years")
}
