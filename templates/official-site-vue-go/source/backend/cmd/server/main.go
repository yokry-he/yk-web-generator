package main

import (
	_ "embed"
	"encoding/json"
	"log"
	"net/http"
	"time"
)

//go:embed name.txt
var siteName string

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{
			"status": "ok",
			"app":    siteName,
			"time":   time.Now().Format(time.RFC3339),
		})
	})

	log.Println("official site API listening on :8080")
	if err := http.ListenAndServe(":8080", mux); err != nil {
		log.Fatal(err)
	}
}
