import React, { useCallback, useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  Package,
  Warehouse,
  ScanLine,
  FileUp,
  Activity,
  ArrowUpRight,
  BookOpen,
  ChevronsUpDown,
  ChevronRight,
  Search,
  PanelLeft,
  Plus,
  Menu,
  Bell,
  Check,
  AlertTriangle,
  X,
  LogOut,
  ArrowRight,
  Boxes,
  Truck,
} from 'lucide-react'
import '@fontsource-variable/inter'
import '@fontsource-variable/plus-jakarta-sans'
import './style.css'
import './layout.css'
import {
  Signals,
  api,
  errText,
  useData,
  allowed,
  roles,
  type Summary,
  type Options,
  type Session,
} from './model'
import { Modal, Select, Loading } from './controls'
import { Dashboard } from './Dashboard'
import { Orders, OrderDetail, CreateOrder, Tracking } from './Orders'
import { WarehousePage, Imports, SystemPage } from './Operations'

const links = [
  { key: 'ringkasan', label: 'Ringkasan', Icon: LayoutDashboard },
  { key: 'pesanan', label: 'Pesanan', Icon: Package },
  { key: 'gudang', label: 'Gudang', Icon: Warehouse },
  { key: 'lacak', label: 'Lacak resi', Icon: ScanLine },
  { key: 'impor', label: 'Impor CSV', Icon: FileUp },
  { key: 'sistem', label: 'Status sistem', Icon: Activity },
]
function readRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/')
  try {
    return [
      links.some((l) => l.key === parts[0]) ? parts[0] : 'ringkasan',
      decodeURIComponent(parts[1] || ''),
    ]
  } catch {
    return ['ringkasan', '']
  }
}
const go = (target: string) => {
  location.hash = '/' + target
}
function Brand() {
  return (
    <div className="brand">
      <img alt="" src="/mark.svg" />
      ShipFlow
    </div>
  )
}
function Login({ initial, onLogin }: { initial: Session; onLogin: (s: Session) => void }) {
  const [role, choose] = useState(initial.role || 'admin'),
    [message, set] = useState(''),
    [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    const form = new FormData(e.currentTarget)
    try {
      onLogin(await api<Session>('/session', { role, password: form.get('password') || '' }))
    } catch (e) {
      set(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="signin" onSubmit={submit}>
      <h2>{initial.role ? 'Ganti peran' : 'Masuk ke ShipFlow'}</h2>
      <p>
        {initial.demo ? 'Mode demo lokal dengan data simulasi.' : 'Gunakan akun operasional gudang.'}
      </p>
      <label>
        Peran
        <Select value={role} onChange={(e) => choose(e.target.value)}>
          {Object.entries(roles).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
      </label>
      {!initial.demo && (
        <label>
          Kata sandi
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
      )}
      {message && <p className="error">{message}</p>}
      <button className="btn primary" disabled={busy}>
        {initial.role ? 'Gunakan peran' : 'Masuk'} <ArrowRight />
      </button>
    </form>
  )
}
function App() {
  const [s, set] = useState<Session | null>(null),
    [err, error] = useState('')
  const [[page, param], navigate] = useState(readRoute)
  const [tick, bump] = useState(1),
    [toast, say] = useState(''),
    [drawer, panel] = useState(''),
    [mob, menu] = useState(false),
    [collapsed, collapse] = useState(false)
  const [search, change] = useState(''),
    [opts, filters] = useState<Options>({}),
    [rev, increase] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  const refresh = useCallback(() => bump((t) => t + 1), [])
  function orders(o: Options) {
    filters(o)
    increase((n) => n + 1)
    change('')
    go('pesanan')
    menu(false)
    panel('')
  }
  function connect(ss: Session) {
    set(ss)
    panel('')
    refresh()
    sessionStorage.removeItem('sf_logout')
  }
  async function logout() {
    try {
      await api('/session', undefined, 'DELETE')
      sessionStorage.setItem('sf_logout', '1')
      set((x) => (x ? { ...x, role: '' } : null))
      panel('')
      go('ringkasan')
    } catch (e) {
      say(errText(e))
    }
  }
  useEffect(() => {
    async function init() {
      try {
        let ss = await api<Session>('/session')
        if (!ss.role && ss.demo && page !== 'lacak' && sessionStorage.getItem('sf_logout') !== '1')
          ss = await api('/session', { role: 'admin' })
        set(ss)
      } catch (e) {
        error(errText(e))
      }
    }
    if (!mounted.current) {
      mounted.current = true
      init()
    }
    function route() {
      const [p, v] = readRoute()
      navigate([p, v])
      panel('')
      menu(false)
      window.scrollTo(0, 0)
    }
    function expired() {
      set((x) => (x ? { ...x, role: '' } : null))
      panel('')
    }
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && field.current) {
        e.preventDefault()
        field.current.focus()
      }
      if (e.key === 'Escape') menu(false)
    }
    addEventListener('hashchange', route)
    addEventListener('expired', expired)
    addEventListener('keydown', shortcut)
    return () => {
      removeEventListener('hashchange', route)
      removeEventListener('expired', expired)
      removeEventListener('keydown', shortcut)
    }
  }, [])
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => say(''), 3300)
      return () => clearTimeout(t)
    }
  }, [toast])
  const nav = links.find((l) => l.key === page)!
  useEffect(() => {
    document.title = nav.label + ' · ShipFlow'
  }, [page])
  const summary = useData<Summary>(s?.role ? '/summary?days=7' : '', 12000)
  if (!s)
    return (
      <div className="loginpage">
        <Brand />
        {err ? (
          <>
            <p>{err}</p>
            <button className="btn" onClick={() => location.reload()}>
              Coba lagi
            </button>
          </>
        ) : (
          <Loading />
        )}
      </div>
    )
  const ctx = {
    tick,
    role: s.role,
    refresh,
    notify: say,
    open: (id: string) => panel('order/' + id),
    go,
    orders,
  }
  if (!s.role)
    return (
      <Signals.Provider value={ctx}>
        {page === 'lacak' ? (
          <div className="public">
            <div className="row spread">
              <Brand />
              <button className="btn" onClick={() => go('ringkasan')}>
                Masuk
              </button>
            </div>
            <Tracking code={param} key={param} />
          </div>
        ) : (
          <div className="loginpage">
            <Brand />
            <div className="panel">
              <Login initial={s} onLogin={connect} />
            </div>
            <a className="link" href="#/lacak">
              Lacak tanpa masuk <ArrowRight size={15} />
            </a>
          </div>
        )}
      </Signals.Provider>
    )
  const add = allowed(s.role, 'create') ? (
    <button className="btn primary" onClick={() => panel('create')}>
      <Plus size={18} />
      Buat pesanan
    </button>
  ) : null
  const d = summary.data
  return (
    <Signals.Provider value={ctx}>
      <div className={'layout ' + (collapsed ? 'collapsed ' : '') + (mob ? 'mobileOpen' : '')}>
        {mob && <button aria-label="Tutup navigasi" className="scrim" onClick={() => menu(false)} />}
        <aside>
          <div className="logoRow">
            <a href="#/ringkasan">
              <Brand />
            </a>
            <button className="icon onlyMob" aria-label="Tutup menu" onClick={() => menu(false)}>
              <X />
            </button>
          </div>
          <div className="location">
            <i>
              <Warehouse size={18} />
            </i>
            <div>
              <strong>Gudang Depok</strong>
              <small>DPK-01</small>
            </div>
          </div>
          <nav>
            {links.map(({ key, label, Icon }, i) => (
              <React.Fragment key={key}>
                {(i === 0 || i === 5) && <div className="navLabel">{i ? 'Sistem' : 'Operasional'}</div>}
                <a
                  href={'#/' + key}
                  aria-label={label}
                  title={label}
                  aria-current={page === key ? 'page' : undefined}
                  className={'navitem ' + (page === key ? 'active' : '')}
                  onClick={(e) => {
                    menu(false)
                    if (key === 'pesanan') {
                      e.preventDefault()
                      orders({})
                    }
                  }}
                >
                  <Icon />
                  <span>{label}</span>
                </a>
              </React.Fragment>
            ))}
            <a
              className="navitem"
              href="/docs/"
              target="_blank"
              rel="noreferrer"
              aria-label="Dokumentasi API"
              title="Dokumentasi API"
            >
              <BookOpen />
              <span>Dokumentasi API</span>
              <ArrowUpRight className="out" />
            </a>
          </nav>
          <div className="profile">
            <button aria-label="Akun dan peran" onClick={() => panel('profile')}>
              <span className="avatar">
                {s.role === 'admin'
                  ? 'AD'
                  : s.role === 'seller'
                    ? 'PJ'
                    : s.role === 'warehouse'
                      ? 'SG'
                      : 'KR'}
              </span>
              <div>
                <strong>{roles[s.role]}</strong>
                <small>{s.demo ? 'Demo lokal' : 'Tim operasional'}</small>
              </div>
              <ChevronsUpDown size={16} />
            </button>
          </div>
        </aside>
        <div className="body">
          <header>
            <button
              aria-label="Ubah lebar navigasi"
              className="icon desk"
              onClick={() => collapse(!collapsed)}
            >
              <PanelLeft />
            </button>
            <button aria-label="Buka navigasi" className="icon onlyMob" onClick={() => menu(true)}>
              <Menu />
            </button>
            <div className="crumbs">
              <span>{page === 'sistem' ? 'Sistem' : 'Operasional'}</span>
              <ChevronRight size={14} />
              <strong>{nav.label}</strong>
            </div>
            <div className="space" />
            <form
              className="search global"
              onSubmit={(e) => {
                e.preventDefault()
                orders({ q: search.trim() })
              }}
            >
              <Search />
              <input
                aria-label="Pencarian global"
                ref={field}
                value={search}
                onChange={(e) => change(e.target.value)}
                placeholder="Cari pesanan atau resi"
              />
              <kbd>Ctrl K</kbd>
            </form>
            <button className="icon bell" aria-label="Notifikasi" onClick={() => panel('alerts')}>
              <Bell />
              {!!d && d.problems + d.low > 0 && <i />}
            </button>
          </header>
          <main>
            {page === 'ringkasan' && <Dashboard add={add} />}
            {page === 'pesanan' && <Orders initial={opts} key={rev} add={add} />}
            {page === 'gudang' && <WarehousePage low={param === 'menipis'} />}
            {page === 'lacak' && <Tracking key={param} code={param} />}
            {page === 'impor' && <Imports batch={param} key={param} />}
            {page === 'sistem' && <SystemPage />}
          </main>
        </div>
      </div>
      {drawer === 'create' && <CreateOrder close={() => panel('')} />}
      {drawer.startsWith('order/') && (
        <OrderDetail key={drawer} awb={drawer.slice(6)} close={() => panel('')} />
      )}
      {drawer === 'profile' && (
        <Modal close={() => panel('')} title="Akun">
          <Login initial={s} onLogin={connect} />
          <div className="modalfoot">
            <button className="btn" onClick={logout}>
              <LogOut />
              Keluar
            </button>
          </div>
        </Modal>
      )}
      {drawer === 'alerts' && (
        <Modal close={() => panel('')} title="Perlu perhatian">
          <div className="sheet">
            {d ? (
              <>
                <button className="pick" onClick={() => orders({ status: 'failed' })}>
                  <AlertTriangle size={18} />
                  <b>{d.problems} paket gagal diantar</b>
                  <ChevronRight size={15} />
                </button>
                <button
                  className="pick"
                  onClick={() => {
                    panel('')
                    go('gudang/menipis')
                  }}
                >
                  <Boxes size={18} />
                  <b>{d.low} SKU menipis</b>
                  <ChevronRight size={15} />
                </button>
                <button className="pick" onClick={() => orders({ status: 'waiting' })}>
                  <Truck size={18} />
                  <b>{d.waiting} paket menunggu pengiriman</b>
                  <ChevronRight size={15} />
                </button>
              </>
            ) : (
              <Loading error={summary.error} />
            )}
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </Signals.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
