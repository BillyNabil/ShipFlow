package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-sql-driver/mysql"
	"modernc.org/sqlite"
)

var wib = time.FixedZone("WIB", 7*3600)

func now() int64 { return time.Now().UnixMilli() }
func id() string {
	b := make([]byte, 12)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func norm(s string) string { return strings.ToUpper(strings.TrimSpace(s)) }

var validCode = regexp.MustCompile("^[A-Z0-9][A-Z0-9_.-]{0,47}$")

type fault string

func (e fault) Error() string { return string(e) }

const (
	badInput    fault = "Isi penerima, tujuan, kode pesanan, SKU, jumlah, dan berat dengan benar."
	duplicate   fault = "Kode pesanan sudah digunakan oleh toko ini."
	unavailable fault = "SKU tidak tersedia atau stok tidak mencukupi."
	stale       fault = "Status sudah berubah. Muat ulang detail kiriman."
	denied      fault = "Peran ini tidak dapat menjalankan tindakan tersebut."
)

func isDuplicate(e error) bool {
	var m *mysql.MySQLError
	var s *sqlite.Error
	return errors.As(e, &m) && m.Number == 1062 || errors.As(e, &s) && (s.Code() == 2067 || s.Code() == 1555)
}

type OrderInput struct {
	Merchant string `json:"merchant_id"`
	Ref      string `json:"external_order_id"`
	Name     string `json:"recipient"`
	City     string `json:"destination_city"`
	Address  string `json:"address"`
	SKU      string `json:"sku"`
	Qty      int    `json:"quantity"`
	Weight   int    `json:"weight_grams"`
	Service  string `json:"service"`
}
type Order struct {
	OrderInput
	AWB     string `json:"awb"`
	State   string `json:"status"`
	Created int64  `json:"created"`
	Updated int64  `json:"updated"`
	Version int    `json:"version"`
}
type Event struct {
	State string `json:"status"`
	Note  string `json:"note"`
	At    int64  `json:"at"`
}
type Tracking struct {
	AWB     string  `json:"awb"`
	City    string  `json:"destination_city"`
	Service string  `json:"service"`
	State   string  `json:"status"`
	History []Event `json:"history"`
	Version int     `json:"version"`
}

func (o *OrderInput) validate() error {
	o.Merchant = norm(o.Merchant)
	o.Ref = norm(o.Ref)
	o.SKU = norm(o.SKU)
	o.City = strings.TrimSpace(o.City)
	o.Name = strings.TrimSpace(o.Name)
	o.Address = strings.TrimSpace(o.Address)
	if !validCode.MatchString(o.Merchant) || !validCode.MatchString(o.Ref) || !validCode.MatchString(o.SKU) {
		return fault("Format kode toko, pesanan, atau SKU tidak sesuai.")
	}
	if o.Weight <= 0 || o.Weight > 100000 {
		return fault("Berat harus 1 hingga 100.000 gram.")
	}
	if o.City == "" || utf8.RuneCountInString(o.City) > 80 {
		return fault("Periksa kota tujuan.")
	}
	if o.Name == "" || utf8.RuneCountInString(o.Name) > 100 || utf8.RuneCountInString(o.Address) > 220 || o.Qty < 1 || o.Qty > 5000 || (o.Service != "Reguler" && o.Service != "Ekspres" && o.Service != "Hemat") {
		return badInput
	}
	return nil
}

var ddl = []string{
	`CREATE TABLE IF NOT EXISTS items (sku VARCHAR(48) PRIMARY KEY, title VARCHAR(100) NOT NULL, bin_code VARCHAR(30) NOT NULL, stock INT NOT NULL CHECK(stock>=0), low_limit INT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS orders (awb VARCHAR(32) PRIMARY KEY, merchant_id VARCHAR(48) NOT NULL, external_order_id VARCHAR(48) NOT NULL,recipient VARCHAR(100) NOT NULL,city VARCHAR(80) NOT NULL,address VARCHAR(220) NOT NULL,sku VARCHAR(48) NOT NULL,qty INT NOT NULL,weight_grams INT NOT NULL,service VARCHAR(16) NOT NULL,state VARCHAR(20) NOT NULL,created_ms BIGINT NOT NULL,updated_ms BIGINT NOT NULL,revision INT NOT NULL, UNIQUE(merchant_id,external_order_id),FOREIGN KEY(sku) REFERENCES items(sku))`,
	`CREATE TABLE IF NOT EXISTS events (awb VARCHAR(32) NOT NULL, seq INT NOT NULL, state VARCHAR(20) NOT NULL,note VARCHAR(250) NOT NULL,at_ms BIGINT NOT NULL,PRIMARY KEY(awb,seq), FOREIGN KEY(awb) REFERENCES orders(awb))`,
	`CREATE TABLE IF NOT EXISTS movements (operation_id VARCHAR(90) PRIMARY KEY,sku VARCHAR(48) NOT NULL, amount INT NOT NULL,reason VARCHAR(180) NOT NULL, at_ms BIGINT NOT NULL,FOREIGN KEY(sku) REFERENCES items(sku))`,
	`CREATE TABLE IF NOT EXISTS batches (id VARCHAR(30) PRIMARY KEY, label VARCHAR(150) NOT NULL, created_ms BIGINT NOT NULL)`,
	`CREATE TABLE IF NOT EXISTS tasks (batch_id VARCHAR(30) NOT NULL,row_no INT NOT NULL,payload TEXT NOT NULL,result VARCHAR(16) NOT NULL,detail VARCHAR(240) NOT NULL,awb VARCHAR(32) NOT NULL, tries INT NOT NULL DEFAULT 0, next_ms BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(batch_id,row_no),FOREIGN KEY(batch_id) REFERENCES batches(id))`,
	`CREATE TABLE IF NOT EXISTS system_flags (flag_name VARCHAR(60) PRIMARY KEY)`,
	`CREATE INDEX idx_order_created ON orders(created_ms,awb)`,
	`CREATE INDEX idx_order_status ON orders(state,updated_ms,awb)`,
	`CREATE INDEX idx_order_recent ON orders(updated_ms,awb)`,
	`CREATE INDEX idx_moves ON movements(sku,at_ms)`,
	`CREATE INDEX idx_outbox ON tasks(result,next_ms,batch_id,row_no)`,
}

func setup(db *sql.DB, demo bool) error {
	for _, q := range ddl {
		if _, err := db.Exec(q); err != nil {
			var m *mysql.MySQLError
			if strings.HasPrefix(q, "CREATE INDEX") && (strings.Contains(err.Error(), "already exists") || errors.As(err, &m) && m.Number == 1061) {
				continue
			}
			return err
		}
	}
	return seed(db, demo)
}

const columns = "awb,merchant_id,external_order_id,recipient,city,address,sku,qty,weight_grams,service,state,created_ms,updated_ms,revision"

type scanner interface{ Scan(...any) error }

func readOrder(row scanner) (o Order, err error) {
	err = row.Scan(&o.AWB, &o.Merchant, &o.Ref, &o.Name, &o.City, &o.Address, &o.SKU, &o.Qty, &o.Weight, &o.Service, &o.State, &o.Created, &o.Updated, &o.Version)
	return
}
func putOrder(tx *sql.Tx, o Order) error {
	_, err := tx.Exec("INSERT INTO orders ("+columns+") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", o.AWB, o.Merchant, o.Ref, o.Name, o.City, o.Address, o.SKU, o.Qty, o.Weight, o.Service, o.State, o.Created, o.Updated, o.Version)
	return err
}
func move(tx *sql.Tx, op, sku string, delta int, reason string, at int64) error {
	x, e := tx.Exec("UPDATE items SET stock=stock+? WHERE sku=? AND stock+?>=0", delta, sku, delta)
	if e != nil {
		return e
	}
	if n, _ := x.RowsAffected(); n != 1 {
		return unavailable
	}
	_, e = tx.Exec("INSERT INTO movements (operation_id,sku,amount,reason,at_ms) VALUES (?,?,?,?,?)", op, sku, delta, reason, at)
	return e
}
func record(tx *sql.Tx, o Order, note string) error {
	_, err := tx.Exec("INSERT INTO events (awb,seq,state,note,at_ms) VALUES (?,?,?,?,?)", o.AWB, o.Version, o.State, note, o.Updated)
	return err
}

// All changes, including the stock movement, must commit with the task outcome.
func create(tx *sql.Tx, in OrderInput) (Order, error) {
	if err := in.validate(); err != nil {
		return Order{}, err
	}
	t := now()
	o := Order{in, "SF" + strings.ToUpper(id()[:12]), "received", t, t, 1}
	err := putOrder(tx, o)
	if isDuplicate(err) {
		return Order{}, duplicate
	}
	var m *mysql.MySQLError
	var sq *sqlite.Error
	if errors.As(err, &m) && m.Number == 1452 || errors.As(err, &sq) && sq.Code() == 787 {
		return Order{}, unavailable
	}
	if err != nil {
		return Order{}, err
	}
	if err = move(tx, "out-"+o.AWB, o.SKU, -o.Qty, "Pesanan "+o.AWB, t); err != nil {
		return Order{}, err
	}
	return o, record(tx, o, notes[o.State])
}

var notes = map[string]string{
	"received":  "Pesanan diterima di Gudang Depok.",
	"packed":    "Paket selesai dikemas dan siap dijemput.",
	"transit":   "Paket diserahkan kepada kurir.",
	"delivered": "Paket diterima di alamat tujuan.",
	"failed":    "Pengantaran tertunda.",
	"returned":  "Paket sudah kembali ke gudang. Stok dipulihkan.",
	"cancelled": "Pesanan dibatalkan. Stok dipulihkan.",
}
var transitions = map[string][]string{
	"received": {"packed", "cancelled"}, "packed": {"transit", "cancelled"}, "transit": {"delivered", "failed"}, "failed": {"transit", "returned"},
}

func roleOK(role, action string) bool {
	switch role {
	case "admin":
		return true
	case "seller":
		return action == "create" || action == "cancelled"
	case "warehouse":
		return action == "stock" || action == "packed" || action == "returned"
	case "courier":
		return action == "transit" || action == "failed" || action == "delivered"
	}
	return false
}

func (a *App) advance(awb, state, note string, version int) (Order, error) {
	tx, err := a.db.Begin()
	if err != nil {
		return Order{}, err
	}
	defer tx.Rollback()
	o, err := readOrder(tx.QueryRow("SELECT "+columns+" FROM orders WHERE awb=?", awb))
	if err != nil {
		return o, err
	}
	if version != o.Version {
		return o, stale
	}
	ok := false
	for _, x := range transitions[o.State] {
		if x == state {
			ok = true
		}
	}
	if !ok {
		return o, fault("Urutan status tidak valid.")
	}
	note = strings.TrimSpace(note)
	if note == "" {
		note = notes[state]
	}
	if utf8.RuneCountInString(note) > 240 {
		return o, fault("Catatan terlalu panjang.")
	}
	o.Updated = now()
	o.State = state
	o.Version++
	r, err := tx.Exec("UPDATE orders SET state=?,updated_ms=?,revision=? WHERE awb=? AND revision=?", state, o.Updated, o.Version, awb, version)
	if err != nil {
		return o, err
	}
	if n, _ := r.RowsAffected(); n != 1 {
		return o, stale
	}
	if state == "returned" || state == "cancelled" {
		if err = move(tx, "in-"+awb, o.SKU, o.Qty, "Stok kembali "+awb, o.Updated); err != nil {
			return o, err
		}
	}
	if err = record(tx, o, note); err != nil {
		return o, err
	}
	if err = tx.Commit(); err == nil {
		a.expire(awb, version)
	}
	return o, err
}

func seed(db *sql.DB, demo bool) error {
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if _, e = tx.Exec("INSERT INTO system_flags VALUES ('seed-v1')"); e != nil {
		if isDuplicate(e) {
			return nil
		}
		return e
	}
	for i, item := range []struct {
		sku, title string
		n          int
	}{
		{"BOX-01", "Paket standar", 6000}, {"TMB-05", "Tumbler 500 ml", 850}, {"TSH-01", "Kaos katun", 632}, {"PCH-02", "Pouch kanvas", 370}, {"MUG-04", "Mug keramik", 320}, {"CAP-02", "Topi denim", 233}, {"BAG-03", "Tas selempang", 271}, {"BOT-02", "Botol kaca", 342},
	} {
		if _, e = tx.Exec("INSERT INTO items VALUES(?,?,?,?,?)", item.sku, item.title, fmt.Sprintf("D%02d-%02d", 1+i/4, 1+i%4), item.n, 45); e != nil {
			return e
		}
	}
	if demo {
		if e = seedOrders(tx); e != nil {
			return e
		}
	}
	return tx.Commit()
}
