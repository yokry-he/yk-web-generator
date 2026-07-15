package storage

import (
	"errors"
	"testing"

	"github.com/go-sql-driver/mysql"
	"yk-web-generator/backend/internal/builderapp"
)

func TestMapCreateDocumentWriteErrorClassifiesOnlyProjectConstraint(t *testing.T) {
	tests := []struct {
		name           string
		message        string
		wantProject    bool
		wantRepository bool
	}{
		{
			name:           "project unique constraint",
			message:        "Duplicate entry 'project-1' for key 'yk_builder_documents.uq_builder_documents_project'",
			wantProject:    true,
			wantRepository: false,
		},
		{
			name:           "document primary key",
			message:        "Duplicate entry 'bdoc-1' for key 'yk_builder_documents.PRIMARY'",
			wantProject:    false,
			wantRepository: true,
		},
		{
			name:           "unrelated unique constraint",
			message:        "Duplicate entry '0' for key 'yk_builder_pages.uq_builder_pages_document_sort'",
			wantProject:    false,
			wantRepository: true,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := mapCreateDocumentWriteError(&mysql.MySQLError{Number: 1062, Message: test.message})
			if errors.Is(err, builderapp.ErrProjectBuilderExists) != test.wantProject || errors.Is(err, builderapp.ErrRepositoryConflict) != test.wantRepository {
				t.Fatalf("classified error = %v", err)
			}
		})
	}
}
