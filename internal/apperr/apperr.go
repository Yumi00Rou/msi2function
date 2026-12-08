// Package apperr defines the error shape returned to the UI:
// {"message": "one plain sentence", "detail": "raw error"}.
//
// Wails v2 rejects the JS promise with err.Error(), so Error() returns the
// JSON form; the frontend api.ts parses it with JSON.parse and falls back to
// {message: raw, detail: raw} if parsing fails.
package apperr

import (
	"encoding/json"
	"errors"
)

// Error is a user-facing error. Message is shown as-is, Detail goes into a
// "details" disclosure and the log.
type Error struct {
	Message string `json:"message"`
	Detail  string `json:"detail"`
	cause   error
}

func (e *Error) Error() string {
	b, _ := json.Marshal(struct {
		Message   string `json:"message"`
		MessageEn string `json:"messageEn,omitempty"`
		Detail    string `json:"detail"`
	}{e.Message, English(e.Message), e.Detail})
	return string(b)
}

func (e *Error) Unwrap() error { return e.cause }

// New makes an error with a plain message and an optional cause.
func New(message string, cause error) *Error {
	e := &Error{Message: message, cause: cause}
	if cause != nil {
		var inner *Error
		if errors.As(cause, &inner) {
			e.Detail = inner.Detail
			if e.Detail == "" {
				e.Detail = inner.Message
			}
		} else {
			e.Detail = cause.Error()
		}
	}
	return e
}

// Msg makes an error without a cause; Detail repeats the message.
func Msg(message string) *Error { return &Error{Message: message, Detail: message} }

// Wrap keeps an existing *Error unchanged and wraps anything else with message.
func Wrap(message string, err error) error {
	if err == nil {
		return nil
	}
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return New(message, err)
}

// MessageOf returns the plain message of err (or err.Error() for other errors).
func MessageOf(err error) string {
	if err == nil {
		return ""
	}
	var e *Error
	if errors.As(err, &e) {
		return e.Message
	}
	return err.Error()
}
