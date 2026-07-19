package worker

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// maxJobLogBytes 是预览/部署日志接口返回的最大字节数，只读文件尾部，
// 避免长时间运行的会话把日志写到失控后拖垮 API 响应。
const maxJobLogBytes = 64 * 1024

// ErrActiveLimitReached 在活跃预览与部署总数达到上限时返回。
var ErrActiveLimitReached = errors.New("active preview/deployment limit reached")

// GoStaticRuntime 用 Go 标准库直接托管静态目录，替代 python3 -m http.server。
// listener 先绑定再 Serve，端口从分配到服役始终由本进程持有，
// 天然消除了 freePort 先听后放的 TOCTOU 端口竞争；进程退出时端口立即释放，
// 也不会留下孤儿 python 进程。
type GoStaticRuntime struct {
	BindHost string
	// Name 是写入会话记录的 runtime 标签，默认为 go-static。
	Name string
}

func (runtime GoStaticRuntime) Start(_ context.Context, serveDir string, logPath string) (RuntimeProcess, error) {
	host := strings.TrimSpace(runtime.BindHost)
	if host == "" {
		host = "127.0.0.1"
	}
	listener, err := net.Listen("tcp", host+":0")
	if err != nil {
		return RuntimeProcess{}, fmt.Errorf("allocate static runtime listener: %w", err)
	}
	address, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		_ = listener.Close()
		return RuntimeProcess{}, errors.New("allocated address was not tcp")
	}
	name := strings.TrimSpace(runtime.Name)
	if name == "" {
		name = "go-static"
	}
	appendLog(logPath, "starting go static runtime\naddress=http://"+host+":"+strconv.Itoa(address.Port)+"\ndirectory="+serveDir+"\n")

	server := &http.Server{
		Handler:           http.FileServer(http.Dir(serveDir)),
		ReadHeaderTimeout: 5 * time.Second,
	}
	done := make(chan error, 1)
	go func() {
		serveErr := server.Serve(listener)
		if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			appendLog(logPath, "go static runtime exited: "+serveErr.Error()+"\n")
		} else {
			appendLog(logPath, "go static runtime exited\n")
		}
		done <- serveErr
	}()

	return RuntimeProcess{
		Runtime: name,
		PID:     0,
		Port:    address.Port,
		URL:     "http://" + host + ":" + strconv.Itoa(address.Port),
		Command: []string{"go", "http.FileServer", serveDir},
		server:  server,
		done:    done,
	}, nil
}

func (runtime GoStaticRuntime) Stop(ctx context.Context, process RuntimeProcess) error {
	if process.server == nil {
		return nil
	}
	shutdownCtx := ctx
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		shutdownCtx, cancel = context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
	}
	if err := process.server.Shutdown(shutdownCtx); err != nil {
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		_ = process.server.Close()
		return err
	}
	return nil
}

// ActiveSlotLimiter 限制同时活跃的预览与部署进程总数。两个 worker 共享同一个
// limiter，保证合并上限生效；slot 在会话停止或过期清理时释放。
type ActiveSlotLimiter struct {
	mu     sync.Mutex
	max    int
	active int
}

func NewActiveSlotLimiter(max int) *ActiveSlotLimiter {
	if max <= 0 {
		max = 10
	}
	return &ActiveSlotLimiter{max: max}
}

func (limiter *ActiveSlotLimiter) Acquire() error {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	if limiter.active >= limiter.max {
		return fmt.Errorf("%w (max %d)", ErrActiveLimitReached, limiter.max)
	}
	limiter.active++
	return nil
}

func (limiter *ActiveSlotLimiter) Release() {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	if limiter.active > 0 {
		limiter.active--
	}
}

func (limiter *ActiveSlotLimiter) Active() int {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	return limiter.active
}

func (limiter *ActiveSlotLimiter) Max() int {
	return limiter.max
}

var (
	sharedLimiterMu sync.Mutex
	sharedLimiter   *ActiveSlotLimiter
)

// defaultActiveSlotLimiter 返回进程级共享 limiter，上限由 WORKER_MAX_ACTIVE
// 控制，默认 10。只有显式注入 Limiter 的测试才会绕开它。
func defaultActiveSlotLimiter() *ActiveSlotLimiter {
	sharedLimiterMu.Lock()
	defer sharedLimiterMu.Unlock()
	if sharedLimiter == nil {
		sharedLimiter = NewActiveSlotLimiter(maxActiveFromEnv(os.Getenv("WORKER_MAX_ACTIVE")))
	}
	return sharedLimiter
}

func maxActiveFromEnv(value string) int {
	if parsed, err := strconv.Atoi(strings.TrimSpace(value)); err == nil && parsed > 0 {
		return parsed
	}
	return 10
}

// newRunID 生成 项目ID-UnixNano-随机6位后缀 形式的会话/部署 ID。
// 旧格式只精确到秒，同一项目一秒内的第二次启动会碰撞并互相覆盖工作区。
func newRunID(projectID string) string {
	suffix := make([]byte, 3)
	if _, err := rand.Read(suffix); err != nil {
		return fmt.Sprintf("%s-%d", projectID, time.Now().UnixNano())
	}
	return fmt.Sprintf("%s-%d-%s", projectID, time.Now().UnixNano(), hex.EncodeToString(suffix))
}

// readLogTail 只读取日志文件尾部 maxBytes 字节，避免无限增长的日志拖垮接口。
func readLogTail(path string, maxBytes int64) (string, error) {
	if maxBytes <= 0 {
		maxBytes = maxJobLogBytes
	}
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	if info.Size() > maxBytes {
		if _, err := file.Seek(-maxBytes, io.SeekEnd); err != nil {
			return "", err
		}
	}
	payload, err := io.ReadAll(file)
	if err != nil {
		return "", err
	}
	return string(payload), nil
}

// PurgeWorkspaceDir 清空工作区根目录下的历史残留。预览与部署进程不可能
// 跨主进程重启存活，因此启动时直接清空整个目录是安全的。
func PurgeWorkspaceDir(root string) error {
	entries, err := os.ReadDir(root)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := os.RemoveAll(filepath.Join(root, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}
