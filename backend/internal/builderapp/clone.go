package builderapp

import (
	"fmt"
	"time"

	"yk-web-generator/backend/internal/builder"
)

// Application records delegate Builder ownership to the domain's canonical
// clone implementation. This wrapper only translates the error into the
// stable application boundary; it deliberately contains no model field list.
func cloneBuilderDocument(input builder.Document) (builder.Document, error) {
	output, err := builder.CloneDocument(input)
	if err != nil {
		return builder.Document{}, invalidCloneError(err)
	}
	return output, nil
}

func invalidCloneError(err error) error {
	return fmt.Errorf("clone builder ownership boundary: %w: %v", ErrInvalidArgument, err)
}

func cloneUint64Pointer(value *uint64) *uint64 {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}

func cloneTimePointer(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}

func cloneBytes[T ~[]byte](value T) T {
	if value == nil {
		return nil
	}
	out := make(T, len(value))
	copy(out, value)
	return out
}

func cloneSlice[T any](value []T) []T {
	if value == nil {
		return nil
	}
	out := make([]T, len(value))
	copy(out, value)
	return out
}

func cloneRevisionMap(input map[string]uint64) map[string]uint64 {
	if input == nil {
		return nil
	}
	out := make(map[string]uint64, len(input))
	for key, value := range input {
		out[key] = value
	}
	return out
}
