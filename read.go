package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
)

func page(c *gin.Context) (int, int) {
	p, _ := strconv.Atoi(c.Query("page"))
	size, _ := strconv.Atoi(c.Query("size"))
	if size < 1 || size > 100 {
		size = 12
	}
	p = max(1, min(1000000, p))
	return (p - 1) * size, size
}
func rangeStart(days int) time.Time {
	t := time.Now().In(wib)
	return time.Date(t.Year(), t.Month(), t.Day()+1-days, 0, 0, 0, 0, wib)
}
func (a *App) orders(c *gin.Context) {
	expr := " FROM orders WHERE 1=1"
	args := []any{}
	if q := strings.TrimSpace(c.Query("q")); q != "" {
		if len(q) > 200 {
			fail(c, badInput)
			return
		}
		q = "%" + strings.ToLower(strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(q)) + "%"
		expr += ` AND (LOWER(awb) LIKE ? ESCAPE '!' OR LOWER(recipient) LIKE ? ESCAPE '!' OR LOWER(external_order_id) LIKE ? ESCAPE '!' OR LOWER(city) LIKE ? ESCAPE '!')`
		args = append(args, q, q, q, q)
	}
	if s := c.Query("status"); s != "" {
		if s == "waiting" {
			expr += " AND state IN ('received','packed')"
		} else {
			expr += " AND state=?"
			args = append(args, s)
		}
	}
	if days, _ := strconv.Atoi(c.Query("days")); days > 0 && days <= 90 {
		expr += " AND created_ms>=?"
		args = append(args, rangeStart(days).UnixMilli())
	}
	if service := c.Query("service"); service != "" {
		expr += " AND service=?"
		args = append(args, service)
	}
	var total int
	if e := a.db.QueryRow("SELECT count(*)"+expr, args...).Scan(&total); e != nil {
		fail(c, e)
		return
	}
	off, size := page(c)
	rows, e := a.db.Query("SELECT "+columns+expr+" ORDER BY updated_ms DESC,awb DESC LIMIT ? OFFSET ?", append(args, size, off)...)
	if e != nil {
		fail(c, e)
		return
	}
	defer rows.Close()
	items := []Order{}
	for rows.Next() {
		o, e := readOrder(rows)
		if e != nil {
			fail(c, e)
			return
		}
		items = append(items, o)
	}
	if e = rows.Err(); e != nil {
		fail(c, e)
		return
	}
	c.JSON(200, gin.H{"orders": items, "total": total})
}
func (a *App) order(c *gin.Context) {
	o, e := readOrder(a.db.QueryRow("SELECT "+columns+" FROM orders WHERE awb=?", norm(c.Param("awb"))))
	if e != nil {
		fail(c, e)
		return
	}
	t, cache, e := a.timeline(c.Request.Context(), o.AWB, o.Version)
	if e != nil {
		fail(c, e)
		return
	}
	c.Header("X-Cache", cache)
	c.JSON(200, gin.H{"order": o, "history": t})
}
func (a *App) track(c *gin.Context) {
	awb := norm(c.Param("awb"))
	var t Tracking
	e := a.db.QueryRow("SELECT awb,city,service,state,revision FROM orders WHERE awb=?", awb).Scan(&t.AWB, &t.City, &t.Service, &t.State, &t.Version)
	if e != nil {
		fail(c, e)
		return
	}
	history, cache, e := a.timeline(c.Request.Context(), awb, t.Version)
	if e != nil {
		fail(c, e)
		return
	}
	// Operator notes may contain private details. Public tracking never returns them.
	for _, ev := range history {
		t.History = append(t.History, Event{ev.State, notes[ev.State], ev.At})
	}
	c.Header("X-Cache", cache)
	c.JSON(http.StatusOK, t)
}
func (a *App) expire(awb string, version int) {
	if a.redis == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 400*time.Millisecond)
	defer cancel()
	a.redis.Del(ctx, a.namespace+keyFor(awb, version))
}

// A cheap index lookup provides the current revision. Versioned keys keep older
// responses unreachable even if Redis was offline during invalidation.
func (a *App) timeline(ctx context.Context, awb string, version int) ([]Event, string, error) {
	key := a.namespace + keyFor(awb, version)
	cache := "BYPASS"
	if a.redis != nil {
		data, e := a.redis.Get(ctx, key).Bytes()
		if e == nil {
			var h []Event
			if json.Unmarshal(data, &h) == nil && len(h) == version {
				a.hits.Add(1)
				return h, "HIT", nil
			}
		}
		if e == nil || errors.Is(e, redis.Nil) {
			cache = "MISS"
			a.misses.Add(1)
		}
	}
	if cache == "BYPASS" {
		a.bypasses.Add(1)
	}
	rows, e := a.db.QueryContext(ctx, "SELECT state,note,at_ms FROM events WHERE awb=? AND seq<=? ORDER BY seq", awb, version)
	if e != nil {
		return nil, cache, e
	}
	defer rows.Close()
	items := []Event{}
	for rows.Next() {
		var ev Event
		if e = rows.Scan(&ev.State, &ev.Note, &ev.At); e != nil {
			return nil, cache, e
		}
		items = append(items, ev)
	}
	if e = rows.Err(); e != nil {
		return nil, cache, e
	}
	if cache == "MISS" {
		data, _ := json.Marshal(items)
		a.redis.Set(ctx, key, data, 60*time.Second)
	}
	return items, cache, nil
}

type daily struct {
	Date   string         `json:"date"`
	New    int            `json:"new"`
	Done   int            `json:"done"`
	States map[string]int `json:"states"`
}

func (a *App) summary(c *gin.Context) {
	days, _ := strconv.Atoi(c.Query("days"))
	if days != 14 && days != 30 {
		days = 7
	}
	start := rangeStart(days)
	list := make([]daily, days)
	for i := range list {
		list[i].Date = start.AddDate(0, 0, i).Format("2006-01-02")
	}
	byStatus := map[string]int{}
	total, prior := 0, 0
	rows, e := a.db.Query(`SELECT state,created_ms,updated_ms FROM orders WHERE created_ms>=? OR (state='delivered' AND updated_ms>=?)`, start.AddDate(0, 0, -days).UnixMilli(), start.UnixMilli())
	if e != nil {
		fail(c, e)
		return
	}
	for rows.Next() {
		var state string
		var created, updated int64
		if e = rows.Scan(&state, &created, &updated); e != nil {
			rows.Close()
			fail(c, e)
			return
		}
		if created >= start.UnixMilli() {
			i := min(days-1, int((created-start.UnixMilli())/86400000))
			list[i].New++
			if list[i].States == nil {
				list[i].States = map[string]int{}
			}
			list[i].States[state]++
			byStatus[state]++
			total++
		} else if created >= start.AddDate(0, 0, -days).UnixMilli() {
			prior++
		}
		if state == "delivered" && updated >= start.UnixMilli() {
			i := min(days-1, int((updated-start.UnixMilli())/86400000))
			list[i].Done++
		}
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		fail(c, e)
		return
	}
	var low, stock, waiting, problems int
	e = a.db.QueryRow(`SELECT (SELECT COUNT(*) FROM items WHERE stock<=low_limit), (SELECT COALESCE(SUM(stock),0) FROM items),(SELECT COUNT(*) FROM orders WHERE state IN ('received','packed')),(SELECT COUNT(*) FROM orders WHERE state='failed')`).Scan(&low, &stock, &waiting, &problems)
	if e != nil {
		fail(c, e)
		return
	}
	c.JSON(200, gin.H{"total": total, "previous": prior, "statuses": byStatus, "series": list, "low": low, "stock": stock, "waiting": waiting, "problems": problems})
}
func (a *App) warehouse(c *gin.Context) {
	rows, e := a.db.Query("SELECT sku,title,bin_code,stock,low_limit FROM items ORDER BY sku")
	if e != nil {
		fail(c, e)
		return
	}
	items := []gin.H{}
	for rows.Next() {
		var sku, name, bin string
		var n, lim int
		if e = rows.Scan(&sku, &name, &bin, &n, &lim); e != nil {
			rows.Close()
			fail(c, e)
			return
		}
		items = append(items, gin.H{"sku": sku, "name": name, "bin": bin, "stock": n, "limit": lim})
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		fail(c, e)
		return
	}
	query := "SELECT sku,amount,reason,at_ms FROM movements"
	var params []any
	if sku := c.Query("sku"); sku != "" {
		query += " WHERE sku=?"
		params = append(params, sku)
	}
	rows, e = a.db.Query(query+" ORDER BY at_ms DESC LIMIT 25", params...)
	if e != nil {
		fail(c, e)
		return
	}
	defer rows.Close()
	moves := []gin.H{}
	for rows.Next() {
		var sku, reason string
		var n int
		var t int64
		if e = rows.Scan(&sku, &n, &reason, &t); e != nil {
			fail(c, e)
			return
		}
		moves = append(moves, gin.H{"sku": sku, "amount": n, "reason": reason, "at": t})
	}
	if e = rows.Err(); e != nil {
		fail(c, e)
		return
	}
	c.JSON(200, gin.H{"items": items, "movements": moves})
}
func (a *App) restock(c *gin.Context) {
	if !allowed(c, "stock") {
		return
	}
	var v struct {
		SKU, Reason, Key string
		Amount           int
	}
	if !input(c, &v) {
		return
	}
	if v.Amount < 1 || v.Amount > 100000 || len(v.Reason) > 175 || !validCode.MatchString(norm(v.Key)) || !validCode.MatchString(norm(v.SKU)) {
		fail(c, badInput)
		return
	}
	if v.Reason == "" {
		v.Reason = "Barang masuk"
	}
	tx, e := a.db.Begin()
	if e != nil {
		fail(c, e)
		return
	}
	defer tx.Rollback()
	if e = move(tx, "add-"+norm(v.Key), norm(v.SKU), v.Amount, v.Reason, now()); isDuplicate(e) {
		fail(c, stale)
		return
	}
	if e == nil {
		e = tx.Commit()
	}
	if e != nil {
		fail(c, e)
		return
	}
	c.Status(204)
}
func (a *App) batches(c *gin.Context) {
	rows, e := a.db.Query(batchSQL + groupSQL + " LIMIT 40")
	if e != nil {
		fail(c, e)
		return
	}
	defer rows.Close()
	items := []batch{}
	for rows.Next() {
		b, e := readBatch(rows)
		if e != nil {
			fail(c, e)
			return
		}
		items = append(items, b)
	}
	if e = rows.Err(); e != nil {
		fail(c, e)
		return
	}
	c.JSON(200, items)
}
func (a *App) results(c *gin.Context) {
	k := c.Param("id")
	b, e := readBatch(a.db.QueryRow(batchSQL+" WHERE b.id=? "+groupSQL, k))
	if e != nil {
		fail(c, e)
		return
	}
	off, size := page(c)
	where := " FROM tasks WHERE batch_id=?"
	args := []any{k}
	if result := c.Query("result"); result != "" {
		where += " AND result=?"
		args = append(args, result)
	}
	var count int
	if e = a.db.QueryRow("SELECT COUNT(*)"+where, args...).Scan(&count); e != nil {
		fail(c, e)
		return
	}
	rows, e := a.db.Query("SELECT row_no,payload,result,detail,awb,tries"+where+" ORDER BY row_no LIMIT ? OFFSET ?", append(args, size, off)...)
	if e != nil {
		fail(c, e)
		return
	}
	defer rows.Close()
	items := []gin.H{}
	for rows.Next() {
		var no, tries int
		var payload, res, detail, awb string
		var o OrderInput
		if e = rows.Scan(&no, &payload, &res, &detail, &awb, &tries); e != nil {
			fail(c, e)
			return
		}
		if e = json.Unmarshal([]byte(payload), &o); e != nil {
			fail(c, e)
			return
		}
		items = append(items, gin.H{"row": no, "ref": o.Ref, "result": res, "detail": detail, "awb": awb, "tries": tries})
	}
	if e = rows.Err(); e != nil {
		fail(c, e)
		return
	}
	c.JSON(200, gin.H{"batch": b, "rows": items, "count": count})
}
func (a *App) system(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), time.Second)
	defer cancel()
	start := time.Now()
	dbOK := a.db.PingContext(ctx) == nil
	latency := time.Since(start).Milliseconds()
	cache := "off"
	if a.redis != nil {
		cache = "online"
		if a.redis.Ping(ctx).Err() != nil {
			cache = "offline"
		}
	}
	var pending, failed int
	if e := a.db.QueryRow(`SELECT (SELECT count(*) FROM tasks WHERE result='PENDING'),(SELECT count(*) FROM tasks WHERE result='FAILED')`).Scan(&pending, &failed); e != nil {
		fail(c, e)
		return
	}
	database := "SQLite"
	if a.mysql {
		database = "MySQL"
	}
	queue := "Lokal"
	if a.amqpURL != "" {
		queue = "RabbitMQ"
	}
	c.JSON(200, gin.H{"database": database, "db_ok": dbOK, "latency": fmt.Sprintf("%d ms", latency), "queue": queue, "worker": a.ready.Load(), "redis": cache, "pending": pending, "failed": failed, "hits": a.hits.Load(), "misses": a.misses.Load(), "bypasses": a.bypasses.Load(), "processed": a.processed.Load(), "replayed": a.replayed.Load(), "started": a.started})
}
