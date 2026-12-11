import { useEffect, useState } from 'react'
import { hashStr, hash01, toLatLon, fromLatLon } from './city/geometry.js'

// Live traffic for the major roads.
//  - With VITE_TOMTOM_KEY set: real-time flow from the TomTom Traffic Flow API
//    (currentSpeed vs freeFlowSpeed), sampled on Rajkot's main named roads.
//  - Without a key: a model of Rajkot's typical traffic for the current IST time
//    (morning/evening rush, quiet nights, lighter Sundays). Shown as "Simulated".

const TOMTOM_KEY = import.meta.env.VITE_TOMTOM_KEY
const LIVE_REFRESH_MS = 10 * 60 * 1000
const SIM_REFRESH_MS = 30 * 1000
const MAX_SAMPLES = 30

export function istNow(d = new Date()) {
  const ist = new Date(d.getTime() + (330 + d.getTimezoneOffset()) * 60000)
  return { hour: ist.getHours() + ist.getMinutes() / 60, day: ist.getDay(), date: ist }
}

const g = (h, mu, s) => Math.exp(-((h - mu) ** 2) / (2 * s * s))
export function typicalLevel(hour, day) {
  let v = 0.05 + 0.7 * g(hour, 10, 1.3) + 0.2 * g(hour, 13.5, 1.6) + 0.25 * g(hour, 16, 1.5) + 0.85 * g(hour, 19.3, 1.7)
  if (day === 0) v *= 0.6
  return Math.min(1, v)
}

const TYPE_FACTOR = { trunk: 1.15, primary: 1.15, motorway: 0.9, secondary: 1, tertiary: 0.8 }
const typeFactor = (t) => TYPE_FACTOR[t.replace('_link', '')] ?? 0.9

function simulate(roads, override) {
  const { hour, day } = istNow()
  const t = Date.now() / 1000
  const base = override === 'rush' ? 0.85 : override === 'calm' ? 0.03 : typicalLevel(hour, day)
  const per = new Float32Array(roads.length)
  roads.forEach((r, i) => {
    const seed = r.name ? hashStr(r.name) : r.id
    const noise = hash01(seed) * 0.8 + 0.6 // some roads are always worse
    const drift = 0.08 * Math.sin(t / 400 + hash01(seed + 1) * 6.28)
    per[i] = clamp(base * noise * typeFactor(r.type) + drift * (override === 'calm' ? 0.2 : 1))
  })
  return per
}

function pickSamples(roads) {
  const byName = new Map()
  roads.forEach((r, i) => {
    if (!r.name) return
    const e = byName.get(r.name) || { total: 0, best: -1, bestLen: 0, idx: [] }
    e.total += r.len
    e.idx.push(i)
    if (r.len > e.bestLen) Object.assign(e, { best: i, bestLen: r.len })
    byName.set(r.name, e)
  })
  return [...byName.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, MAX_SAMPLES)
}

let liveCache = null // { at, promise } — avoids double requests (StrictMode, remounts) inside one refresh window

function distToPolyline(x, z, line) {
  let best = Infinity
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i], [bx, bz] = line[i + 1]
    const dx = bx - ax, dz = bz - az
    const l2 = dx * dx + dz * dz || 1
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz))
  }
  return best
}

function fetchLive(roads, center) {
  if (liveCache && Date.now() - liveCache.at < LIVE_REFRESH_MS - 30000) return liveCache.promise
  const promise = fetchLiveNow(roads, center)
  liveCache = { at: Date.now(), promise }
  promise.catch(() => (liveCache = null))
  return promise
}

async function fetchLiveNow(roads, center) {
  const samples = pickSamples(roads)
  const results = await Promise.all(
    samples.map(async ([name, e]) => {
      const r = roads[e.best]
      const p = r.pts[Math.floor(r.pts.length / 2)]
      const { lat, lon } = toLatLon(center, p[0], p[1])
      const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/12/json?point=${lat.toFixed(6)},${lon.toFixed(6)}&unit=KMPH&key=${TOMTOM_KEY}`
      try {
        const res = await fetch(url)
        if (!res.ok) return null
        const f = (await res.json()).flowSegmentData
        if (!f || !f.freeFlowSpeed) return null
        // 50% of free-flow speed already feels like a jam on Rajkot roads
        const c = f.roadClosure ? 1 : clamp((1 - f.currentSpeed / f.freeFlowSpeed) * 1.6)
        const line = (f.coordinates?.coordinate || []).map((q) => fromLatLon(center, q.latitude, q.longitude))
        return { name, idx: e.idx, c, line, speed: f.currentSpeed, free: f.freeFlowSpeed }
      } catch {
        return null
      }
    }),
  )
  const ok = results.filter(Boolean)
  if (!ok.length) throw new Error('TomTom returned no data')
  const avg = ok.reduce((s, r) => s + r.c, 0) / ok.length
  const per = new Float32Array(roads.length)
  const exact = new Uint8Array(roads.length)
  roads.forEach((r, i) => (per[i] = clamp(avg * (0.7 + hash01(r.id) * 0.6))))
  ok.forEach((res) => res.idx.forEach((i) => (per[i] = res.c))) // same-named road
  // roads lying on the measured TomTom segment get its exact value
  roads.forEach((r, i) => {
    const m = r.pts[Math.floor(r.pts.length / 2)]
    for (const res of ok) {
      if (res.line.length > 1 && distToPolyline(m[0], m[1], res.line) < 25) {
        per[i] = exact[i] ? Math.max(per[i], res.c) : res.c
        exact[i] = 1
      }
    }
  })
  return per
}

function summarise(roads, per) {
  let s = 0, w = 0
  roads.forEach((r, i) => {
    s += per[i] * r.len
    w += r.len
  })
  const overall = w ? s / w : 0
  const mood = overall > 0.42 ? 'heavy' : overall < 0.2 ? 'peaceful' : 'moderate'
  return { overall, mood }
}

export function useTraffic(city, override) {
  const [state, setState] = useState(null)
  // depends on the road list only: it stays the same when the buildings arrive
  const roads = city?.majorRoads
  const center = city?.center
  useEffect(() => {
    if (!roads) return
    let alive = true
    const useLive = TOMTOM_KEY && override === 'live'
    async function tick() {
      let per, source = 'simulated', error = null
      if (useLive) {
        try {
          per = await fetchLive(roads, center)
          source = 'tomtom'
        } catch (e) {
          error = e.message
        }
      }
      if (!per) per = simulate(roads, override)
      if (alive) setState({ per, source, error, override, updatedAt: new Date(), ...summarise(roads, per) })
    }
    tick()
    const id = setInterval(tick, useLive ? LIVE_REFRESH_MS : SIM_REFRESH_MS)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [roads, center, override])
  return state
}

export const hasLiveKey = !!TOMTOM_KEY

function clamp(v) {
  return Math.max(0, Math.min(1, v))
}
