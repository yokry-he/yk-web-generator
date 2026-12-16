package businessdata

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"yk-web-generator/backend/internal/builderapp"
)

type ActionInput struct {
	Name           string `json:"name"`
	ConnectionID   string `json:"connectionId"`
	Table          string `json:"table"`
	IDColumn       string `json:"idColumn"`
	TitleColumn    string `json:"titleColumn"`
	PriceColumn    string `json:"priceColumn"`
	ListedColumn   string `json:"listedColumn"`
	RevisionColumn string `json:"revisionColumn"`
}

type Action struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func (a ActionInput) validate() error {
	if !validName(a.Name) || !builderapp.ValidRepositoryID(a.ConnectionID) || !identifier.MatchString(a.Table) {
		return ErrInvalid
	}
	seen := map[string]bool{}
	for _, c := range []string{a.IDColumn, a.TitleColumn, a.PriceColumn, a.ListedColumn, a.RevisionColumn} {
		key := strings.ToLower(c)
		if !identifier.MatchString(c) || seen[key] {
			return ErrInvalid
		}
		seen[key] = true
	}
	return nil
}

func (s *Service) Actions(ctx context.Context, doc string) ([]Action, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT a.id, JSON_UNQUOTE(JSON_EXTRACT(a.definition_json,'$.name'))
        FROM yk_business_actions a JOIN yk_business_connections c ON c.id=a.connection_id
        WHERE c.document_id=BINARY ? AND c.enabled=1 ORDER BY a.id`, doc)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Action{}
	for rows.Next() {
		var a Action
		if err = rows.Scan(&a.ID, &a.Name); err != nil {
			return nil, err
		}
		result = append(result, a)
	}
	return result, rows.Err()
}

func (s *Service) CreateAction(ctx context.Context, doc string, a ActionInput) (Action, error) {
	a.Name = strings.TrimSpace(a.Name)
	if err := a.validate(); err != nil {
		return Action{}, err
	}
	c, err := scanConnection(s.db.QueryRowContext(ctx, "SELECT "+connectionFields+" FROM yk_business_connections WHERE document_id=BINARY ? AND id=BINARY ? AND enabled=1", doc, a.ConnectionID))
	if err != nil {
		return Action{}, err
	}
	err = s.productTx(ctx, c, a, false, func(ctx context.Context, tx *sql.Tx, _ productLimits) error {
		// 只编译指定三列的零行更新，验证目标账号确实具有写权限，登记时不动业务记录。
		price, listed, revision := quote(a.PriceColumn), quote(a.ListedColumn), quote(a.RevisionColumn)
		statement := "UPDATE " + quote(a.Table) + " SET " + price + "=" + price + ", " + listed + "=" + listed + ", " + revision + "=" + revision + " WHERE FALSE"
		_, err := tx.ExecContext(ctx, statement)
		if err != nil {
			return ErrUnavailable
		}
		return nil
	})
	if err != nil {
		return Action{}, err
	}
	raw, err := json.Marshal(a)
	if err != nil {
		return Action{}, err
	}
	action := Action{ID: "action_" + rand.Text(), Name: a.Name}
	_, err = s.db.ExecContext(ctx, "INSERT INTO yk_business_actions (id,connection_id,definition_json) VALUES (?,?,?)", action.ID, c.ID, raw)
	return action, err
}

func (s *Service) lookupAction(ctx context.Context, doc, id string) (Connection, ActionInput, error) {
	var c Connection
	var a ActionInput
	var raw []byte
	if !builderapp.ValidRepositoryID(doc) || !builderapp.ValidRepositoryID(id) {
		return c, a, ErrNotFound
	}
	err := s.db.QueryRowContext(ctx, `SELECT c.id,c.name,c.host_name,c.port_number,c.database_name,c.user_name,c.secret_ref,c.enabled,a.definition_json
        FROM yk_business_actions a JOIN yk_business_connections c ON c.id=a.connection_id
        WHERE c.document_id=BINARY ? AND a.id=BINARY ? AND c.enabled=1`, doc, id).Scan(&c.ID, &c.Name, &c.Host, &c.Port, &c.Database, &c.User, &c.SecretRef, &c.Enabled, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return c, a, ErrNotFound
	}
	if err != nil {
		return c, a, err
	}
	if err = json.Unmarshal(raw, &a); err != nil {
		return c, a, err
	}
	if c.ID != a.ConnectionID {
		return c, a, ErrInvalid
	}
	return c, a, a.validate()
}

// Action 用于发布校验，只返回当前文档下已启用的动作修订。
func (s *Service) Action(ctx context.Context, doc, id string) (Action, error) {
	_, a, err := s.lookupAction(ctx, doc, id)
	return Action{ID: id, Name: a.Name}, err
}

type Member struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Email  string `json:"email"`
	Access string `json:"access"`
}

// Members 从认证仓库实际使用的账号表提供授权候选，按字面子串检索。
func (s *Service) Members(ctx context.Context, doc, search string) ([]Member, error) {
	if len(search) > 512 {
		return nil, ErrInvalid
	}
	rows, err := s.db.QueryContext(ctx, `SELECT u.id,u.display_name,u.email,COALESCE(m.access_level,'none')
        FROM yk_users u LEFT JOIN yk_business_members m ON m.user_id=u.id AND m.document_id=BINARY ?
        WHERE u.status='active' AND (LOCATE(?,u.display_name)>0 OR LOCATE(?,u.email)>0)
        ORDER BY (m.id IS NULL),u.display_name,u.id LIMIT 100`, doc, search, search)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.ID, &m.Name, &m.Email, &m.Access); err != nil {
			return nil, err
		}
		result = append(result, m)
	}
	return result, rows.Err()
}

func (s *Service) SetMember(ctx context.Context, doc, user, access string) error {
	if !builderapp.ValidRepositoryID(user) {
		return ErrInvalid
	}
	if access == "none" {
		_, err := s.db.ExecContext(ctx, "DELETE FROM yk_business_members WHERE document_id=BINARY ? AND user_id=BINARY ?", doc, user)
		return err
	}
	if access != "read" && access != "edit" {
		return ErrInvalid
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	err = tx.QueryRowContext(ctx, "SELECT id FROM yk_users WHERE id=BINARY ? AND status='active' FOR SHARE", user).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO yk_business_members (id,document_id,user_id,access_level) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE access_level=?", "member_"+rand.Text(), doc, id, access, access)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Service) Access(ctx context.Context, doc, user string) (string, error) {
	var access string
	err := s.db.QueryRowContext(ctx, "SELECT access_level FROM yk_business_members WHERE document_id=BINARY ? AND user_id=BINARY ?", doc, user).Scan(&access)
	if errors.Is(err, sql.ErrNoRows) {
		return "none", nil
	}
	return access, err
}
