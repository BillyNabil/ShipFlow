import React, { useContext, useState, useRef } from 'react'
import {
  FileSpreadsheet,
  ArrowRight,
  ChevronRight,
  ArrowLeft,
  Upload,
  Download,
  Layers3,
  Plus,
  Database,
  Server,
  Boxes,
} from 'lucide-react'
import {
  Signals,
  useData,
  api,
  allowed,
  errText,
  key,
  date,
  number,
  type Status,
  type Item,
  type Storage,
  type Batch,
  type Results,
} from './model'
import { DocsLink, Loading, Empty, Modal, Select, Pager } from './controls'

export function WarehousePage({ low }: { low: boolean }) {
  const ui = useContext(Signals)
  const [item, select] = useState<Item | null>(null)
  const [sku, choose] = useState('')
  const { data, error } = useData<Storage>('/warehouse?sku=' + encodeURIComponent(sku), 7500)
  const [err, setErr] = useState(''),
    [busy, setBusy] = useState(false)
  const op = useRef('')
  async function receive(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !item) return
    const f = new FormData(e.currentTarget)
    setBusy(true)
    try {
      await api('/warehouse', {
        sku: item.sku,
        reason: f.get('reason'),
        key: op.current,
        amount: Number(f.get('amount')),
      })
      ui.notify('Stok ' + item.sku + ' bertambah ' + f.get('amount') + ' unit.')
      ui.refresh()
      choose(item.sku)
      select(null)
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const list = data?.items.filter((i) => !low || i.stock <= i.limit)
  return (
    <>
      <div className="pageTitle">
        <div>
          <h1>Gudang Depok</h1>
          <p>
            DPK-01 ·{' '}
            {data
              ? number(data.items.reduce((n, i) => n + i.stock, 0)) +
                ' unit tersedia dalam ' +
                data.items.length +
                ' SKU'
              : 'Persediaan barang'}
          </p>
        </div>
        <button className="btn primary" onClick={() => ui.orders({ status: 'waiting' })}>
          <Boxes />
          Antrean pengiriman
          <ArrowRight />
        </button>
      </div>
      {!data || !list ? (
        <Loading error={error} />
      ) : (
        <>
          <section className="panel tablepanel">
            <div className="panelTitle">
              <h2>Persediaan</h2>
              <Select
                value={low ? 'low' : 'all'}
                aria-label="Filter persediaan"
                onChange={(e) => ui.go(e.target.value === 'low' ? 'gudang/menipis' : 'gudang')}
              >
                <option value="all">Semua stok</option>
                <option value="low">Stok menipis</option>
              </Select>
            </div>
            {!list.length ? (
              <Empty text="Semua stok di atas batas minimum." />
            ) : (
              <div className="tablebox">
                <table>
                  <thead>
                    <tr>
                      <th>Nama barang</th>
                      <th>SKU</th>
                      <th>Rak</th>
                      <th>Tersedia</th>
                      <th>Batas minimum</th>
                      <th>Kondisi</th>
                      {allowed(ui.role, 'stock') && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((i) => (
                      <tr key={i.sku}>
                        <td>
                          <strong>{i.name}</strong>
                        </td>
                        <td>
                          <button className="link" onClick={() => choose(i.sku)}>
                            {i.sku}
                          </button>
                        </td>
                        <td>{i.bin}</td>
                        <td>
                          <b>{number(i.stock)}</b> unit
                        </td>
                        <td>{i.limit} unit</td>
                        <td>
                          {i.stock > i.limit ? (
                            <span className="badge delivered">
                              <i />
                              Tersedia
                            </span>
                          ) : (
                            <span className="badge failed">
                              <i />
                              Menipis
                            </span>
                          )}
                        </td>
                        {allowed(ui.role, 'stock') && (
                          <td>
                            <button
                              className="link"
                              aria-label={'Tambah stok ' + i.sku}
                              onClick={() => {
                                op.current = key()
                                select(i)
                                setErr('')
                              }}
                            >
                              <Plus size={15} />
                              Tambah stok
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="panel tablepanel">
            <div className="panelTitle">
              <h2>Mutasi stok</h2>
              <Select aria-label="SKU mutasi" value={sku} onChange={(e) => choose(e.target.value)}>
                <option value="">Semua SKU</option>
                {data.items.map((i) => (
                  <option key={i.sku}>{i.sku}</option>
                ))}
              </Select>
            </div>
            {data.movements.length ? (
              <div className="tablebox">
                <table>
                  <thead>
                    <tr>
                      <th>Waktu (WIB)</th>
                      <th>SKU</th>
                      <th>Keterangan</th>
                      <th>Perubahan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.movements.map((m, i) => (
                      <tr key={i}>
                        <td>{date(m.at, true)}</td>
                        <td>{m.sku}</td>
                        <td>{m.reason}</td>
                        <td className={m.amount > 0 ? 'ok' : ''}>
                          {m.amount > 0 ? '+' : ''}
                          {number(m.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty />
            )}
          </section>
        </>
      )}
      {item && (
        <Modal title="Barang masuk" close={() => select(null)}>
          <form onSubmit={receive}>
            <div className="formGrid">
              <div className="wide">
                <b>{item.name}</b>
                <p>
                  {item.sku} · Rak {item.bin}
                </p>
              </div>
              <label className="wide">
                Jumlah masuk
                <input type="number" name="amount" required min={1} max={100000} defaultValue={10} />
              </label>
              <label className="wide">
                Keterangan
                <input name="reason" maxLength={120} placeholder="Contoh, penerimaan dari pemasok" />
              </label>
            </div>
            {err && <p className="error">{err}</p>}
            <div className="modalfoot">
              <button className="btn" type="button" onClick={() => select(null)}>
                Batal
              </button>
              <button className="btn primary" disabled={busy}>
                Simpan stok
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
const resultNames: Record<string, string> = {
  CREATED: 'Berhasil',
  PENDING: 'Antre',
  DUPLICATE: 'Duplikat',
  INVALID: 'Tidak valid',
  FAILED: 'Gagal',
}
export function Imports({ batch }: { batch: string }) {
  const ui = useContext(Signals)
  const { data, error } = useData<Batch[]>(batch ? '' : '/imports', 3500)
  const file = useRef<HTMLInputElement>(null)
  const [chosen, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('')
  const [drag, dragSet] = useState(false)
  function pick(f?: File) {
    setMessage('')
    setFile(f ?? null)
  }
  async function send() {
    if (!chosen || busy) return
    if (chosen.size > 2 * 1024 * 1024 || !chosen.name.toLowerCase().endsWith('.csv')) {
      setMessage('Pilih file CSV hingga 2 MB.')
      return
    }
    setBusy(true)
    try {
      const form = new FormData()
      form.set('file', chosen)
      const r = await api<{ batch_id: string }>('/imports', form)
      ui.refresh()
      ui.go('impor/' + r.batch_id)
    } catch (e) {
      setMessage(errText(e))
    } finally {
      setBusy(false)
    }
  }
  if (batch) return <BatchView id={batch} />
  return (
    <>
      <div className="pageTitle">
        <div>
          <h1>Impor CSV</h1>
          <p>Buat hingga 5.000 pesanan sekaligus dari satu file.</p>
        </div>
        <a href="/api/sample.csv" className="btn" download>
          <Download />
          Contoh CSV
        </a>
      </div>
      {allowed(ui.role, 'create') && (
        <section className="panel upload">
          <button
            type="button"
            className={'drop ' + (drag ? 'over' : '')}
            onClick={() => file.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              dragSet(true)
            }}
            onDragLeave={() => dragSet(false)}
            onDrop={(e) => {
              e.preventDefault()
              dragSet(false)
              pick(e.dataTransfer.files[0])
            }}
          >
            <span className="uploadIcon">{chosen ? <FileSpreadsheet /> : <Upload />}</span>
            <strong>{chosen ? chosen.name : 'Tarik file CSV ke sini atau pilih file'}</strong>
            <span>{chosen ? 'Klik untuk memilih file lain' : 'CSV UTF-8 · Maksimal 2 MB'}</span>
          </button>
          <input
            hidden
            type="file"
            accept=".csv,text/csv"
            ref={file}
            onChange={(e) => pick(e.target.files?.[0])}
          />
          <div>
            <h2>Format file</h2>
            <p>
              Gunakan empat kolom wajib pada contoh CSV. Tanpa kolom tambahan, setiap baris memakai 1
              unit BOX-01 dengan layanan Reguler.
            </p>
            <details>
              <summary>Kolom tambahan</summary>
              <p>
                recipient, address, sku, quantity, service. Isi nama penerima dan alamat agar label siap
                dicetak.
              </p>
            </details>
            {message && <p className="error">{message}</p>}
            <button disabled={!chosen || busy} className="btn primary" onClick={send}>
              {busy ? 'Mengirim…' : 'Mulai impor'}
              <ArrowRight />
            </button>
          </div>
        </section>
      )}
      <section className="panel tablepanel">
        <div className="panelTitle">
          <h2>Riwayat impor</h2>
        </div>
        {!data ? (
          <Loading error={error} />
        ) : !data.length ? (
          <Empty text="Belum ada file yang diimpor." />
        ) : (
          <div className="tablebox">
            <table className="clickable">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Waktu (WIB)</th>
                  <th>Baris</th>
                  <th>Berhasil</th>
                  <th>Duplikat</th>
                  <th>Bermasalah</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((b) => (
                  <tr key={b.id} onClick={() => ui.go('impor/' + b.id)}>
                    <td>
                      <button className="awb">{b.label}</button>
                    </td>
                    <td>{date(b.created, true)}</td>
                    <td>{b.total}</td>
                    <td>{b.created_count}</td>
                    <td>{b.duplicate}</td>
                    <td>{b.invalid + b.failed}</td>
                    <td>
                      <span className={'badge ' + (b.pending ? 'packed' : 'delivered')}>
                        <i />
                        {b.pending ? 'Diproses' : 'Selesai'}
                      </span>
                    </td>
                    <td>
                      <ChevronRight size={17} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
function BatchView({ id }: { id: string }) {
  const { go, open } = useContext(Signals)
  const [p, setP] = useState(1),
    [filter, set] = useState('')
  const { data, error } = useData<Results>(
    '/imports/' + encodeURIComponent(id) + '?result=' + filter + '&page=' + p,
    1800,
  )
  const b = data?.batch
  return (
    <>
      <button className="link" onClick={() => go('impor')}>
        <ArrowLeft size={15} />
        Semua impor
      </button>
      {!data || !b ? (
        <Loading error={error} />
      ) : (
        <>
          <div className="pageTitle">
            <div>
              <h1>{b.label}</h1>
              <p>
                {date(b.created, true)} WIB · {number(b.total - b.pending)} dari {number(b.total)} baris
                diproses
              </p>
            </div>
            <span className={'badge ' + (b.pending ? 'packed' : 'delivered')}>
              <i />
              {b.pending ? 'Sedang diproses' : 'Selesai'}
            </span>
          </div>
          <div className="panel sheet">
            <div className="batchNums">
              {[
                ['Berhasil', b.created_count],
                ['Duplikat', b.duplicate],
                ['Tidak valid', b.invalid],
                ['Gagal', b.failed],
                ['Antre', b.pending],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <h2>{v}</h2>
                </div>
              ))}
            </div>
            <progress value={b.total - b.pending} max={b.total} />
          </div>
          <section className="panel tablepanel">
            <div className="panelTitle">
              <h2>Hasil per baris</h2>
              <Select
                aria-label="Hasil impor"
                value={filter}
                onChange={(e) => {
                  set(e.target.value)
                  setP(1)
                }}
              >
                <option value="">Semua hasil</option>
                {Object.entries(resultNames).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            {!data.rows.length ? (
              <Empty />
            ) : (
              <div className="tablebox">
                <table>
                  <thead>
                    <tr>
                      <th>Baris data</th>
                      <th>Kode pesanan</th>
                      <th>Hasil</th>
                      <th>Resi</th>
                      <th>Keterangan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.row}>
                        <td>{r.row}</td>
                        <td>{r.ref}</td>
                        <td>
                          <span className={'badge ' + r.result}>
                            <i />
                            {resultNames[r.result]}
                          </span>
                        </td>
                        <td>
                          {r.awb ? (
                            <button className="link" onClick={() => open(r.awb)}>
                              {r.awb}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>{r.detail || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={p} setPage={setP} total={data.count} />
          </section>
        </>
      )}
    </>
  )
}
export function SystemPage() {
  const { data: d, error } = useData<Status>('/system', 3500)
  return (
    <>
      <div className="pageTitle">
        <div>
          <h1>Status sistem</h1>
          <p>Pemeriksaan layanan setiap 3,5 detik.</p>
        </div>
        <DocsLink />
      </div>
      {!d ? (
        <Loading error={error} />
      ) : (
        <>
          <div className="systems">
            {[
              { Icon: Database, name: d.database, detail: 'Waktu respons ' + d.latency, up: d.db_ok },
              {
                Icon: Layers3,
                name: 'Antrean ' + d.queue,
                detail: number(d.pending) + ' baris menunggu',
                up: d.worker,
              },
              {
                Icon: Server,
                name: 'Redis',
                detail:
                  d.redis === 'off'
                    ? 'Riwayat dibaca dari database'
                    : number(d.hits) + ' permintaan dari cache',
                up: d.redis === 'online',
              },
            ].map(({ Icon, name, detail, up }) => (
              <div className="panel sheet" key={name}>
                <div className="row spread">
                  <Icon size={22} />
                  <span
                    className={
                      'badge ' +
                      (up ? 'delivered' : name === 'Redis' && d.redis === 'off' ? 'cancelled' : 'failed')
                    }
                  >
                    <i />
                    {up ? 'Terhubung' : name === 'Redis' && d.redis === 'off' ? 'Nonaktif' : 'Terputus'}
                  </span>
                </div>
                <h2>{name}</h2>
                <p>{detail}</p>
              </div>
            ))}
          </div>
          <section className="panel sheet">
            <h2>Aktivitas proses</h2>
            <p>Sejak {date(d.started, true)} WIB</p>
            <dl className="stats">
              {[
                ['Baris impor diproses', d.processed],
                ['Pengiriman ulang pesan yang diabaikan', d.replayed],
                ['Baris gagal permanen di database', d.failed],
                ['Cache ditemukan (hit)', d.hits],
                ['Cache kosong (miss)', d.misses],
                ['Tanpa cache (bypass)', d.bypasses],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{number(Number(v))}</dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}
    </>
  )
}
