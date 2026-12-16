package builderapi

import (
	"errors"
	"net/http"

	"yk-web-generator/backend/internal/builderapp"
)

type publicationResponse struct {
	Publication *builderapp.Publication `json:"publication"`
}

func (handler *Handler) getPublication(w http.ResponseWriter, r *http.Request, ctx requestContext) {
	publication, err := handler.service.GetPublication(r.Context(), ctx.actor, ctx.route.documentID)
	if err != nil {
		handler.writeApplicationError(w, ctx.requestID, err)
		return
	}
	if publication != nil && !publication.Valid() {
		handler.writeApplicationError(w, ctx.requestID, errors.New("发布记录无效"))
		return
	}
	handler.writeSuccessJSON(w, ctx.requestID, http.StatusOK, publicationResponse{Publication: publication}, "")
}

func (handler *Handler) publishVersion(w http.ResponseWriter, r *http.Request, ctx requestContext) {
	var body struct {
		VersionID         string  `json:"versionId"`
		ExpectedVersionID *string `json:"expectedVersionId"`
	}
	if err := decodeStrictJSON(w, r, handler.maxBodyBytes, &body); err != nil {
		handler.writeTransportError(w, ctx.requestID, err)
		return
	}
	if !validID(body.VersionID) || body.ExpectedVersionID == nil || (*body.ExpectedVersionID != "" && !validID(*body.ExpectedVersionID)) {
		handler.writeTransportError(w, ctx.requestID, badRequest("invalid_argument", "请提供目标版本 ID 和预期的线上版本 ID。"))
		return
	}
	if handler.preparePublication != nil && handler.preparePublication() != nil {
		handler.writeTransportError(w, ctx.requestID, &transportError{status: http.StatusServiceUnavailable, code: "visitor_runtime_unavailable", message: "访客运行时尚未就绪，请检查构建后重试。"})
		return
	}
	publication, err := handler.service.PublishVersion(r.Context(), ctx.actor, ctx.route.documentID, body.VersionID, *body.ExpectedVersionID)
	if err != nil {
		handler.writeApplicationError(w, ctx.requestID, err)
		return
	}
	if !publication.Valid() || publication.VersionID != body.VersionID {
		handler.writeApplicationError(w, ctx.requestID, errors.New("发布结果与目标版本不符"))
		return
	}
	handler.writeSuccessJSON(w, ctx.requestID, http.StatusOK, publicationResponse{Publication: &publication}, "")
}
