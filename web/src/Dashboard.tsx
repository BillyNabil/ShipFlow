import React, { useContext, useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Box,
  PackageOpen,
  TriangleAlert,
  Truck,
  MapPin,
  PackageCheck,
  ClipboardList,
} from 'lucide-react'
import { Signals, useData, today, pct, number, type Summary, type Listing, type Day } from './model'
import { OrderTable, Loading, Select } from './controls'

function curve(values: number[], w: number, h: number, high: number, low = 0) {
  const y = (v: number) => h - (h * (v - low)) / (high - low || 1)
  const dx = w / Math.max(1, values.length - 1)
  return values
    .map((v, i) => {
      if (!i) return 'M0 ' + y(v)
      const a = (i - 1) * dx,
        b = i * dx,
        prev = values[i - 1]
      const slope = (j: number) => {
        const l = values[j] - values[j - 1],
          r = values[j + 1] - values[j]
        return l * r > 0 ? (2 * l * r) / (l + r) : 0
      }
      return (
        'C' +
        (a + dx / 3) +
        ' ' +
        y(prev + slope(i - 1) / 3) +
        ' ' +
        (b - dx / 3) +
        ' ' +
        y(v - slope(i) / 3) +
        ' ' +
        b +
        ' ' +
        y(v)
      )
    })
    .join(' ')
}
function Spark({ values, k }: { values: number[]; k: string }) {
  const d = curve(values, 85, 30, Math.max(...values) + 1, Math.max(0, Math.min(...values) - 1))
  return (
    <svg className="spark" viewBox="-2 -3 90 40" aria-hidden>
      <defs>
        <linearGradient id={'s' + k} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path fill={'url(#s' + k + ')'} d={d + ' L85 37 H0 Z'} />
      <path
        d={d}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}
const pts = [
  { key: '', label: 'Total pesanan', Icon: Box, color: 'blue' },
  { key: 'transit', label: 'Dalam perjalanan', Icon: Truck, color: 'orange' },
  { key: 'delivered', label: 'Terkirim', Icon: PackageCheck, color: 'green' },
  { key: 'failed', label: 'Gagal antar', Icon: TriangleAlert, color: 'red' },
]
function Metrics({ data: d }: { data: Summary }) {
  const ui = useContext(Signals)
  return (
    <div className="metrics">
      {pts.map(({ key, label, Icon, color }) => {
        const n = key ? d.statuses[key] || 0 : d.total
        const delta = d.total - d.previous
        const series = d.series.map((day) => (key ? day.states?.[key] || 0 : day.new))
        return (
          <button
            className={'panel metric ' + color}
            key={label}
            onClick={() => ui.orders({ status: key, days: d.series.length })}
          >
            <span className="metricTitle">
              <i className="square">
                <Icon size={18} />
              </i>
              {label}
            </span>
            <strong>{number(n)}</strong>
            <span className="metricFoot">
              {!key && d.previous ? (
                <>
                  <span className={'change ' + (delta < 0 ? 'neg' : '')}>
                    {delta < 0 ? <ArrowDownRight /> : <ArrowUpRight />}
                    {pct(Math.abs(delta), d.previous)}
                  </span>
                  vs. sebelumnya
                </>
              ) : (
                <>
                  <b>{pct(n, d.total)}</b> dari total
                </>
              )}
            </span>
            <Spark values={series} k={color} />
          </button>
        )
      })}
    </div>
  )
}

function labelDay(s: string, long = false) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    ...(long ? { weekday: 'short' } : {}),
  }).format(new Date(s + 'T12:00:00+07:00'))
}
function Chart({ list }: { list: Day[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const [mode, setMode] = useState('all')
  const on = hover !== null && hover < list.length ? hover : null
  const high = Math.max(4, ...list.map((x) => Math.max(x.new, x.done)))
  const max = Math.ceil(high / 20) * 20
  const series = [
    { k: 'new' as const, txt: 'Pesanan masuk', style: 'blue' },
    { k: 'done' as const, txt: 'Selesai diantar', style: 'green' },
  ]
  const ticks = [0, 1, 2, 3, 4]
  const loc = (i: number) => (100 * i) / (list.length - 1)
  return (
    <section className="panel chart">
      <div className="panelTitle">
        <h2>Volume pengiriman</h2>
        <Select value={mode} aria-label="Seri grafik" onChange={(e) => setMode(e.target.value)}>
          <option value="all">Semua data</option>
          {series.map((s) => (
            <option key={s.k} value={s.k}>
              {s.txt}
            </option>
          ))}
        </Select>
      </div>
      <div className="legend">
        {series
          .filter((s) => mode === 'all' || mode === s.k)
          .map((s) => (
            <span key={s.k} className={s.style}>
              <i />
              {s.txt}
            </span>
          ))}
      </div>
      <div
        className="plot"
        role="group"
        aria-label="Pengiriman per hari"
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <div className="gridline" style={{ top: t * 25 + '%' }} key={t}>
            <span>{number((max * (4 - t)) / 4)}</span>
          </div>
        ))}
        <svg viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden>
          {series
            .filter((s) => mode === 'all' || mode === s.k)
            .map((s) => {
              const d = curve(
                list.map((x) => x[s.k]),
                600,
                160,
                max,
              )
              return (
                <g className={s.style} key={s.k}>
                  <defs>
                    <linearGradient id={'a' + s.k} x1="0" y1="0" x2="0" y2="1">
                      <stop stopColor="var(--t)" stopOpacity={s.k === 'new' ? 0.22 : 0.115} />
                      <stop offset="1" stopColor="var(--t)" stopOpacity=".01" />
                    </linearGradient>
                  </defs>
                  <path d={d + ' L600 160 H0Z'} fill={'url(#a' + s.k + ')'} />
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--t)"
                    strokeWidth="2.6"
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                  />
                </g>
              )
            })}
        </svg>
        {list.map((d, i) => (
          <React.Fragment key={d.date}>
            {((i % Math.ceil(list.length / 7) === 0 && i < list.length - Math.ceil(list.length / 10)) ||
              i === list.length - 1) && (
              <span className="xlabel" style={{ left: loc(i) + '%' }}>
                {labelDay(d.date)}
              </span>
            )}
            <button
              className="hoverArea"
              style={{
                left: loc(i) + '%',
                width: (i === 0 || i === list.length - 1 ? 50 : 100) / (list.length - 1) + '%',
              }}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              onClick={() => setHover(i)}
              aria-label={labelDay(d.date) + ', masuk ' + d.new + ', selesai ' + d.done}
            />
          </React.Fragment>
        ))}
        {on !== null && (
          <div className="vline" style={{ left: loc(on) + '%' }}>
            {series
              .filter((s) => mode === 'all' || mode === s.k)
              .map((s) => (
                <i
                  className={s.style}
                  key={s.k}
                  style={{ top: 100 - (100 * list[on][s.k]) / max + '%' }}
                />
              ))}
            <div className={'chartTip ' + (loc(on) > 54 ? 'right' : '')}>
              <strong>{labelDay(list[on].date, true)}</strong>
              {series
                .filter((s) => mode === 'all' || mode === s.k)
                .map((s) => (
                  <div key={s.k}>
                    {s.txt}
                    <b>{list[on][s.k]}</b>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
function Depot({ d }: { d: Summary }) {
  const ui = useContext(Signals)
  return (
    <section className="panel depot">
      <div className="sky">
        <img src="/depot.svg" alt="" />
        <h2>Gudang Depok</h2>
        <span>
          <MapPin size={13} /> DPK-01
        </span>
      </div>
      <div className="depotList">
        <button onClick={() => ui.orders({ status: 'waiting' })}>
          <ClipboardList />
          <span>Menunggu pengiriman</span>
          <b>{number(d.waiting)}</b>
          <ChevronRight />
        </button>
        <button onClick={() => ui.orders({ status: 'failed' })}>
          <TriangleAlert />
          <span>Gagal antar</span>
          <b className={d.problems ? 'warn' : ''}>{d.problems}</b>
          <ChevronRight />
        </button>
        <button onClick={() => ui.go('gudang/menipis')}>
          <PackageOpen />
          <span>Stok menipis</span>
          <b>{d.low} SKU</b>
          <ChevronRight />
        </button>
      </div>
    </section>
  )
}
export function Dashboard({ add }: { add: React.ReactNode }) {
  const { orders } = useContext(Signals)
  const [days, setDays] = useState(7)
  const d = useData<Summary>('/summary?days=' + days, 15000)
  const list = useData<Listing>('/orders?size=6', 6500)
  return (
    <>
      <div className="pageTitle">
        <div>
          <h1>Ringkasan</h1>
          <p>{today()}</p>
        </div>
        <div className="row actions">
          <div className="dateFilter">
            <CalendarDays size={16} />
            <Select value={days} onChange={(e) => setDays(+e.target.value)} aria-label="Rentang waktu">
              {[7, 14, 30].map((n) => (
                <option key={n} value={n}>
                  {n} hari terakhir
                </option>
              ))}
            </Select>
          </div>
          {add}
        </div>
      </div>
      {d.data ? (
        <>
          <Metrics data={d.data} />
          <div className="highlight">
            <Chart list={d.data.series} />
            <Depot d={d.data} />
          </div>
        </>
      ) : (
        <Loading error={d.error} />
      )}
      <section className="panel tablepanel">
        <div className="panelTitle">
          <h2>Pengiriman terbaru</h2>
          <button className="link" onClick={() => orders({})}>
            Lihat semua <ArrowRight size={15} />
          </button>
        </div>
        {list.data ? <OrderTable rows={list.data.orders} short /> : <Loading error={list.error} />}
      </section>
    </>
  )
}
