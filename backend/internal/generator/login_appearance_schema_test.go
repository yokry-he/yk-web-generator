package generator

import "testing"

func TestLoginAppearanceMigrationMatchesDeploymentSQL(t *testing.T) {
	m := LoginAppearanceMigration()
	assertMigrationFileMatches(t, m.UpPath, m.UpSQL)
	assertMigrationFileMatches(t, m.DownPath, m.DownSQL)
}
