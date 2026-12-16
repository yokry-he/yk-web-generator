package generator

import "testing"

func TestBuilderPublicationMigrationMatchesDeploymentSQL(t *testing.T) {
	migration := BuilderPublicationMigration()
	assertMigrationFileMatches(t, migration.UpPath, migration.UpSQL)
	assertMigrationFileMatches(t, migration.DownPath, migration.DownSQL)
	assertSHA256Matches(t, migration.UpChecksum, migration.UpSQL)
	assertSHA256Matches(t, migration.DownChecksum, migration.DownSQL)
}
