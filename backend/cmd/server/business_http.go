package main

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"time"

	"yk-web-generator/backend/internal/authn"
	"yk-web-generator/backend/internal/builder"
	"yk-web-generator/backend/internal/builderapp"
	"yk-web-generator/backend/internal/businessdata"
)

type documentProjectReader func(context.Context, string) (builderapp.DocumentProjectAccess, error)

// 复用 Builder 的项目归属与平台管理员权限。所有路由也经过外层 Cookie 会话与写请求 CSRF 验证。
func withBusinessRoutes(fallback http.Handler, svc *businessdata.Service, project documentProjectReader, publication productLayoutReader) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/", fallback)
	const prefix = "/api/builder/documents/{documentID}/business/"
	route := func(method, path string, management bool, execute func(http.ResponseWriter, *http.Request, string, bool)) {
		mux.HandleFunc(method+" "+prefix+path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			actor, ok := requirePlatformSession(w, r)
			if !ok {
				return
			}
			canManage := actor.HasPermission("settings.manage")
			if !canManage && (management || !actor.HasPermission("builder.read")) {
				writeError(w, http.StatusForbidden, "permission_denied", "当前账号没有所需的项目业务配置权限。")
				return
			}
			doc := r.PathValue("documentID")
			if r.URL.RawPath != "" || !builderapp.ValidRepositoryID(doc) {
				businessError(w, businessdata.ErrNotFound)
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
			defer cancel()
			scope, err := project(ctx, doc)
			if err != nil {
				businessError(w, err)
				return
			}
			if scope.DocumentID != doc || !builderapp.ValidRepositoryID(scope.ProjectID) || !canManage && scope.ProjectCreatedBy != actor.UserID {
				businessError(w, businessdata.ErrNotFound)
				return
			}
			execute(w, r.WithContext(ctx), doc, canManage)
		})
	}
	route("GET", "catalog", false, func(w http.ResponseWriter, r *http.Request, doc string, canManage bool) {
		list, err := svc.Catalog(r.Context(), doc)
		if err != nil {
			businessError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"queries": list, "canManage": canManage})
	})
	route("GET", "connections", true, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		list, err := svc.Connections(r.Context(), doc)
		if err != nil {
			businessError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"connections": list})
	})
	route("POST", "connections", true, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		c := businessdata.Connection{Enabled: true}
		if !decodeStrictRequest(w, r, &c) {
			return
		}
		created, err := svc.CreateConnection(r.Context(), doc, c)
		if err != nil {
			businessError(w, err)
			return
		}
		recordRequestAudit(r, "business.connection.create", "builder", doc, "success", map[string]string{"connectionId": created.ID})
		writeJSON(w, http.StatusCreated, created)
	})
	route("PATCH", "connections/{connectionID}", true, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		var input struct {
			Enabled *bool `json:"enabled"`
		}
		if !decodeStrictRequest(w, r, &input) {
			return
		}
		if input.Enabled == nil {
			businessError(w, businessdata.ErrInvalid)
			return
		}
		c, err := svc.SetEnabled(r.Context(), doc, r.PathValue("connectionID"), *input.Enabled)
		if err != nil {
			businessError(w, err)
			return
		}
		recordRequestAudit(r, "business.connection.set_enabled", "builder", doc, "success", map[string]string{"connectionId": c.ID})
		writeJSON(w, http.StatusOK, c)
	})
	route("POST", "queries", true, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		var input businessdata.QueryInput
		if !decodeStrictRequest(w, r, &input) {
			return
		}
		created, err := svc.CreateQuery(r.Context(), doc, input)
		if err != nil {
			businessError(w, err)
			return
		}
		recordRequestAudit(r, "business.query.create", "builder", doc, "success", map[string]string{"queryId": created.ID})
		writeJSON(w, http.StatusCreated, created)
	})
	route("GET", "queries/{queryID}/preview", false, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		public := false
		if values, ok := r.URL.Query()["public"]; ok {
			if len(values) != 1 || values[0] != "1" {
				businessError(w, businessdata.ErrInvalid)
				return
			}
			public = true
		}
		rows, err := svc.Resolve(r.Context(), doc, r.PathValue("queryID"), public)
		if err != nil {
			businessError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"rows": rows})
	})
	route("GET", "actions", false, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		list, err := svc.Actions(r.Context(), doc)
		if err != nil {
			businessError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"actions": list})
	})
	route("GET", "actions/{actionID}/preview", false, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		writeActionPreview(w, r, svc, doc)
	})
	route("POST", "actions", true, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		var a businessdata.ActionInput
		if !decodeStrictRequest(w, r, &a) {
			return
		}
		action, err := svc.CreateAction(r.Context(), doc, a)
		if err != nil {
			businessError(w, err)
			return
		}
		recordRequestAudit(r, "business.action.create", "builder", doc, "success", map[string]string{"actionId": action.ID})
		writeJSON(w, http.StatusCreated, action)
	})
	route("GET", "members", true, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		list, err := svc.Members(r.Context(), doc, r.URL.Query().Get("search"))
		if err != nil {
			businessError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"members": list})
	})
	route("PUT", "members/{userID}", true, func(w http.ResponseWriter, r *http.Request, doc string, _ bool) {
		var input struct {
			Access string `json:"access"`
		}
		if !decodeStrictRequest(w, r, &input) {
			return
		}
		uid := r.PathValue("userID")
		if err := svc.SetMember(r.Context(), doc, uid, input.Access); err != nil {
			businessError(w, err)
			return
		}
		recordRequestAudit(r, "business.member.set_access", "builder", doc, "success", map[string]string{"userId": uid, "access": input.Access})
		w.WriteHeader(http.StatusNoContent)
	})
	mountProductRuntime(mux, svc, publication)
	return mux
}

type productLayoutReader func(context.Context, string) (string, []string, builder.ManagementColumns, error)
type productRuntimeService interface {
	Access(context.Context, string, string) (string, error)
	Products(context.Context, string, string, string) (businessdata.ProductPage, error)
	UpdateProduct(context.Context, string, string, businessdata.ProductUpdate) (businessdata.Product, error)
}

// 作者的项目文档访问由外层路由核实，业务行另需同一项目的管理页读权。
func writeActionPreview(w http.ResponseWriter, r *http.Request, svc productRuntimeService, doc string) {
	actor, ok := requirePlatformSession(w, r)
	if !ok {
		return
	}
	access, err := productAccess(r.Context(), svc, doc, actor)
	if err != nil {
		businessError(w, err)
		return
	}
	if access != "read" && access != "edit" {
		writeError(w, http.StatusForbidden, "permission_denied", "当前账号没有此项目的商品数据读取权限。")
		return
	}
	page, err := svc.Products(r.Context(), doc, r.PathValue("actionID"), "")
	if err != nil {
		businessError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rows": page.Rows})
}

func productAccess(ctx context.Context, svc productRuntimeService, doc string, actor authn.ApplicationActor) (string, error) {
	if actor.HasPermission("settings.manage") {
		return "edit", nil
	}
	return svc.Access(ctx, doc, actor.UserID)
}

// 管理页使用独立的项目成员授权。每个请求都重新读取线上布局和绑定动作，草稿及历史版本不能直接执行。
func mountProductRuntime(mux *http.ServeMux, svc productRuntimeService, publication productLayoutReader) {
	handle := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		actor, ok := requirePlatformSession(w, r)
		if !ok {
			return
		}
		doc := r.PathValue("documentID")
		if r.URL.RawPath != "" || !builderapp.ValidRepositoryID(doc) {
			businessError(w, businessdata.ErrNotFound)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		access, err := productAccess(ctx, svc, doc, actor)
		if err != nil {
			businessError(w, err)
			return
		}
		canEdit := access == "edit"
		if !canEdit && (access != "read" || r.Method == http.MethodPost) {
			writeError(w, http.StatusForbidden, "permission_denied", "当前账号没有此管理页所需的权限。")
			return
		}
		actionID, layout, columns, err := publication(ctx, doc)
		if err != nil {
			businessError(w, err)
			return
		}
		hasForm := slices.Contains(layout, "business.edit-form")
		if !hasForm && !slices.Contains(layout, "business.table") {
			businessError(w, businessdata.ErrNotFound)
			return
		}
		canEdit = canEdit && hasForm
		if r.Method != http.MethodPost {
			query, parseErr := url.ParseQuery(r.URL.RawQuery)
			cursors, provided := query["after"]
			if parseErr != nil || provided && (len(cursors) != 1 || cursors[0] == "") {
				businessError(w, businessdata.ErrInvalid)
				return
			}
			page, err := svc.Products(ctx, doc, actionID, query.Get("after"))
			if err != nil {
				businessError(w, err)
				return
			}
			payload := map[string]any{"name": page.Action.Name, "canEdit": canEdit, "actionId": page.Action.ID, "layout": layout, "columns": columns, "rows": page.Rows}
			if page.NextCursor != "" {
				payload["nextCursor"] = page.NextCursor
			}
			writeJSON(w, http.StatusOK, payload)
			return
		}
		if !canEdit {
			writeError(w, http.StatusForbidden, "permission_denied", "已发布管理页没有启用商品编辑。")
			return
		}
		var input businessdata.ProductUpdate
		if !decodeStrictRequest(w, r, &input) {
			return
		}
		if input.ActionID != actionID {
			businessError(w, businessdata.ErrConflict)
			return
		}
		row, err := svc.UpdateProduct(ctx, doc, r.PathValue("rowID"), input)
		if err != nil {
			businessError(w, err)
			return
		}
		recordRequestAudit(r, "business.product.update", "builder", doc, "success", map[string]string{"actionId": actionID, "rowId": row.ID, "revision": row.Revision})
		writeJSON(w, http.StatusOK, row)
	}
	mux.HandleFunc("GET /api/manage/{documentID}/products", handle)
	mux.HandleFunc("POST /api/manage/{documentID}/products/{rowID}", handle)
}

// 对外错误只返回可用于界面提示的分类，不传递驱动异常、内部 SQL 和连接凭据。
func businessError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, businessdata.ErrNotFound), errors.Is(err, builderapp.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "此项目的业务数据或管理页不可用。")
	case errors.Is(err, businessdata.ErrInvalid):
		writeError(w, http.StatusBadRequest, "invalid_configuration", "请检查输入值、业务字段映射和目标表结构。")
	case errors.Is(err, businessdata.ErrConflict):
		writeError(w, http.StatusConflict, "conflict", "数据或发布版本已变化，请重新读取后再提交。")
	case errors.Is(err, businessdata.ErrSize):
		writeError(w, http.StatusUnprocessableEntity, "result_limit", businessdata.ErrSize.Error())
	case errors.Is(err, businessdata.ErrUnavailable):
		writeError(w, http.StatusBadGateway, "business_database_unavailable", businessdata.ErrUnavailable.Error())
	default:
		writeError(w, http.StatusServiceUnavailable, "business_service_unavailable", "项目业务数据服务暂时不可用。")
	}
}
