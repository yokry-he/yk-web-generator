package builderapp

import (
	"regexp"
	"unicode/utf8"
)

var stableRepositoryIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)

// ValidRepositoryID matches the shared VARCHAR(64) identity contract used by
// Builder aggregate and child records at every persistence boundary.
func ValidRepositoryID(value string) bool {
	return utf8.ValidString(value) && stableRepositoryIDPattern.MatchString(value)
}
