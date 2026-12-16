package authn

import (
	_ "embed"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"slices"
)

var ErrLoginAppearanceConflict = errors.New("登录外观已被其他管理员更新")
var ErrInvalidLoginAppearance = errors.New("启用列表须由不重复的内置主题组成，默认主题须在列表中")

// Revision 为调用方上次读到的版本。未发布为 0，数据库每次成功发布递增一次。
type LoginAppearance struct {
	EnabledIDs []string `json:"enabledIds"`
	DefaultID  string   `json:"defaultId"`
	Revision   uint64   `json:"revision"`
}

//go:embed login-themes.json
var loginCatalogJSON []byte

// ID 同时用作公共资源文件名；启动时拒绝重复或无效 ID，防止发布无法渲染的配置。
var loginDefaults = func() LoginAppearance {
	snapshot, err := parseLoginCatalog(loginCatalogJSON)
	if err != nil {
		panic(err)
	}
	return snapshot
}()

var loginIDPattern = regexp.MustCompile(`^login-[a-z0-9]+(-[a-z0-9]+)*$`)

func parseLoginCatalog(data []byte) (LoginAppearance, error) {
	var catalog struct {
		DefaultID string `json:"defaultId"`
		Themes    []struct {
			ID string `json:"id"`
		} `json:"themes"`
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		return LoginAppearance{}, err
	}
	snapshot := LoginAppearance{DefaultID: catalog.DefaultID}
	for _, theme := range catalog.Themes {
		if !loginIDPattern.MatchString(theme.ID) || len(theme.ID) > 64 || slices.Contains(snapshot.EnabledIDs, theme.ID) {
			return LoginAppearance{}, errors.New("登录主题目录包含无效或重复 ID")
		}
		snapshot.EnabledIDs = append(snapshot.EnabledIDs, theme.ID)
	}
	if !slices.Contains(snapshot.EnabledIDs, snapshot.DefaultID) {
		return LoginAppearance{}, errors.New("默认登录主题未在目录中登记")
	}
	return snapshot, nil
}

func DefaultLoginAppearance() LoginAppearance {
	return LoginAppearance{DefaultID: loginDefaults.DefaultID, EnabledIDs: slices.Clone(loginDefaults.EnabledIDs)}
}

// 开发启动器显式指定 Vite 在图片校验完成后原子替换的快照。正式服务始终可使用内嵌目录。
func CurrentLoginCatalog() (LoginAppearance, error) {
	path := os.Getenv("YK_DEV_LOGIN_CATALOG")
	if path == "" {
		return DefaultLoginAppearance(), nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return DefaultLoginAppearance(), nil
	}
	if err != nil {
		return LoginAppearance{}, err
	}
	return parseLoginCatalog(data)
}

// 尚无发布记录时，以二进制随附的初始主题为基线。开发中热加入的主题须先由管理员启用。
func InitialLoginAppearance(catalog LoginAppearance) LoginAppearance {
	initial := DefaultLoginAppearance()
	initial.EnabledIDs = slices.DeleteFunc(initial.EnabledIDs, func(id string) bool {
		return !slices.Contains(catalog.EnabledIDs, id)
	})
	if len(initial.EnabledIDs) == 0 {
		initial.EnabledIDs = []string{catalog.DefaultID}
	}
	if !slices.Contains(initial.EnabledIDs, initial.DefaultID) {
		initial.DefaultID = initial.EnabledIDs[0]
	}
	return initial
}

// 客户端顺序就是访客看到的主题顺序。一次读写操作只使用同一个目录快照。
func (p LoginAppearance) ValidFor(snapshot LoginAppearance) bool {
	catalog := snapshot.EnabledIDs
	if len(p.EnabledIDs) == 0 || len(p.EnabledIDs) > len(catalog) || !slices.Contains(p.EnabledIDs, p.DefaultID) {
		return false
	}
	for i, id := range p.EnabledIDs {
		if !slices.Contains(catalog, id) || slices.Contains(p.EnabledIDs[:i], id) {
			return false
		}
	}
	return true
}
