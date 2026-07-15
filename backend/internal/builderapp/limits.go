package builderapp

import (
	"fmt"
	"time"
)

// MaxJavaScriptSafeInteger is the largest integer exactly representable by a
// JavaScript Number. Builder revisions must remain safe on both storage sides.
const MaxJavaScriptSafeInteger uint64 = 9007199254740991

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
type Limits struct {
	MaxCommands          int
	MaxPages             int
	MaxBodyBytes         int64
	MaxPageJSONBytes     int
	MaxSnapshotJSONBytes int
	DefaultPageSize      int
	MaxPageSize          int
	ProcessingLease      time.Duration
	ReceiptRetention     time.Duration
}

func DefaultLimits() Limits {
	return Limits{
		MaxCommands:          100,
		MaxPages:             32,
		MaxBodyBytes:         2 << 20,
		MaxPageJSONBytes:     2 << 20,
		MaxSnapshotJSONBytes: 10 << 20,
		DefaultPageSize:      20,
		MaxPageSize:          100,
		ProcessingLease:      2 * time.Minute,
		ReceiptRetention:     24 * time.Hour,
	}
}
