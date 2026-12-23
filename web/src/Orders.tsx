import React, { useState, useContext } from 'react'
import { Search, Upload, Printer, Copy, ArrowRight, Truck, ChevronRight, ScanLine } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import {
  api,
  useData,
  Signals,
  states,
  actions,
  steps,
  errText,
  allowed,
  key,
  number,
  type Options,
  type Order,
  type Detail,
  type Listing,
  type Storage,
  type Track,
} from './model'
import { Modal, OrderTable, Pager, Loading, Select, History, Badge } from './controls'

export function Orders({ initial, add }: { initial: Options; add: React.ReactNode }) {
  const { go, role } = useContext(Signals)
  const [filters, set] = useState(initial),
    [p, setP] = useState(1)
  const update = (q: Options) => {
    set({ ...filters, ...q })
    setP(1)
  }
  const params = new URLSearchParams({
    page: String(p),
    q: filters.q || '',
    status: filters.status || '',
    service: filters.service || '',
    days: String(filters.days || 0),
  })
  const list = useData<Listing>('/orders?' + params, 6000)
  return (
    <>
      <div className="pageTitle">
        <div>
          <h1>Pesanan</h1>
          <p>Kelola pesanan dari gudang hingga ke penerima.</p>
        </div>
        <div className="row actions">
          {allowed(role, 'create') && (
            <button className="btn" onClick={() => go('impor')}>
              <Upload />
              Impor CSV
            </button>
          )}
          {add}
        </div>
      </div>
      <section className="panel tablepanel">
        <div className="filters">
          <label className="search">
            <Search />
            <input
              aria-label="Cari pesanan"
              placeholder="Cari resi, nama, kota, atau kode"
              value={filters.q || ''}
              onChange={(e) => update({ q: e.target.value })}
            />
          </label>
          <Select
            aria-label="Status"
            value={filters.status || ''}
            onChange={(e) => update({ status: e.target.value })}
          >
            <option value="">Semua status</option>
            <option value="waiting">Menunggu pengiriman</option>
            {Object.entries(states).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Layanan"
            value={filters.service || ''}
            onChange={(e) => update({ service: e.target.value })}
          >
            <option value="">Semua layanan</option>
            <option>Reguler</option>
            <option>Ekspres</option>
            <option>Hemat</option>
          </Select>
          <Select
            aria-label="Tanggal masuk"
            value={filters.days || 0}
            onChange={(e) => update({ days: +e.target.value })}
          >
            <option value={0}>Semua waktu</option>
            {[7, 14, 30].map((n) => (
              <option value={n} key={n}>
                {n} hari terakhir
              </option>
            ))}
          </Select>
          {Object.values(filters).some(Boolean) && (
            <button
              className="link"
              onClick={() => {
                set({})
                setP(1)
              }}
            >
              Reset
            </button>
          )}
        </div>
        {list.data ? (
          <>
            <OrderTable rows={list.data.orders} />
            <Pager page={p} setPage={setP} total={list.data.total} />
          </>
        ) : (
          <Loading error={list.error} />
        )}
      </section>
    </>
  )
}
export function CreateOrder({ close }: { close: () => void }) {
  const ui = useContext(Signals)
  const st = useData<Storage>('/warehouse')
  const [ref] = useState(() => 'ORD-' + key().slice(0, 8))
  const [sku, setSku] = useState('BOX-01')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError('')
    try {
      const o = await api<Order>('/orders', {
        ...data,
        quantity: +data.quantity,
        weight_grams: +data.weight_grams,
      })
      close()
      ui.refresh()
      ui.open(o.awb)
      ui.notify('Pesanan dibuat. Stok sudah dialokasikan.')
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Buat pesanan" close={close}>
      <form onSubmit={submit}>
        <div className="formGrid">
          <label>
            ID toko
            <input name="merchant_id" required maxLength={48} defaultValue="STORE01" />
          </label>
          <label>
            Kode pesanan
            <input name="external_order_id" required maxLength={48} defaultValue={ref} />
          </label>
          <label>
            Nama penerima
            <input name="recipient" required maxLength={100} placeholder="Nama lengkap" />
          </label>
          <label>
            Kota tujuan
            <input name="destination_city" required maxLength={80} placeholder="Contoh, Bandung" />
          </label>
          <label className="wide">
            Alamat lengkap
            <textarea
              name="address"
              required
              maxLength={220}
              rows={2}
              placeholder="Nama jalan, nomor, dan kode pos"
            />
          </label>
          <label>
            Produk
            <Select name="sku" value={sku} onChange={(e) => setSku(e.target.value)}>
              {st.data?.items.map((i) => (
                <option key={i.sku} value={i.sku}>
                  {i.name} · {i.sku}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Jumlah barang
            <input
              name="quantity"
              type="number"
              defaultValue={1}
              required
              min={1}
              max={Math.min(st.data?.items.find((i) => i.sku === sku)?.stock ?? 0, 5000)}
            />
            <small>Tersedia {number(st.data?.items.find((i) => i.sku === sku)?.stock ?? 0)} unit</small>
          </label>
          <label>
            Berat total (gram)
            <input name="weight_grams" type="number" defaultValue={500} required min={1} max={100000} />
          </label>
          <label>
            Layanan
            <Select name="service">
              <option>Reguler</option>
              <option>Ekspres</option>
              <option>Hemat</option>
            </Select>
          </label>
        </div>
        {(error || st.error) && <p className="error">{error || st.error}</p>}
        <div className="modalfoot">
          <button type="button" className="btn" onClick={close}>
            Batal
          </button>
          <button type="submit" disabled={busy || !st.data} className="btn primary">
            {busy ? 'Menyimpan…' : 'Buat pesanan'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
function Label({ o }: { o: Order }) {
  return (
    <article className="labelPrint">
      <div className="row spread">
        <strong>ShipFlow</strong>
        <b>{o.service}</b>
      </div>
      <hr />
      <div className="row spread">
        <div>
          <small>Pengirim</small>
          <h3>{o.merchant_id} • Depok</h3>
          <small>Tujuan</small>
          <h2>{o.destination_city}</h2>
        </div>
        <QRCodeSVG value={location.origin + '/#/lacak/' + o.awb} size={95} level="M" marginSize={1} />
      </div>
      <hr />
      <strong>{o.recipient}</strong>
      <p>{o.address || 'Alamat belum dicantumkan'}</p>
      <hr />
      <div>
        {o.sku} × {o.quantity} • {number(o.weight_grams)} gram
      </div>
      <h2 className="mono">{o.awb}</h2>
      <small>{o.external_order_id} • Label simulasi</small>
    </article>
  )
}
export function OrderDetail({ awb, close }: { awb: string; close: () => void }) {
  const ui = useContext(Signals)
  const { data, error } = useData<Detail>('/orders/' + encodeURIComponent(awb), 6000)
  const [action, setAction] = useState(''),
    [note, setNote] = useState(''),
    [msg, setMsg] = useState('')
  const [label, setLabel] = useState(false),
    [busy, setBusy] = useState(false)
  const o = data?.order
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!o || !action || busy) return
    setBusy(true)
    setMsg('')
    try {
      await api('/orders/' + awb + '/events', { status: action, note, version: o.version })
      ui.refresh()
      ui.notify('Status diperbarui menjadi ' + states[action].toLowerCase() + '.')
      setAction('')
      setNote('')
    } catch (e) {
      setMsg(errText(e))
      ui.refresh()
    } finally {
      setBusy(false)
    }
  }
  const next = o ? (steps[o.status] || []).filter((k) => allowed(ui.role, k)) : []
  return (
    <Modal title={label ? 'Label pengiriman' : 'Detail pengiriman'} close={close} side>
      {!o || !data ? (
        <Loading error={error} />
      ) : label ? (
        <>
          <div className="sheet">
            <Label o={o} />
          </div>
          <div className="modalfoot">
            <button className="btn" onClick={() => setLabel(false)}>
              Kembali
            </button>
            <button className="btn primary" onClick={() => window.print()}>
              <Printer />
              Cetak / PDF
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="sheet">
            <div className="row spread">
              <div className="row">
                <h2 className="mono">{o.awb}</h2>
                <button
                  className="icon"
                  aria-label="Salin nomor resi"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(o.awb)
                      ui.notify('Nomor resi disalin.')
                    } catch {
                      ui.notify('Pilih nomor resi untuk menyalin.')
                    }
                  }}
                >
                  <Copy />
                </button>
              </div>
              <Badge value={o.status} />
            </div>
            <div className="row toolrow">
              <button className="btn" onClick={() => setLabel(true)}>
                <Printer />
                Lihat label
              </button>
              <button
                className="btn"
                onClick={() => {
                  close()
                  ui.go('lacak/' + o.awb)
                }}
              >
                <ScanLine />
                Lacak resi
              </button>
            </div>
            <div className="slip">
              <small>Dari Gudang Depok ke {o.destination_city}</small>
              <h3>{o.recipient}</h3>
              <p>{o.address || 'Alamat tidak dicantumkan saat impor.'}</p>
            </div>
            <dl className="pairs">
              <div>
                <dt>ID toko</dt>
                <dd>{o.merchant_id}</dd>
              </div>
              <div>
                <dt>Kode pesanan</dt>
                <dd>{o.external_order_id}</dd>
              </div>
              <div>
                <dt>Isi paket</dt>
                <dd>
                  {o.sku} × {o.quantity}
                </dd>
              </div>
              <div>
                <dt>Layanan</dt>
                <dd>
                  {o.service} · {number(o.weight_grams)} g
                </dd>
              </div>
            </dl>
            {next.length > 0 && (
              <div className="statusBox">
                {!action || !next.includes(action) ? (
                  <div className="row">
                    {next.map((s, i) => (
                      <button
                        key={s}
                        className={'btn ' + (i === 0 ? 'primary' : '')}
                        onClick={() => {
                          setAction(s)
                          setMsg('')
                        }}
                      >
                        {s === 'transit' && o.status === 'failed' ? 'Kirim ulang' : actions[s]}
                        {i === 0 && <ArrowRight />}
                      </button>
                    ))}
                  </div>
                ) : (
                  <form onSubmit={submit}>
                    <label>
                      {actions[action]}
                      <textarea
                        maxLength={240}
                        rows={2}
                        placeholder={
                          action === 'failed' ? 'Alasan gagal antar' : 'Catatan petugas (opsional)'
                        }
                        required={action === 'failed'}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </label>
                    {['returned', 'cancelled'].includes(action) && (
                      <p>
                        {o.quantity} unit {o.sku} akan dikembalikan ke stok.
                      </p>
                    )}
                    <div className="row">
                      <button className="btn" type="button" onClick={() => setAction('')}>
                        Kembali
                      </button>
                      <button className="btn primary" type="submit" disabled={busy}>
                        Konfirmasi status
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
            {msg && <p className="error">{msg}</p>}
            <h3>Riwayat pengiriman</h3>
            <History items={data.history} />
          </div>
        </>
      )}
    </Modal>
  )
}
export function Tracking({ code }: { code: string }) {
  const { go, open, role } = useContext(Signals)
  const [q, set] = useState(code)
  const { data, error } = useData<Track>(code ? '/track/' + encodeURIComponent(code) : '', 4500)
  return (
    <div className="tracking">
      <div className="pageTitle">
        <div>
          <h1>Lacak resi</h1>
          <p>Pantau perjalanan paket berdasarkan nomor resi.</p>
        </div>
      </div>
      <form
        className="panel filters"
        onSubmit={(e) => {
          e.preventDefault()
          if (q.trim()) go('lacak/' + encodeURIComponent(q.trim().toUpperCase()))
        }}
      >
        <label className="search">
          <ScanLine />
          <input
            aria-label="Nomor resi"
            value={q}
            required
            maxLength={48}
            placeholder="Masukkan nomor resi"
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <button className="btn primary">
          Lacak <ArrowRight />
        </button>
      </form>
      {!code && role && <LatestChoices />}
      {code &&
        (data ? (
          <section className="panel sheet">
            <div className="row spread">
              <h2 className="mono">{data.awb}</h2>
              <Badge value={data.status} />
            </div>
            <div className="route">
              <div>
                <small>Asal</small>
                <h3>Depok</h3>
              </div>
              <div className="routeLine">
                <Truck size={24} />
              </div>
              <div>
                <small>Tujuan</small>
                <h3>{data.destination_city}</h3>
              </div>
            </div>
            <div className="row spread">
              <h3>Riwayat pengiriman</h3>
              {role && (
                <button className="link" onClick={() => open(data.awb)}>
                  Detail <ChevronRight size={15} />
                </button>
              )}
            </div>
            <History items={data.history} />
          </section>
        ) : (
          <Loading error={error} />
        ))}
    </div>
  )
}
function LatestChoices() {
  const ui = useContext(Signals)
  const d = useData<Listing>('/orders?size=4&status=transit')
  if (!d.data?.orders.length) return null
  return (
    <section className="panel sheet">
      <h3>Dalam perjalanan</h3>
      {d.data.orders.map((o) => (
        <button key={o.awb} className="pick" onClick={() => ui.go('lacak/' + o.awb)}>
          <Truck size={18} />
          <b>{o.awb}</b>
          <span>{o.destination_city}</span>
          <ChevronRight size={16} />
        </button>
      ))}
    </section>
  )
}
