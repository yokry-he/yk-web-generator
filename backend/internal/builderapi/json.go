package builderapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

const absoluteMaxBodyBytes int64 = 2 << 20

type ErrorEnvelope struct {
	Error ErrorBody `json:"error"`
}

type ErrorBody struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Details   any    `json:"details,omitempty"`
	RequestID string `json:"requestId"`
}

type transportError struct {
	status  int
	code    string
	message string
}

func (err *transportError) Error() string { return err.message }

func decodeStrictJSON(w http.ResponseWriter, request *http.Request, maxBytes int64, target any) *transportError {
	request.Body = http.MaxBytesReader(w, request.Body, maxBytes)
	decoder := json.NewDecoder(request.Body)
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		return classifyJSONError(err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err != nil {
			if classified := classifyJSONError(err); classified.code == "request_body_too_large" {
				return classified
			}
		}
		return badRequest("multiple_json_values", "Request body must contain exactly one JSON value.")
	}
	return nil
}

func classifyJSONError(err error) *transportError {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return badRequest("request_body_too_large", "Request body exceeds the configured limit.")
	}
	if strings.HasPrefix(err.Error(), "json: unknown field ") {
		return badRequest("unknown_field", "Request body contains an unknown field.")
	}
	return badRequest("invalid_json", "Request body must be one valid JSON value.")
}

func decodeCanonicalJSON(body []byte, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		if err == nil {
			return errors.New("JSON contains a trailing value")
		}
		return err
	}
	canonical, err := json.Marshal(target)
	if err != nil {
		return err
	}
	if !bytes.Equal(canonical, body) {
		return errors.New("JSON is not canonical")
	}
	return nil
}

func badRequest(code, message string) *transportError {
	return &transportError{status: http.StatusBadRequest, code: code, message: message}
}

func writeJSON(w http.ResponseWriter, status int, payload any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("marshal JSON response: %w", err)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, err = w.Write(body)
	return err
}

func writeRawJSON(w http.ResponseWriter, status int, body json.RawMessage) error {
	if !json.Valid(body) {
		return errors.New("raw response is not valid JSON")
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, err := w.Write(body)
	return err
}
