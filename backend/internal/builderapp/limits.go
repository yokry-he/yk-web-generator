package builderapp

import (
	"fmt"
	"time"
)

// MaxJavaScriptSafeInteger is the largest integer exactly representable by a
// JavaScript Number. Builder revisions must remain safe on both storage sides.
const MaxJavaScriptSafeInteger uint64 = 9007199254740991

const maxCreationReceiptDuration = 365 * 24 * time.Hour

func validateCreationReceiptDuration(duration time.Duration) error {
	if duration <= 0 || duration > maxCreationReceiptDuration || duration%time.Microsecond != 0 {
		return fmt.Errorf("creation receipt duration must be a positive whole-microsecond value no greater than 365 days: %w", ErrInvalidArgument)
	}
	return nil
}

func BuilderRevision(revision uint64) (int, error) {
	maxInt := uint64(^uint(0) >> 1)
	if revision > MaxJavaScriptSafeInteger || revision > maxInt {
		return 0, fmt.Errorf("convert storage revision %d: %w", revision, ErrRevisionOutOfRange)
	}
	return int(revision), nil
}

func StorageRevision(revision int) (uint64, error) {
	if revision < 0 || uint64(revision) > MaxJavaScriptSafeInteger {
		return 0, fmt.Errorf("convert builder revision %d: %w", revision, ErrRevisionOutOfRange)
	}
	return uint64(revision), nil
}

// MaxPageJSONBytes and MaxSnapshotJSONBytes measure canonical builder JSON
// before any storage envelope or transport escaping is applied.
// MaxCreationResponseJSONBytes is independent because the persisted clone DTO
// contains the full (up to 10 MiB) snapshot plus project, revision-map, and
// response-envelope overhead; the 12 MiB default bounds that complete payload.
type Limits struct {
	MaxCommands                  int
	MaxPages                     int
	MaxBodyBytes                 int64
	MaxPageJSONBytes             int
	MaxSnapshotJSONBytes         int
	MaxCreationResponseJSONBytes int
	DefaultPageSize              int
	MaxPageSize                  int
	ProcessingLease              time.Duration
	ReceiptRetention             time.Duration
}

func DefaultLimits() Limits {
	return Limits{
		MaxCommands:                  100,
		MaxPages:                     32,
		MaxBodyBytes:                 2 << 20,
		MaxPageJSONBytes:             2 << 20,
		MaxSnapshotJSONBytes:         10 << 20,
		MaxCreationResponseJSONBytes: 12 << 20,
		DefaultPageSize:              20,
		MaxPageSize:                  100,
		ProcessingLease:              2 * time.Minute,
		ReceiptRetention:             24 * time.Hour,
	}
}
