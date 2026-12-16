package generator

import "testing"

func TestBusinessMigrationMatchesDeploymentSQL(t *testing.T) {
	m := BusinessDataMigration()
	assertMigrationFileMatches(t, m.UpPath, m.UpSQL)
	assertMigrationFileMatches(t, m.DownPath, m.DownSQL)
}

func TestBusinessManagementMigrationMatchesDeploymentSQL(t *testing.T) {
	m := BusinessManagementMigration()
	assertMigrationFileMatches(t, m.UpPath, m.UpSQL)
	assertMigrationFileMatches(t, m.DownPath, m.DownSQL)
}
