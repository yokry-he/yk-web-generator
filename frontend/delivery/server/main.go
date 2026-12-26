package main

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"studioapp/business"
)

// 仅嵌入目标构建产物，蓝图和店员配置都不在静态文件系统。
//
//go:embed dist
var web embed.FS

//go:embed services.json
var services []byte

//go:embed forms.json
var forms []byte

//go:embed public-datasets.json
var snapshots []byte

func main() {
	var enabled struct{ Booking, Forms bool }
	if json.Unmarshal(services, &enabled) != nil {
		log.Fatal("服务配置无效")
	}
	root, err := fs.Sub(web, "dist")
	if err != nil {
		log.Fatal("缺少网页资源")
	}
	mux := http.NewServeMux()
	// 先核对公开范围，错误配置不应触发业务目录初始化。
	handler, err := withSnapshots(mux, snapshots, os.Getenv("STUDIO_PUBLIC_DATASETS"))
	if err != nil {
		log.Fatal(err)
	}
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	if enabled.Booking || enabled.Forms {
		dir := os.Getenv("STUDIO_DATA_DIR")
		if dir == "" {
			dir = ".runtime"
		}
		service, err := business.NewWithServices(dir, os.Getenv("STUDIO_STAFF_PASSWORD"), forms, enabled.Booking)
		if err != nil {
			log.Fatalf("无法启用业务服务：%v", err)
		}
		// 旧标签页可能仍显示相同字段 ID 的旧含义。版本指纹不用于鉴权。
		digest := sha256.Sum256(forms)
		schema := hex.EncodeToString(digest[:])
		mux.Handle("/api/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !enabled.Forms && r.URL.Path == "/api/forms" {
				http.NotFound(w, r)
				return
			}
			if r.Method == http.MethodPost && (r.URL.Path == "/api/forms" || r.URL.Path == "/api/forms/session") && r.Header.Get("X-Studio-Form-Schema") != schema {
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.Header().Set("Cache-Control", "no-store")
				w.WriteHeader(http.StatusConflict)
				_, _ = w.Write([]byte(`{"code":"form_changed","message":"表单已更新，请先保留填写内容，刷新后核对再提交。"}`))
				return
			}
			service.ServeHTTP(w, r)
		}))
	}
	mux.Handle("/", http.FileServerFS(root))
	addr := os.Getenv("STUDIO_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8080"
	}
	server := &http.Server{
		Addr: addr, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "same-origin")
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("X-Frame-Options", "DENY")
			handler.ServeHTTP(w, r)
		}),
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan struct{})
	go func() {
		defer close(done)
		<-ctx.Done()
		stop()
		deadline, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(deadline); err != nil {
			log.Fatalf("停机时仍有未完成请求：%v", err)
		}
	}()
	log.Printf("应用地址 http://%s", addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	<-done
}
