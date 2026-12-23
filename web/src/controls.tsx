import React, { useContext, useEffect, useRef } from 'react'
import {
  Check,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  AlertCircle,
  LoaderCircle,
  PackageOpen,
  X,
  ArrowUpRight,
  Truck,
} from 'lucide-react'
import { Signals, states, number, date, type Order, type LogEvent } from './model'
export function Badge({ value }: { value: string }) {
  return (
    <span className={'badge ' + value}>
      <i />
      {states[value] || value}
    </span>
  )
}
export function Loading({ error }: { error?: string }) {
  const { refresh } = useContext(Signals)
  return (
    <div className="loading" role="status">
      {error ? (
        <>
          <AlertCircle size={20} />
          {error}
          <button className="link" onClick={refresh}>
            Coba lagi
          </button>
        </>
      ) : (
        <>
          <LoaderCircle size={20} className="spin" />
          Memuat data…
        </>
      )}
    </div>
  )
}
export function Empty({ text = 'Belum ada data.' }: { text?: string }) {
  return (
    <div className="empty">
      <PackageOpen size={27} />
      {text}
    </div>
  )
}
export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="sbox">
      <select {...props} />
      <ChevronDown size={15} />
    </span>
  )
}
export function Pager({
  page,
  setPage,
  total,
  size = 12,
}: {
  page: number
  setPage: (p: number) => void
  total: number
  size?: number
}) {
  return (
    <div className="pager">
      <span>
        {total ? number((page - 1) * size + 1) + '–' + number(Math.min(total, page * size)) : 0} dari{' '}
        {number(total)}
      </span>
      <div className="row">
        <button
          className="icon bordered"
          aria-label="Halaman sebelumnya"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft />
        </button>
        <span>{number(page)}</span>
        <button
          className="icon bordered"
          aria-label="Halaman berikutnya"
          disabled={page * size >= total}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  )
}
export function Modal({
  title,
  children,
  close,
  side = false,
}: {
  title: string
  children: React.ReactNode
  close: () => void
  side?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      el.close()
      document.body.style.overflow = was
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={side ? 'side' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const b = e.currentTarget.getBoundingClientRect()
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
            close()
        }
      }}
    >
      <div className="modalhead">
        <h2>{title}</h2>
        <button aria-label="Tutup" className="icon" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function OrderTable({ rows, short = false }: { rows: Order[]; short?: boolean }) {
  const { open } = useContext(Signals)
  if (!rows.length) return <Empty text="Tidak ada pesanan yang cocok." />
  return (
    <div className="tablebox">
      <table className={'orders ' + (short ? 'brief' : '')}>
        <thead>
          <tr>
            <th>No. resi</th>
            <th>Penerima</th>
            <th>Tujuan</th>
            <th>Layanan</th>
            {!short && <th>Barang</th>}
            <th>Status</th>
            <th>Diperbarui</th>
            <th aria-label="Detail" />
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.awb} onClick={() => open(o.awb)}>
              <td>
                <button className="awb" aria-label={'Detail ' + o.awb}>
                  {o.awb}
                </button>
                {!short && <small>{o.external_order_id}</small>}
              </td>
              <td>{o.recipient}</td>
              <td>{o.destination_city}</td>
              <td>{o.service}</td>
              {!short && (
                <td>
                  {o.quantity} × {o.sku}
                </td>
              )}
              <td>
                <Badge value={o.status} />
              </td>
              <td className="faint">{date(o.updated)}</td>
              <td>
                <ChevronRight size={16} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function History({ items }: { items: LogEvent[] }) {
  return (
    <ol className="history">
      {[...items].reverse().map((ev, i) => (
        <li key={i}>
          <span className="point">{i === 0 ? <Truck size={15} /> : <Check size={12} />}</span>
          <div>
            <strong>{states[ev.status]}</strong>
            <p>{ev.note}</p>
            <small>{date(ev.at, true)} WIB</small>
          </div>
        </li>
      ))}
    </ol>
  )
}
export function DocsLink() {
  return (
    <a className="btn quiet" href="/docs/" target="_blank" rel="noreferrer">
      Dokumentasi API <ArrowUpRight size={16} />
    </a>
  )
}
