package main

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

//go:embed all:web/dist samples/*.csv openapi.json
var assets embed.FS

type session struct {
	role    string
	expires time.Time
}
type App struct {
	db                                          *sql.DB
	mysql                                       bool
	redis                                       *redis.Client
	amqpURL, queue, namespace                   string
	wake                                        chan struct{}
	ready, requeueOnce                          atomic.Bool
	replayed, processed, hits, misses, bypasses atomic.Int64
	sessionMu                                   sync.Mutex
	sessions                                    map[string]session
	passwords                                   map[string]string
	demo                                        bool
	started                                     int64
}

func newApp(db *sql.DB, isMysql bool) *App {
	return &App{db: db, mysql: isMysql, wake: make(chan struct{}, 1), sessions: map[string]session{}, passwords: map[string]string{}, queue: "shipflow.orders.v1", namespace: "shipflow:v1:", demo: true, started: now()}
}
func env(k, d string) string {
	if s := os.Getenv(k); s != "" {
		return s
	}
	return d
}
func main() {
	gin.SetMode(gin.ReleaseMode)
	addr := env("SF_LISTEN", "127.0.0.1:8740")
	dsn := os.Getenv("SF_MYSQL_DSN")
	driver := "mysql"
	if dsn == "" {
		driver = "sqlite"
		path := env("SF_DB", "var/shipflow.db")
		if err := os.MkdirAll(filepath.Dir(path), 0750); err != nil {
			log.Fatal(err)
		}
		dsn = "file:" + filepath.ToSlash(path) + "?_pragma=busy_timeout(6000)&_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)"
	}
	db, err := sql.Open(driver, dsn)
	if err != nil {
		log.Fatal("Periksa konfigurasi basis data.")
	}
	defer db.Close()
	if driver == "sqlite" {
		db.SetMaxOpenConns(1)
	} else {
		db.SetMaxOpenConns(18)
		db.SetMaxIdleConns(8)
		db.SetConnMaxLifetime(3 * time.Minute)
	}
	a := newApp(db, driver == "mysql")
	a.amqpURL = os.Getenv("SF_AMQP_URL")
	a.queue = env("SF_QUEUE", a.queue)
	a.namespace = env("SF_CACHE_PREFIX", a.namespace)
	if address := os.Getenv("SF_REDIS_ADDR"); address != "" {
		a.redis = redis.NewClient(&redis.Options{Addr: address, Password: os.Getenv("SF_REDIS_PASSWORD"), DialTimeout: 350 * time.Millisecond, ReadTimeout: 300 * time.Millisecond, WriteTimeout: 300 * time.Millisecond, MaxRetries: -1, ContextTimeoutEnabled: true})
		defer a.redis.Close()
	}
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		log.Fatal(err)
	}
	for _, role := range []string{"admin", "seller", "warehouse", "courier"} {
		password := os.Getenv("SF_PASSWORD_" + strings.ToUpper(role))
		if password != "" {
			a.passwords[role] = password
			a.demo = false
		}
	}
	if a.demo && host != "127.0.0.1" && host != "localhost" && host != "::1" {
		log.Fatal("Mode demo hanya tersedia di localhost. Tetapkan SF_PASSWORD_ADMIN untuk akses jaringan.")
	}
	if !a.demo && a.passwords["admin"] == "" {
		log.Fatal("Tetapkan SF_PASSWORD_ADMIN.")
	}
	var last error
	for i := 0; i < 30; i++ {
		last = db.Ping()
		if last == nil {
			break
		}
		time.Sleep(time.Second)
	}
	if last != nil {
		log.Fatal("Database tidak merespons. Periksa SF_MYSQL_DSN.")
	}
	if err = setup(db, env("SF_SEED", "1") == "1"); err != nil {
		log.Fatal(err)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go a.run(ctx)
	srv := &http.Server{Addr: addr, Handler: a.router(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 60 * time.Second}
	go func() {
		<-ctx.Done()
		c, end := context.WithTimeout(context.Background(), 5*time.Second)
		defer end()
		_ = srv.Shutdown(c)
	}()
	log.Printf("ShipFlow http://%s  |  %s  |  Ctrl+C untuk berhenti", addr, driver)
	if err = srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func fail(c *gin.Context, e error) {
	code := http.StatusBadRequest
	var client fault
	switch {
	case errors.Is(e, sql.ErrNoRows):
		code = 404
		e = fault("Data tidak ditemukan.")
	case errors.Is(e, denied):
		code = 403
	case errors.Is(e, duplicate) || errors.Is(e, unavailable) || errors.Is(e, stale):
		code = 409
	case !errors.As(e, &client):
		log.Printf("API %s: %v", c.FullPath(), e)
		code = 500
		e = fault("Ada kendala saat memproses data. Coba lagi.")
	}
	c.AbortWithStatusJSON(code, gin.H{"error": e.Error()})
}
func input(c *gin.Context, v any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16384)
	if e := c.ShouldBindJSON(v); e != nil {
		fail(c, badInput)
		return false
	}
	return true
}
func (a *App) getRole(c *gin.Context) string {
	key, _ := c.Cookie("sf_session")
	a.sessionMu.Lock()
	defer a.sessionMu.Unlock()
	s, ok := a.sessions[key]
	if !ok || time.Now().After(s.expires) {
		delete(a.sessions, key)
		return ""
	}
	return s.role
}
func (a *App) session(c *gin.Context) {
	key, _ := c.Cookie("sf_session")
	if c.Request.Method == "POST" {
		var v struct {
			Role     string `json:"role"`
			Password string `json:"password"`
		}
		if !input(c, &v) {
			return
		}
		_, valid := map[string]bool{"admin": true, "seller": true, "warehouse": true, "courier": true}[v.Role]
		password := a.passwords[v.Role]
		if !valid || !a.demo && (password == "" || subtle.ConstantTimeCompare([]byte(v.Password), []byte(password)) != 1) {
			c.AbortWithStatusJSON(401, gin.H{"error": "Peran atau kata sandi tidak sesuai."})
			return
		}
		a.sessionMu.Lock()
		for k, s := range a.sessions {
			if time.Now().After(s.expires) {
				delete(a.sessions, k)
			}
		}
		delete(a.sessions, key)
		key = id() + id()
		a.sessions[key] = session{v.Role, time.Now().Add(12 * time.Hour)}
		a.sessionMu.Unlock()
		c.SetSameSite(http.SameSiteLaxMode)
		c.SetCookie("sf_session", key, 43200, "/", "", c.Request.TLS != nil, true)
		c.JSON(200, gin.H{"role": v.Role, "demo": a.demo})
		return
	}
	if c.Request.Method == "DELETE" {
		a.sessionMu.Lock()
		delete(a.sessions, key)
		a.sessionMu.Unlock()
		c.SetCookie("sf_session", "", -1, "/", "", false, true)
		c.Status(204)
		return
	}
	c.JSON(200, gin.H{"role": a.getRole(c), "demo": a.demo})
}
func allowed(c *gin.Context, action string) bool {
	if !roleOK(c.GetString("role"), action) {
		fail(c, denied)
		return false
	}
	return true
}

func (a *App) router() *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery())
	_ = r.SetTrustedProxies(nil)
	r.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		if strings.HasPrefix(c.Request.URL.Path, "/api/") {
			c.Header("Cache-Control", "no-store")
		}
		h, _, err := net.SplitHostPort(c.Request.Host)
		if err != nil {
			h = c.Request.Host
		}
		if a.demo && h != "localhost" && h != "127.0.0.1" && h != "::1" {
			fail(c, denied)
			return
		}
		if origin := c.GetHeader("Origin"); origin != "" && c.Request.Method != "GET" {
			u, err := url.Parse(origin)
			if err != nil || u.Host != c.Request.Host {
				fail(c, denied)
				return
			}
		}
		c.Next()
	})
	r.GET("/health", func(c *gin.Context) {
		if a.db.PingContext(c) != nil {
			c.JSON(503, gin.H{"ok": false})
			return
		}
		c.JSON(200, gin.H{"ok": true, "worker": a.ready.Load()})
	})
	api := r.Group("/api")
	api.GET("/session", a.session)
	api.POST("/session", a.session)
	api.DELETE("/session", a.session)
	api.GET("/track/:awb", a.track)
	api.GET("/openapi.json", func(c *gin.Context) { b, _ := assets.ReadFile("openapi.json"); c.Data(200, "application/json", b) })
	api.GET("/sample.csv", func(c *gin.Context) {
		b, _ := assets.ReadFile("samples/orders.csv")
		c.Header("Content-Disposition", "attachment; filename=orders.csv")
		c.Data(200, "text/csv; charset=utf-8", b)
	})
	api.Use(func(c *gin.Context) {
		role := a.getRole(c)
		if role == "" {
			c.AbortWithStatusJSON(401, gin.H{"error": "Masuk kembali untuk melanjutkan."})
			return
		}
		c.Set("role", role)
		c.Next()
	})
	api.GET("/summary", a.summary)
	api.GET("/orders", a.orders)
	api.GET("/orders/:awb", a.order)
	api.POST("/orders", a.newOrder)
	api.POST("/orders/:awb/events", a.event)
	api.GET("/warehouse", a.warehouse)
	api.POST("/warehouse", a.restock)
	api.GET("/imports", a.batches)
	api.POST("/imports", a.upload)
	api.GET("/imports/:id", a.results)
	api.GET("/system", a.system)
	web, err := fs.Sub(assets, "web/dist")
	if err != nil {
		panic(err)
	}
	server := http.FileServer(http.FS(web))
	r.NoRoute(func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/api/") || c.Request.Method != "GET" && c.Request.Method != "HEAD" {
			c.JSON(404, gin.H{"error": "URL tidak ditemukan."})
			return
		}
		if c.Request.URL.Path == "/docs" {
			c.Redirect(302, "/docs/")
			return
		}
		c.Status(200)
		server.ServeHTTP(c.Writer, c.Request)
	})
	return r
}
func (a *App) newOrder(c *gin.Context) {
	if !allowed(c, "create") {
		return
	}
	var data OrderInput
	if !input(c, &data) {
		return
	}
	tx, e := a.db.Begin()
	if e != nil {
		fail(c, e)
		return
	}
	defer tx.Rollback()
	o, e := create(tx, data)
	if e == nil {
		e = tx.Commit()
	}
	if e != nil {
		fail(c, e)
		return
	}
	c.JSON(201, o)
}
func (a *App) event(c *gin.Context) {
	var v struct {
		Status  string `json:"status"`
		Note    string `json:"note"`
		Version int    `json:"version"`
	}
	if !input(c, &v) || !allowed(c, v.Status) {
		return
	}
	o, e := a.advance(norm(c.Param("awb")), v.Status, v.Note, v.Version)
	if e != nil {
		fail(c, e)
		return
	}
	c.JSON(200, o)
}
func (a *App) upload(c *gin.Context) {
	if !allowed(c, "create") {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
	f, h, e := c.Request.FormFile("file")
	if e != nil {
		fail(c, fault("Pilih berkas CSV hingga 2 MB."))
		return
	}
	defer f.Close()
	data, e := io.ReadAll(f)
	if e != nil {
		fail(c, fault("Berkas tidak bisa dibaca."))
		return
	}
	rows, e := parseCSV(data)
	if e != nil {
		fail(c, e)
		return
	}
	b, e := a.enqueue(h.Filename, rows)
	if e != nil {
		fail(c, e)
		return
	}
	c.JSON(202, gin.H{"batch_id": b, "total": len(rows)})
}
func keyFor(awb string, rev int) string { return fmt.Sprintf("track:%s:%d", awb, rev) }
