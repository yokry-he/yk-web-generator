package main

import (
	"encoding/json"
	"io"
	"net/http"
)

func decodeStrictRequest(w http.ResponseWriter, r *http.Request, result any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(result); err != nil || d.Decode(new(any)) != io.EOF {
		writeError(w, http.StatusBadRequest, "invalid_request", "请检查请求字段和数据格式。")
		return false
	}
	return true
}
