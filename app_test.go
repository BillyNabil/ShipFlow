package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-sql-driver/mysql"
	"github.com/redis/go-redis/v9"
)

func testApp(t *testing.T) *App {
	t.Helper()
	db, e := sql.Open("sqlite", "file:"+t.TempDir()+"/test.db?_pragma=foreign_keys(1)")
	if e != nil {
		t.Fatal(e)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	if e = setup(db, false); e != nil {
		t.Fatal(e)
	}
	return newApp(db, false)
}
func inputRow(n int) OrderInput {
	return OrderInput{"STORE01", fmt.Sprintf("SFTEST-%06d", n), "Nara", "Bekasi", "Jl. Mawar 42", "BOX-01", 1, 400, "Reguler"}
}
func place(a *App, in OrderInput) (Order, error) {
	tx, e := a.db.Begin()
	if e != nil {
		return Order{}, e
	}
	defer tx.Rollback()
	o, e := create(tx, in)
	if e != nil {
		return Order{}, e
	}
	return o, tx.Commit()
}
func stock(t *testing.T, a *App) int {
	t.Helper()
	var n int
	if e := a.db.QueryRow("SELECT stock FROM items WHERE sku='BOX-01'").Scan(&n); e != nil {
		t.Fatal(e)
	}
	return n
}
func TestInvalidAndDuplicate(t *testing.T) {
	a := testApp(t)
	if _, e := place(a, inputRow(1)); e != nil {
		t.Fatal(e)
	}
	if _, e := place(a, inputRow(1)); !errors.Is(e, duplicate) {
		t.Fatalf("duplicate: %v", e)
	}
	in := inputRow(2)
	in.Qty = 5000
	if _, e := place(a, in); e != nil {
		t.Fatal(e)
	}
	in.Ref = "OUT-OF-STOCK"
	if _, e := place(a, in); e != unavailable {
		t.Fatal("oversell", e)
	}
	if stock(t, a) != 999 {
		t.Fatal("stock changed")
	}
	in.Qty = 1
	if _, e := place(a, in); e != nil {
		t.Fatal("rollback", e)
	}
}
func TestInventoryAndTransitions(t *testing.T) {
	a := testApp(t)
	var wg sync.WaitGroup
	for i := 0; i < 14; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, e := place(a, inputRow(9)); e != nil && e != duplicate {
				t.Error(e)
			}
		}()
	}
	wg.Wait()
	if stock(t, a) != 5999 {
		t.Fatal("parallel submissions")
	}
	o, e := place(a, inputRow(8))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = a.advance(o.AWB, "delivered", "", 1); e == nil {
		t.Fatal("skipped packing")
	}
	for _, s := range []string{"packed", "transit", "failed", "transit", "failed", "returned"} {
		o, e = a.advance(o.AWB, s, "", o.Version)
		if e != nil {
			t.Fatal(e)
		}
	}
	if _, e = a.advance(o.AWB, "returned", "", o.Version-1); e != stale || stock(t, a) != 5999 {
		t.Fatal("return twice")
	}
}
func TestCSV(t *testing.T) {
	a := testApp(t)
	f, _ := assets.ReadFile("samples/orders.csv")
	rows, e := parseCSV(f)
	if e != nil || len(rows) != 100 {
		t.Fatal("fixture", e)
	}
	for round := 0; round < 2; round++ {
		b, e := a.enqueue("sample", rows)
		if e != nil {
			t.Fatal(e)
		}
		for i := 1; i <= 100; i++ {
			if e = a.process(job{b, i}); e != nil {
				t.Fatal(e)
			}
		}
		if e = a.process(job{b, 1}); e != nil {
			t.Fatal(e)
		}
		r, e := readBatch(a.db.QueryRow(batchSQL+" WHERE b.id=? "+groupSQL, b))
		if e != nil {
			t.Fatal(e)
		}
		if r.Success != 90-90*round || r.Invalid != 5 || r.Duplicate != 5+90*round || stock(t, a) != 5910 {
			t.Fatalf("unexpected: %+v", r)
		}
	}
	if _, e = parseCSV([]byte("x,y\n42,test")); e == nil {
		t.Fatal("header")
	}
}
func TestAccess(t *testing.T) {
	gin.SetMode(gin.TestMode)
	a := testApp(t)
	r := a.router()
	call := func(method, path, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "http://127.0.0.1"+path, strings.NewReader(body))
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}
	if call("GET", "/api/orders", "", nil).Code != 401 {
		t.Fatal("no auth")
	}
	login := call("POST", "/api/session", `{"role":"courier"}`, nil)
	cookie := login.Result().Cookies()[0]
	if call("POST", "/api/orders", "{}", cookie).Code != 403 {
		t.Fatal("courier can create")
	}
	if call("GET", "/api/orders", "", cookie).Code != 200 {
		t.Fatal("read")
	}
	a.demo = false
	a.passwords["admin"] = "local-test"
	if call("POST", "/api/session", `{"role":"admin"}`, nil).Code != 401 {
		t.Fatal("missing password")
	}
	if call("POST", "/api/session", `{"role":"admin","password":"local-test"}`, nil).Code != 200 {
		t.Fatal("valid password")
	}
}
func TestRealStack(t *testing.T) {
	dsn := os.Getenv("SF_TEST_DSN")
	if dsn == "" {
		t.Skip("Set SF_TEST_DSN, SF_TEST_REDIS, SF_TEST_AMQP to run against ephemeral services")
	}
	cfg, e := mysql.ParseDSN(dsn)
	if e != nil || !strings.HasSuffix(cfg.DBName, "_test") {
		t.Fatal("use a dedicated database ending in _test")
	}
	db, e := sql.Open("mysql", dsn)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	db.SetMaxOpenConns(12)
	if e = setup(db, false); e != nil {
		t.Fatal(e)
	}
	a := newApp(db, true)
	a.amqpURL = os.Getenv("SF_TEST_AMQP")
	if a.amqpURL == "" || os.Getenv("SF_TEST_REDIS") == "" {
		t.Fatal("live Redis and RabbitMQ required")
	}
	a.redis = redis.NewClient(&redis.Options{Addr: os.Getenv("SF_TEST_REDIS"), Password: os.Getenv("SF_TEST_REDIS_PASSWORD")})
	defer a.redis.Close()
	tag := id()[:8]
	a.namespace = "test:" + tag + ":"
	a.queue = "sf.test." + tag
	a.requeueOnce.Store(true)
	ctx, cancel := context.WithTimeout(context.Background(), 110*time.Second)
	done := make(chan struct{})
	go func() { a.run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	base := stock(t, a)
	if base < 1001 {
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if err = move(tx, "replenish-"+tag, "BOX-01", 5000, "Persediaan uji", now()); err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
		base = stock(t, a)
	}
	raw, e := assets.ReadFile("samples/orders-1000.csv")
	if e != nil {
		t.Fatal(e)
	}
	rows, e := parseCSV(raw)
	if e != nil || len(rows) != 1000 {
		t.Fatal("invalid load fixture", e)
	}
	for i := range rows {
		rows[i].Merchant = "TEST-" + tag
	}
	for pass := 0; pass < 2; pass++ {
		b, e := a.enqueue("1000.csv", rows)
		if e != nil {
			t.Fatal(e)
		}
		for {
			if ctx.Err() != nil {
				t.Fatal("worker timeout", a.ready.Load(), a.processed.Load())
			}
			r, e := readBatch(db.QueryRow(batchSQL+" WHERE b.id=? "+groupSQL, b))
			if e != nil {
				t.Fatal(e)
			}
			if r.Pending == 0 {
				t.Logf("round %d: new=%d duplicates=%d stock delta=%d redeliveries=%d", pass+1, r.Success, r.Duplicate, base-stock(t, a), a.replayed.Load())
				if r.Success != 1000-1000*pass || r.Duplicate != pass*1000 || stock(t, a) != base-1000 || a.replayed.Load() == 0 {
					t.Fatalf("invariant: %+v", r)
				}
				break
			}
			time.Sleep(150 * time.Millisecond)
		}
	}
	one := inputRow(8888)
	one.Merchant = tag
	o, e := place(a, one)
	if e != nil {
		t.Fatal(e)
	}
	for _, expected := range []string{"MISS", "HIT"} {
		_, got, e := a.timeline(ctx, o.AWB, 1)
		if e != nil || got != expected {
			t.Fatal(got, e)
		}
	}
	if _, e = a.advance(o.AWB, "cancelled", "", 1); e != nil {
		t.Fatal(e)
	}
	events, got, e := a.timeline(ctx, o.AWB, 2)
	if e != nil || got != "MISS" || len(events) != 2 || stock(t, a) != base-1000 {
		t.Fatal("cache invalidation", got, e)
	}
	t.Log("tracking MISS -> HIT -> cancel -> MISS, stock restored")
}
