package main

import (
	"database/sql"
	"fmt"
	"math/rand"
	"time"
)

// Reproducible, fictional orders for a first-run demonstration.
func seedOrders(tx *sql.Tx) error {
	names := []string{"Ratih Kusuma", "Dimas Pratama", "Intan Larasati", "Budi Santoso", "Citra Lestari", "Arif Rahman", "Dewi Ayu", "Rizky Maulana", "Rina Permata", "Wahyu Hidayat", "Farah Anindya", "Putri Widya", "Galih Putra", "Siska Dewi", "Adit Nugraha", "Nadia Sari", "Bayu Saputra", "Siti Aulia", "Andi Saputra", "Tania Dewi", "Fajar Hadi", "Ika Putri"}
	cities := []string{"Jakarta Selatan", "Bandung", "Tangerang", "Bogor", "Surabaya", "Bekasi", "Jakarta Barat", "Semarang", "Yogyakarta", "Depok", "Malang", "Denpasar"}
	skus := []string{"TMB-05", "TSH-01", "PCH-02", "MUG-04", "CAP-02", "BAG-03", "BOT-02", "BOX-01"}
	counts := []int{29, 32, 26, 33, 42, 31, 29, 43, 24, 31, 47, 39, 32, 37, 46, 51, 38, 36, 56, 44, 48, 38, 52, 43, 61, 55, 66, 49, 62, 68}
	r := rand.New(rand.NewSource(2143))
	t := time.Now().In(wib)
	base := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, wib)
	stock := map[string]int{}
	seq := 0
	for d, n := range counts {
		days := len(counts) - d - 1
		day := base.AddDate(0, 0, -days)
		span := int64(14 * time.Hour / time.Millisecond)
		start := day.Add(time.Hour * 7).UnixMilli()
		if days == 0 {
			span = t.UnixMilli() - base.UnixMilli()
			start = base.UnixMilli() + span/4
			span = span * 3 / 4
		}
		for j := 0; j < n; j++ {
			seq++
			sku := skus[r.Intn(len(skus))]
			path := []string{"received", "packed", "transit", "delivered"}
			k := r.Intn(100)
			switch {
			case days == 0 && j >= n-6:
				switch n - j {
				case 1:
					path = path[:3]
				case 2:
					path = path[:2]
				case 3:
					path = path[:4]
				case 4:
					path = []string{"received", "packed", "transit", "failed"}
				case 5:
					path = path[:1]
				}
			case days == 0 && k < 12:
				path = path[:1]
			case days == 0 && k < 25:
				path = path[:2]
			case days < 6 && k < []int{58, 36, 17, 23, 8, 14}[days]:
				path = path[:3]
			case days <= 6 && k >= 90 && k < 96:
				path = []string{"received", "packed", "transit", "failed"}
			case k >= 97:
				path = []string{"received", "packed", "transit", "failed", "returned"}
			}
			at := start + span*int64(j+1)/int64(n+1)
			delta := int64(5+r.Intn(26)) * 60000
			if days == 0 {
				delta = min(delta, span/15)
			}
			o := Order{OrderInput: OrderInput{Merchant: "STORE01", Ref: fmt.Sprintf("DEMO-%05d", seq), Name: names[(seq*7+seq/17)%len(names)], City: cities[seq%len(cities)], Address: fmt.Sprintf("Jl. Contoh Blok %d No. %d", seq%10+1, seq%87+1), SKU: sku, Qty: 1, Weight: 250 * (1 + r.Intn(8)), Service: []string{"Reguler", "Ekspres", "Hemat", "Reguler"}[seq%4]}, AWB: fmt.Sprintf("SF%06d%06d", day.Year()%100*10000+int(day.Month())*100+day.Day(), 900000+seq), State: path[len(path)-1], Created: at, Updated: at + int64(len(path)-1)*delta, Version: len(path)}
			if days == 0 {
				o.Created = at - int64(o.Version-1)*delta
				o.Updated = at
			}
			if e := putOrder(tx, o); e != nil {
				return e
			}
			if o.State != "returned" {
				stock[sku]++
			}
			for i, state := range path {
				ev := o
				ev.State = state
				ev.Version = i + 1
				ev.Updated = o.Created + int64(i)*delta
				if e := record(tx, ev, notes[state]); e != nil {
					return e
				}
			}
		}
	}
	for sku, n := range stock {
		if sku == "CAP-02" {
			if _, e := tx.Exec("UPDATE items SET low_limit=100 WHERE sku=?", sku); e != nil {
				return e
			}
		}
		if e := move(tx, "seed-"+sku, sku, -n, "Alokasi pesanan demo", t.UnixMilli()); e != nil {
			return e
		}
	}
	return nil
}
