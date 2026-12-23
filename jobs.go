package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	amqp "github.com/rabbitmq/amqp091-go"
)

type job struct {
	Batch string `json:"batch_id"`
	Row   int    `json:"row_no"`
}
type batch struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Created   int64  `json:"created"`
	Total     int    `json:"total"`
	Pending   int    `json:"pending"`
	Success   int    `json:"created_count"`
	Duplicate int    `json:"duplicate"`
	Invalid   int    `json:"invalid"`
	Failed    int    `json:"failed"`
}

const batchSQL = `SELECT b.id,b.label,b.created_ms,COUNT(*),
 SUM(CASE WHEN t.result='PENDING' THEN 1 ELSE 0 END),
 SUM(CASE WHEN t.result='CREATED' THEN 1 ELSE 0 END),
 SUM(CASE WHEN t.result='DUPLICATE' THEN 1 ELSE 0 END),
 SUM(CASE WHEN t.result='INVALID' THEN 1 ELSE 0 END),
 SUM(CASE WHEN t.result='FAILED' THEN 1 ELSE 0 END)
 FROM batches b JOIN tasks t ON b.id=t.batch_id `
const groupSQL = " GROUP BY b.id,b.label,b.created_ms ORDER BY b.created_ms DESC"

func readBatch(row scanner) (b batch, err error) {
	err = row.Scan(&b.ID, &b.Label, &b.Created, &b.Total, &b.Pending, &b.Success, &b.Duplicate, &b.Invalid, &b.Failed)
	return
}

func parseCSV(data []byte) ([]OrderInput, error) {
	if !utf8.Valid(data) {
		return nil, fault("Gunakan format CSV UTF-8.")
	}
	r := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(data, []byte{239, 187, 191})))
	head, e := r.Read()
	if e != nil {
		return nil, fault("Header CSV tidak dapat dibaca.")
	}
	keys := map[string]int{}
	for i, k := range head {
		k = strings.TrimSpace(strings.ToLower(k))
		if _, exist := keys[k]; exist {
			return nil, fault("Ada judul kolom yang sama.")
		}
		keys[k] = i
	}
	for _, k := range []string{"merchant_id", "external_order_id", "destination_city", "weight_grams"} {
		if _, ok := keys[k]; !ok {
			return nil, fault("Kolom wajib tidak ditemukan. Gunakan contoh CSV.")
		}
	}
	var list []OrderInput
	for {
		row, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fault(fmt.Sprintf("Format CSV salah di baris %d.", len(list)+2))
		}
		if len(list) >= 5000 {
			return nil, fault("Maksimal 5.000 baris per impor.")
		}
		field := func(k, def string) string {
			if i, ok := keys[k]; ok {
				return strings.TrimSpace(row[i])
			}
			return def
		}
		weight, _ := strconv.Atoi(field("weight_grams", ""))
		qty, _ := strconv.Atoi(field("quantity", "1"))
		in := OrderInput{field("merchant_id", ""), field("external_order_id", ""), field("recipient", "Penerima "+field("external_order_id", "")), field("destination_city", ""), field("address", ""), field("sku", "BOX-01"), qty, weight, field("service", "Reguler")}
		if len(in.Name)+len(in.Ref)+len(in.Address)+len(in.City)+len(in.SKU)+len(in.Merchant)+len(in.Service) > 3000 {
			return nil, fault("Baris terlalu panjang.")
		}
		list = append(list, in)
	}
	if len(list) == 0 {
		return nil, fault("CSV masih kosong.")
	}
	return list, nil
}

func (a *App) enqueue(label string, items []OrderInput) (string, error) {
	if utf8.RuneCountInString(label) > 145 {
		label = "pesanan.csv"
	}
	tx, e := a.db.Begin()
	if e != nil {
		return "", e
	}
	defer tx.Rollback()
	b := id()
	if _, e = tx.Exec("INSERT INTO batches (id,label,created_ms) VALUES (?,?,?)", b, label, now()); e != nil {
		return "", e
	}
	stmt, e := tx.Prepare("INSERT INTO tasks (batch_id,row_no,payload,result,detail,awb) VALUES (?,?,?,'PENDING','','')")
	if e != nil {
		return "", e
	}
	defer stmt.Close()
	for i, in := range items {
		data, _ := json.Marshal(in)
		if _, e = stmt.Exec(b, i+1, string(data)); e != nil {
			return "", e
		}
	}
	if e = tx.Commit(); e != nil {
		return "", e
	}
	select {
	case a.wake <- struct{}{}:
	default:
	}
	return b, nil
}

func (a *App) process(j job) error {
	tx, e := a.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	q := "SELECT payload,result FROM tasks WHERE batch_id=? AND row_no=?"
	if a.mysql {
		q += " FOR UPDATE"
	}
	var payload, result string
	e = tx.QueryRow(q, j.Batch, j.Row).Scan(&payload, &result)
	if e != nil {
		return e
	}
	// The broker can deliver a committed job again when an acknowledgement is lost.
	if result != "PENDING" {
		a.replayed.Add(1)
		return nil
	}
	var in OrderInput
	if e = json.Unmarshal([]byte(payload), &in); e != nil {
		return e
	}
	if _, e = tx.Exec("SAVEPOINT before_order"); e != nil {
		return e
	}
	o, err := create(tx, in)
	detail := ""
	result = "CREATED"
	if err != nil {
		var f fault
		if !errors.As(err, &f) {
			return err
		}
		if _, e = tx.Exec("ROLLBACK TO SAVEPOINT before_order"); e != nil {
			return e
		}
		detail = err.Error()
		result = "INVALID"
		o.AWB = ""
		if errors.Is(err, duplicate) {
			result = "DUPLICATE"
			if e = tx.QueryRow("SELECT awb FROM orders WHERE merchant_id=? AND external_order_id=?", norm(in.Merchant), norm(in.Ref)).Scan(&o.AWB); e != nil && !errors.Is(e, sql.ErrNoRows) {
				return e
			}
		}
	}
	_, e = tx.Exec("UPDATE tasks SET result=?,detail=?,awb=? WHERE batch_id=? AND row_no=?", result, detail, o.AWB, j.Batch, j.Row)
	if e != nil {
		return e
	}
	if e = tx.Commit(); e == nil {
		a.processed.Add(1)
	}
	return e
}

// Retries are durable. A failed database connection never turns an outstanding
// delivery into a success: the channel closes and the broker will requeue it.
func (a *App) attempt(j job) (dead bool, err error) {
	err = a.process(j)
	if err == nil {
		return false, nil
	}
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil
	}
	log.Printf("job %s/%d deferred: %v", j.Batch, j.Row, err)
	tx, e := a.db.Begin()
	if e != nil {
		return false, e
	}
	defer tx.Rollback()
	query := "SELECT tries,result FROM tasks WHERE batch_id=? AND row_no=?"
	if a.mysql {
		query += " FOR UPDATE"
	}
	var tries int
	var result string
	if e = tx.QueryRow(query, j.Batch, j.Row).Scan(&tries, &result); e != nil {
		return false, e
	}
	if result != "PENDING" {
		return result == "FAILED", nil
	}
	tries++
	msg := "Gangguan pemrosesan, akan dicoba lagi."
	if tries >= 3 {
		result = "FAILED"
		msg = "Gagal setelah tiga percobaan."
	}
	_, e = tx.Exec("UPDATE tasks SET tries=?,result=?,detail=?,next_ms=? WHERE batch_id=? AND row_no=?", tries, result, msg, now()+int64(tries*2000), j.Batch, j.Row)
	if e != nil {
		return false, e
	}
	return result == "FAILED", tx.Commit()
}

func (a *App) run(ctx context.Context) {
	if a.amqpURL == "" {
		a.ready.Store(true)
		defer a.ready.Store(false)
		for ctx.Err() == nil {
			e := a.dispatch(ctx, nil)
			if e != nil && ctx.Err() == nil {
				log.Println("local worker:", e)
				sleep(ctx, time.Second)
			}
		}
		return
	}
	for ctx.Err() == nil {
		if e := a.broker(ctx); e != nil && ctx.Err() == nil {
			log.Printf("Broker belum tersedia (%T). Mencoba ulang.", e)
		}
		a.ready.Store(false)
		sleep(ctx, 2*time.Second)
	}
}
func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// Pending rows are also the transactional outbox. Publish with confirms. A lease
// lets another dispatcher recover abandoned rows after a crash or a broker reset.
func (a *App) dispatch(ctx context.Context, pub *amqp.Channel) error {
	for ctx.Err() == nil {
		due := now()
		rows, e := a.db.QueryContext(ctx, "SELECT batch_id,row_no FROM tasks WHERE result='PENDING' AND next_ms<=? ORDER BY next_ms,batch_id,row_no LIMIT 96", due)
		if e != nil {
			return e
		}
		var todo []job
		for rows.Next() {
			var j job
			if e = rows.Scan(&j.Batch, &j.Row); e != nil {
				rows.Close()
				return e
			}
			todo = append(todo, j)
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return e
		}
		if len(todo) == 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-a.wake:
			case <-time.After(800 * time.Millisecond):
			}
			continue
		}
		for _, j := range todo {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if pub == nil {
				if _, e = a.attempt(j); e != nil {
					return e
				}
				continue
			}
			body, _ := json.Marshal(j)
			if e = publish(ctx, pub, a.queue, body); e != nil {
				return e
			}
			_, e = a.db.ExecContext(ctx, `UPDATE tasks SET next_ms=? WHERE batch_id=? AND row_no=? AND result='PENDING' AND next_ms<=?`, now()+120000, j.Batch, j.Row, due)
			if e != nil {
				return e
			}
		}
	}
	return ctx.Err()
}

func publish(ctx context.Context, ch *amqp.Channel, q string, body []byte) error {
	c, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	p, e := ch.PublishWithDeferredConfirmWithContext(c, "", q, false, false, amqp.Publishing{ContentType: "application/json", DeliveryMode: amqp.Persistent, Body: body})
	if e != nil {
		return e
	}
	if p == nil {
		return errors.New("missing confirm")
	}
	ok, e := p.WaitContext(c)
	if e != nil {
		return e
	}
	if !ok {
		return errors.New("publish nack")
	}
	return nil
}
func (a *App) broker(parent context.Context) error {
	conn, e := amqp.Dial(a.amqpURL)
	if e != nil {
		return e
	}
	defer conn.Close()
	pub, e := conn.Channel()
	if e != nil {
		return e
	}
	defer pub.Close()
	if _, e = pub.QueueDeclare(a.queue+".dead", true, false, false, false, nil); e != nil {
		return e
	}
	args := amqp.Table{"x-dead-letter-exchange": "", "x-dead-letter-routing-key": a.queue + ".dead"}
	if _, e = pub.QueueDeclare(a.queue, true, false, false, false, args); e != nil {
		return e
	}
	if e = pub.Confirm(false); e != nil {
		return e
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	done := make(chan error, 4)
	for i := 0; i < 2; i++ {
		ch, er := conn.Channel()
		if er != nil {
			return er
		}
		if er = ch.Qos(4, 0, false); er != nil {
			return er
		}
		msgs, er := ch.Consume(a.queue, "", false, false, false, false, nil)
		if er != nil {
			return er
		}
		go func() { done <- a.consume(ctx, msgs) }()
	}
	a.ready.Store(true)
	go func() { done <- a.dispatch(ctx, pub) }()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case err := <-done:
		return err
	}
}
func (a *App) consume(ctx context.Context, msgs <-chan amqp.Delivery) error {
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case d, ok := <-msgs:
			if !ok {
				return errors.New("consumer channel closed")
			}
			var j job
			if json.Unmarshal(d.Body, &j) != nil || j.Batch == "" || j.Row < 1 {
				if e := d.Reject(false); e != nil {
					return e
				}
				continue
			}
			dead, e := a.attempt(j)
			if e != nil {
				return e
			}
			switch {
			case dead:
				e = d.Reject(false)
			case a.requeueOnce.CompareAndSwap(true, false):
				// Integration-test fault injection. Close the connection before ACK.
				return errors.New("simulated worker exit after commit")
			default:
				e = d.Ack(false)
			}
			if e != nil {
				return e
			}
		}
	}
}
