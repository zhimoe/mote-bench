// Package testutil provides fixtures shared by desktop and host tests.
package testutil

import (
	"fmt"
	"net/http"
	"strings"
)

// MockCompletion streams a fixed OpenAI-compatible chat response.
func MockCompletion(w http.ResponseWriter, r *http.Request) {
	if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	flusher, _ := w.(http.Flusher)
	chunks := []string{
		`{"id":"c1","object":"chat.completion.chunk","model":"mock-model","choices":[{"index":0,"delta":{"role":"assistant","content":"Mock reply: "}}]}`,
		`{"id":"c1","object":"chat.completion.chunk","model":"mock-model","choices":[{"index":0,"delta":{"content":"all systems nominal."}}]}`,
		`{"id":"c1","object":"chat.completion.chunk","model":"mock-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}`,
	}
	for _, c := range chunks {
		fmt.Fprintf(w, "data: %s\n\n", c)
		if flusher != nil {
			flusher.Flush()
		}
	}
	fmt.Fprint(w, "data: [DONE]\n\n")
}
