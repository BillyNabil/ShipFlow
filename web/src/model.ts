import { useEffect, useState, useContext, createContext, useRef } from 'react'
export interface Order {
  awb: string
  merchant_id: string
  external_order_id: string
  recipient: string
  address: string
  destination_city: string
  service: string
  sku: string
  quantity: number
  weight_grams: number
  status: string
  created: number
  updated: number
  version: number
}
export type LogEvent = { at: number; status: string; note: string }
export type Detail = { order: Order; history: LogEvent[] }
export type Track = Pick<Order, 'awb' | 'destination_city' | 'service' | 'version' | 'status'> & {
  history: LogEvent[]
}
export type Listing = { orders: Order[]; total: number }
export type Day = { date: string; new: number; done: number; states: Record<string, number> | null }
export type Summary = {
  total: number
  previous: number
  statuses: Record<string, number>
  series: Day[]
  low: number
  waiting: number
  problems: number
  stock: number
}
export type Item = { sku: string; name: string; stock: number; bin: string; limit: number }
export type Storage = {
  items: Item[]
  movements: { at: number; sku: string; reason: string; amount: number }[]
}
export type Batch = {
  id: string
  label: string
  created: number
  total: number
  pending: number
  created_count: number
  duplicate: number
  invalid: number
  failed: number
}
export type Results = {
  batch: Batch
  rows: { row: number; ref: string; result: string; detail: string; awb: string; tries: number }[]
  count: number
}
export type Status = {
  database: string
  queue: string
  redis: string
  worker: boolean
  db_ok: boolean
  latency: string
  pending: number
  failed: number
  hits: number
  misses: number
  bypasses: number
  processed: number
  replayed: number
  started: number
}
export type Session = { role: string; demo: boolean }
export type Options = { status?: string; q?: string; days?: number; service?: string }
export const roles: Record<string, string> = {
  admin: 'Administrator',
  seller: 'Penjual',
  warehouse: 'Staf gudang',
  courier: 'Kurir',
}
export const states: Record<string, string> = {
  received: 'Diterima gudang',
  packed: 'Siap dikirim',
  transit: 'Dalam perjalanan',
  delivered: 'Terkirim',
  failed: 'Gagal antar',
  returned: 'Diretur',
  cancelled: 'Dibatalkan',
}
export const steps: Record<string, string[]> = {
  received: ['packed', 'cancelled'],
  packed: ['transit', 'cancelled'],
  transit: ['delivered', 'failed'],
  failed: ['transit', 'returned'],
}
export const actions: Record<string, string> = {
  packed: 'Selesai dikemas',
  cancelled: 'Batalkan pesanan',
  transit: 'Serahkan ke kurir',
  delivered: 'Tandai terkirim',
  failed: 'Gagal antar',
  returned: 'Terima retur',
}
const perms: Record<string, string[]> = {
  seller: ['create', 'cancelled'],
  warehouse: ['stock', 'packed', 'returned'],
  courier: ['transit', 'failed', 'delivered'],
}
export const allowed = (role: string, task: string) => role === 'admin' || perms[role]?.includes(task)
export const number = (n: number) => n.toLocaleString('id-ID')
export const date = (t: number, full = false) =>
  new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    ...(full ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(t)
    .replace(' pukul ', ', ')
export const today = () =>
  new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date())
export const pct = (n: number, d: number) =>
  d ? ((n * 100) / d).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + '%' : '0%'
export const key = () => crypto.randomUUID().toUpperCase()
export const errText = (e: unknown) => (e instanceof Error ? e.message : 'Terjadi kendala. Coba lagi.')
export const Signals = createContext({
  tick: 0,
  role: '',
  refresh: () => {},
  notify: (_s: string) => {},
  open: (_s: string) => {},
  orders: (_v: Options) => {},
  go: (_v: string) => {},
})
export async function api<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const form = body instanceof FormData
  const r = await fetch('/api' + path, {
    method,
    headers: form || !body ? {} : { 'Content-Type': 'application/json' },
    body: form ? body : JSON.stringify(body),
  })
  if (r.status === 401 && path !== '/session') window.dispatchEvent(new Event('expired'))
  if (!r.ok) {
    const e = await r.json().catch(() => ({}))
    throw new Error(e.error || 'Server belum merespons. Coba lagi.')
  }
  return r.status === 204 ? (undefined as T) : r.json()
}
export function useData<T>(path: string, interval = 0) {
  const { tick } = useContext(Signals)
  const [value, set] = useState<{ path: string; data?: T; error?: string }>({ path: '' })
  const live = useRef(0)
  useEffect(() => {
    if (!path) return
    const token = ++live.current
    let timer: number | undefined
    const run = async () => {
      try {
        const data = await api<T>(path)
        if (live.current === token) set({ path, data })
      } catch (e) {
        if (live.current === token) set({ path, error: errText(e) })
      }
      if (interval && live.current === token) timer = window.setTimeout(run, interval)
    }
    run()
    return () => {
      live.current++
      clearTimeout(timer)
    }
  }, [path, tick, interval])
  return value.path === path ? value : { data: undefined, error: undefined }
}
