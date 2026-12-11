import * as THREE from 'three'

export const ROAD_STYLE = {
  motorway: { w: 18, major: true },
  trunk: { w: 16, major: true },
  primary: { w: 14, major: true },
  secondary: { w: 11, major: true },
  tertiary: { w: 8.5, major: true },
  motorway_link: { w: 8, major: true },
  trunk_link: { w: 8, major: true },
  primary_link: { w: 8, major: true },
  secondary_link: { w: 7, major: true },
  tertiary_link: { w: 7, major: true },
  unclassified: { w: 6 },
  residential: { w: 5 },
  living_street: { w: 4 },
  service: { w: 3.5 },
}

export const Y = { park: 0.25, water: 0.3, river: 0.32, minor: 0.5, footpath: 0.62, major: 0.75, overlay: 0.79, marking: 0.83, median: 0.75 }

// deterministic hash -> [0,1)
export function hash01(n) {
  let x = (n | 0) ^ 0x9e3779b9
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}
export function hashStr(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h
}
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296)
}

// Emits a triangle with winding chosen so its face normal matches `want`.
// Growable typed-array buffers (100k+ buildings would blow up plain JS arrays). Compact
// vertex format, 26 bytes a vertex instead of 52, so the city fits in a phone's memory:
// position float32, normal int8 (normalized), colour uint8 (normalized), facade data float16.
const TYPES = { pos: Float32Array, nrm: Int8Array, col: Uint8Array }
const half = THREE.DataUtils.toHalfFloat
class Buf {
  constructor(cap = 1 << 13) {
    this.pos = new Float32Array(cap)
    this.nrm = new Int8Array(cap)
    this.col = new Uint8Array(cap)
    this.ext = null // optional 4 half floats per vertex (building facade data)
    this.n = 0
    this.hasCol = false
  }
  grow(k) {
    if (this.n + k <= this.pos.length) return
    let cap = Math.ceil(this.pos.length * 1.5)
    while (cap < this.n + k) cap = Math.ceil(cap * 1.5)
    cap += 9 - (cap % 9) // whole triangles
    for (const key of ['pos', 'nrm', 'col']) {
      const a = new TYPES[key](cap)
      a.set(this[key])
      this[key] = a
    }
  }
  // set facade data for the last triangle: f(x, z) -> [u, wallLen, H, style]
  extLast(f) {
    const need = ((this.pos.length / 3) | 0) * 4
    if (!this.ext || this.ext.length < need) {
      const a = new Uint16Array(need)
      if (this.ext) a.set(this.ext)
      this.ext = a
    }
    for (let v = this.n / 3 - 3; v < this.n / 3; v++) {
      const e = f(this.pos[v * 3], this.pos[v * 3 + 2])
      for (let j = 0; j < 4; j++) this.ext[v * 4 + j] = half(e[j])
    }
  }
}
const buf = () => new Buf()

const u8 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)
function tri(B, a, b, c, want, color) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
  if (nx * want[0] + ny * want[1] + nz * want[2] < 0) [b, c] = [c, b]
  B.grow(9)
  const P = B.pos, N = B.nrm, C = B.col, o = B.n
  P[o] = a[0]; P[o + 1] = a[1]; P[o + 2] = a[2]
  P[o + 3] = b[0]; P[o + 4] = b[1]; P[o + 5] = b[2]
  P[o + 6] = c[0]; P[o + 7] = c[1]; P[o + 8] = c[2]
  for (let i = 0; i < 9; i += 3) {
    N[o + i] = Math.round(want[0] * 127); N[o + i + 1] = Math.round(want[1] * 127); N[o + i + 2] = Math.round(want[2] * 127)
    if (color) (C[o + i] = u8(color.r)), (C[o + i + 1] = u8(color.g)), (C[o + i + 2] = u8(color.b))
  }
  if (color) B.hasCol = true
  B.n += 9
}
// Plain typed arrays so the result can be transferred out of a Web Worker
function makeGeo(B) {
  return { pos: B.pos.slice(0, B.n), nrm: B.nrm.slice(0, B.n), col: B.hasCol ? B.col.slice(0, B.n) : null, ext: B.ext ? B.ext.slice(0, (B.n / 3) * 4) : null }
}
export function toGeometry(o) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(o.pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(o.nrm, 3, true))
  if (o.col) g.setAttribute('color', new THREE.BufferAttribute(o.col, 3, true))
  if (o.ext) {
    const a = new THREE.Float16BufferAttribute(new Uint16Array(0), 4) // no copy: reuse the array
    a.array = o.ext
    a.count = o.ext.length / 4
    g.setAttribute('aB', a)
  }
  g.computeBoundingSphere()
  return g
}
// Building tiles: once on the GPU, the JS copy is not needed. Colours stay (satellite roofs
// repaint them). Road meshes keep theirs for hover picking.
function toBuildingGeometry(o) {
  const g = toGeometry(o)
  for (const k of ['position', 'normal', 'aB'])
    g.getAttribute(k)?.onUpload(function () {
      this.array = new this.array.constructor(0)
    })
  return g
}
const GEO_KEYS = ['majorGeo', 'overlayGeo', 'footGeo', 'markGeo', 'medianGeo', 'deckGeo', 'transitGeo', 'minorGeo', 'waterGeo', 'parkGeo']
export function transferList(city) {
  const list = [city.trees.buffer, city.tanks.buffer, city.worship.buffer, city.triToRoad.buffer, city.tileInfo.buffer, city.tankTile.buffer, city.worshipTile.buffer, ...city.roofInfo.map((a) => a.buffer)]
  for (const g of [...GEO_KEYS.map((k) => city[k]), ...city.buildingTiles]) for (const a of [g.pos, g.nrm, g.col, g.ext]) if (a) list.push(a.buffer)
  return list
}
// Roads-only first version of the city: no buildings, trees, temples or people yet.
export function hydrateBase(city) {
  for (const k of GEO_KEYS) city[k] = toGeometry(city[k])
  city.buildingTiles = []
  city.tileInfo = new Float32Array(0)
  city.trees = new Float32Array(0)
  city.tanks = new Float32Array(0)
  city.tankTile = new Int32Array(0)
  city.worship = new Float32Array(0)
  city.worshipTile = new Int32Array(0)
  city.roofInfo = []
  city.walkways = []
  city.buildingCount = 0
  city.loading = true
  return city
}

// Full city: keep the road meshes and road list from the base version (same data), so the
// traffic simulation and colours carry on without a reset; add everything else.
export function hydrateFull(city, base) {
  if (!base) {
    for (const k of GEO_KEYS) city[k] = toGeometry(city[k])
  } else {
    for (const k of GEO_KEYS) city[k] = base[k]
    city.majorRoads = base.majorRoads
    city.triToRoad = base.triToRoad
  }
  city.buildingTiles = city.buildingTiles.map((t) => toBuildingGeometry(t))
  city.loading = false
  return city
}

function cleanRing(pts) {
  const r = pts.slice()
  if (r.length > 2 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop()
  return r
}
const UP = [0, 1, 0]

function addFlat(B, ring, y) {
  const r = cleanRing(ring)
  if (r.length < 3) return
  const tris = THREE.ShapeUtils.triangulateShape(r.map((p) => new THREE.Vector2(p[0], p[1])), [])
  for (const [i, j, k] of tris) tri(B, [r[i][0], y, r[i][1]], [r[j][0], y, r[j][1]], [r[k][0], y, r[k][1]], UP)
}

// Perpendicular (left) normals per vertex of a polyline
function normals(pts) {
  const n = pts.length, out = []
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)]
    let dx = b[0] - a[0], dz = b[1] - a[1]
    const len = Math.hypot(dx, dz) || 1
    out.push([dz / len, -dx / len])
  }
  return out
}
function offsetLine(pts, off) {
  const N = normals(pts)
  return pts.map((p, i) => [p[0] + N[i][0] * off, p[1] + N[i][1] * off])
}

// y may be one number or an array with a height per polyline vertex (flyover ramps)
const yAt = (y, i) => (typeof y === 'number' ? y : y[i])
const addY = (y, base) => (typeof y === 'number' ? y + base : y.map((v) => v + base))

// Ribbon along a polyline; returns vertices written
function addRibbon(B, pts, w, y, color) {
  const n = pts.length
  if (n < 2) return 0
  const N = normals(pts), h = w / 2
  const start = B.n
  for (let i = 0; i < n - 1; i++) {
    const y0 = yAt(y, i), y1 = yAt(y, i + 1)
    const L0 = [pts[i][0] + N[i][0] * h, y0, pts[i][1] + N[i][1] * h]
    const R0 = [pts[i][0] - N[i][0] * h, y0, pts[i][1] - N[i][1] * h]
    const L1 = [pts[i + 1][0] + N[i + 1][0] * h, y1, pts[i + 1][1] + N[i + 1][1] * h]
    const R1 = [pts[i + 1][0] - N[i + 1][0] * h, y1, pts[i + 1][1] - N[i + 1][1] * h]
    tri(B, L0, R0, R1, UP, color)
    tri(B, L0, R1, L1, UP, color)
  }
  return (B.n - start) / 3
}

// Raised box strip along a polyline (road median / divider)
function addCurb(B, pts, w, y0, h, color) {
  addRibbon(B, pts, w, addY(y0, h), color)
  const L = offsetLine(pts, w / 2), R = offsetLine(pts, -w / 2)
  for (const side of [L, R]) {
    for (let i = 0; i < side.length - 1; i++) {
      const a = side[i], b = side[i + 1]
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1
      const out = side === L ? [dz / len, 0, -dx / len] : [-dz / len, 0, dx / len]
      const ya = yAt(y0, i), yb = yAt(y0, i + 1)
      tri(B, [a[0], ya, a[1]], [b[0], yb, b[1]], [b[0], yb + h, b[1]], out, color)
      tri(B, [a[0], ya, a[1]], [b[0], yb + h, b[1]], [a[0], ya + h, a[1]], out, color)
    }
  }
}

// Dashed line at lateral offset
function addDashes(B, pts, cum, off, dash, gap, width, y, color) {
  if (LITE) return // phones: no lane dashes (16 MB of tiny triangles)
  const total = cum[cum.length - 1]
  const N = normals(pts)
  let seg = 0
  const at = (s) => {
    while (seg < cum.length - 2 && cum[seg + 1] < s) seg++
    const a = pts[seg], b = pts[seg + 1], f = (s - cum[seg]) / (cum[seg + 1] - cum[seg] || 1)
    const nx = N[seg][0], nz = N[seg][1]
    hy = yAt(y, seg) + (yAt(y, seg + 1) - yAt(y, seg)) * f
    return [a[0] + (b[0] - a[0]) * f + nx * off, a[1] + (b[1] - a[1]) * f + nz * off]
  }
  let hy = 0
  seg = 0
  for (let s = 6; s + dash < total - 6; s += dash + gap) {
    const p = at(s), yp = hy, q = at(s + dash)
    addRibbon(B, [p, q], width, [yp, hy], color)
  }
}

const BUILDING_TONES = ['#e9e0cf', '#e3d6bd', '#f1ece2', '#d8ccb6', '#e6ddcd', '#d2c2a6', '#eee0c8', '#c9c0b2', '#d9c7a8', '#efe9df', '#c7b9a0', '#e2d2b8']
  .map((c) => new THREE.Color(c))
const PAINTED = ['#e8b9a0', '#cfe0d8', '#f0d9a0', '#c8d6e5', '#e9c7c7'].map((c) => new THREE.Color(c))

function ringArea(r) {
  let a = 0
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}

const ROOF_GREY = new THREE.Color('#b9b4aa')
function isConvex(r) {
  let sign = 0
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], c = r[(i + 2) % r.length]
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
    if (cr !== 0) {
      if (sign && Math.sign(cr) !== sign) return false
      sign = Math.sign(cr)
    }
  }
  return true
}
const fan = (n) => Array.from({ length: n - 2 }, (_, i) => [0, i + 1, i + 2])

export const PARAPET = 0.9
// A building: outer walls up to h (the top of the parapet), a terrace roof PARAPET lower,
// the parapet's inner face, and a stair cabin ("mumty") on bigger roofs. Every vertex
// carries facade data [u along the wall, wall length, h, style + random] for the shader,
// which draws floors, windows, balconies, shops and weathering from it.
// Returns the main roof's vertex range so the app can recolour it from satellite imagery.
function addBuilding(B, ring, h, color, style, seed) {
  const r = cleanRing(ring)
  if (r.length < 3) return
  const ccw = ringArea(r) > 0
  const para = Math.min(PARAPET, h * 0.2)
  const hr = h - para
  const sv = style + seed * 0.999
  let longest = 0, ldir = [1, 0]
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length]
    const dx = b[0] - a[0], dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 0.01) continue
    if (len > longest) (longest = len), (ldir = [dx / len, dz / len])
    const out = ccw ? [dz / len, 0, -dx / len] : [-dz / len, 0, dx / len]
    const inn = [-out[0], 0, -out[2]]
    const ext = (x, z) => [((x - a[0]) * dx + (z - a[1]) * dz) / len, len, h, sv]
    tri(B, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h, b[1]], out, color)
    B.extLast(ext)
    tri(B, [a[0], 0, a[1]], [b[0], h, b[1]], [a[0], h, a[1]], out, color)
    B.extLast(ext)
    if (LITE) continue // phones: no inner parapet faces
    tri(B, [a[0], hr, a[1]], [b[0], hr, b[1]], [b[0], h, b[1]], inn, color)
    B.extLast(ext)
    tri(B, [a[0], hr, a[1]], [b[0], h, b[1]], [a[0], h, a[1]], inn, color)
    B.extLast(ext)
  }
  const roofExt = () => [0, 0, h, sv]
  const roof = color.clone().lerp(ROOF_GREY, 0.55)
  const start = B.n / 3
  const tris = r.length <= 5 && isConvex(r) ? fan(r.length) : THREE.ShapeUtils.triangulateShape(r.map((p) => new THREE.Vector2(p[0], p[1])), [])
  for (const [i, j, k] of tris) {
    tri(B, [r[i][0], hr, r[i][1]], [r[j][0], hr, r[j][1]], [r[k][0], hr, r[k][1]], UP, roof)
    B.extLast(roofExt)
  }
  const range = [start, B.n / 3 - start]

  // stair cabin over the staircase on terraces of 2+ storey buildings
  const area = Math.abs(ringArea(r))
  if (!LITE && area > 70 && h > 7 && seed < 0.6) {
    const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cz = r.reduce((s, p) => s + p[1], 0) / r.length
    const [ux, uz] = ldir, vx = -uz, vz = ux
    const hw = 1.4, hd = 1.7, ch = 2.6
    const ox = cx + ux * (seed - 0.3) * 4, oz = cz + uz * (seed - 0.3) * 4
    const C = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([a, b]) => [ox + ux * a + vx * b, oz + uz * a + vz * b])
    if (C.every(([x, z]) => pointInRing(x, z, r))) {
      const cab = color.clone().lerp(ROOF_GREY, 0.3)
      const noWin = () => [0, 0, h + 50, sv] // wall length 0: plain wall, no windows
      for (let i = 0; i < 4; i++) {
        const a = C[i], b = C[(i + 1) % 4]
        const mx = (a[0] + b[0]) / 2 - ox, mz = (a[1] + b[1]) / 2 - oz
        const L = Math.hypot(mx, mz)
        const out = [mx / L, 0, mz / L]
        tri(B, [a[0], hr, a[1]], [b[0], hr, b[1]], [b[0], hr + ch, b[1]], out, cab)
        B.extLast(noWin)
        tri(B, [a[0], hr, a[1]], [b[0], hr + ch, b[1]], [a[0], hr + ch, a[1]], out, cab)
        B.extLast(noWin)
      }
      for (const [i, j, k] of [[0, 1, 2], [0, 2, 3]]) {
        tri(B, [C[i][0], hr + ch, C[i][1]], [C[j][0], hr + ch, C[j][1]], [C[k][0], hr + ch, C[k][1]], UP, roof)
        B.extLast(noWin)
      }
    }
  }
  return range
}

// Stone plinth filling a temple's footprint; returns where the temple model stands: the
// centre of the footprint's box along its longest side, a size that fits, and a rotation.
function addPlinth(B, ring, h, color) {
  const r = cleanRing(ring)
  const ccw = ringArea(r) > 0
  const plain = () => [0, -1, h + 50, 0] // wall length -1: no windows, no satellite roof
  let longest = 0, ux = 1, uz = 0
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length]
    const dx = b[0] - a[0], dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 0.01) continue
    if (len > longest) (longest = len), (ux = dx / len), (uz = dz / len)
    const out = ccw ? [dz / len, 0, -dx / len] : [-dz / len, 0, dx / len]
    tri(B, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h, b[1]], out, color)
    B.extLast(plain)
    tri(B, [a[0], 0, a[1]], [b[0], h, b[1]], [a[0], h, a[1]], out, color)
    B.extLast(plain)
  }
  const tris = r.length <= 5 && isConvex(r) ? fan(r.length) : THREE.ShapeUtils.triangulateShape(r.map((p) => new THREE.Vector2(p[0], p[1])), [])
  for (const [i, j, k] of tris) {
    tri(B, [r[i][0], h, r[i][1]], [r[j][0], h, r[j][1]], [r[k][0], h, r[k][1]], UP, color)
    B.extLast(plain)
  }
  // oriented box: u along the longest side, v across
  const vx = -uz, vz = ux
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
  for (const [x, z] of r) {
    const u = x * ux + z * uz, v = x * vx + z * vz
    ;(u0 = Math.min(u0, u)), (u1 = Math.max(u1, u)), (v0 = Math.min(v0, v)), (v1 = Math.max(v1, v))
  }
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2
  // models are about 1.2 wide and 1.4 long at size 1, long side along their z
  const size = Math.min(32, Math.max(3.5, Math.min((v1 - v0) / 1.25, (u1 - u0) / 1.45)))
  return { cx: um * ux + vm * vx, cz: um * uz + vm * vz, size, rot: Math.atan2(ux, uz) }
}

function buildingHeight(b, i, area) {
  // measured height (Open Buildings 2.5D or OSM): snap to whole 3.2 m floors plus the parapet
  if (b.h) return Math.max(1, Math.round((b.h - PARAPET) / 3.2)) * 3.2 + PARAPET
  const r = hash01(i * 7 + 3)
  const lv = (n) => n * 3.2 + PARAPET
  if (!b.kind) {
    // footprint-only buildings (Microsoft / Google): Rajkot pattern of 1-3 storey homes,
    // mid-rise blocks on bigger plots, and tall apartment towers on the largest ones
    if (area > 900) return lv(6 + Math.floor(r * 9))
    if (area > 350) return lv(3 + Math.floor(r * 5))
    if (area > 120) return lv(2 + Math.floor(r * 2))
    return lv(1 + Math.floor(r * 2))
  }
  if (b.kind === 'apartments' || b.kind === 'commercial' || b.kind === 'hospital' || b.kind === 'office') return lv(4 + Math.floor(r * 9))
  if (b.kind === 'house' || b.kind === 'hut' || b.kind === 'shed' || b.kind === 'garage' || b.kind === 'roof') return lv(1 + Math.floor(r * 2))
  if (r > 0.94) return lv(8 + Math.floor(hash01(i * 13) * 10)) // occasional towers
  return lv(1 + Math.floor(r * 4))
}

function pointInRing(x, z, r) {
  let inside = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

// Spatial grid of building footprints to keep trees off rooftops
// Uniform grid of road centre-line segments with their half widths, for "is this point on a carriageway?"
function makeRoadGrid(cell = 40) {
  const map = new Map()
  const segs = []
  return {
    add(pts, half) {
      for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1], [bx, bz] = pts[i]
        const id = segs.length
        segs.push([ax, az, bx, bz, half])
        const x0 = Math.floor((Math.min(ax, bx) - half) / cell), x1 = Math.floor((Math.max(ax, bx) + half) / cell)
        const z0 = Math.floor((Math.min(az, bz) - half) / cell), z1 = Math.floor((Math.max(az, bz) + half) / cell)
        for (let cx = x0; cx <= x1; cx++)
          for (let cz = z0; cz <= z1; cz++) {
            const k = cx * 100003 + cz
            let l = map.get(k)
            if (!l) map.set(k, (l = []))
            l.push(id)
          }
      }
    },
    onRoad(x, z, margin) {
      const l = map.get(Math.floor(x / cell) * 100003 + Math.floor(z / cell))
      if (!l) return false
      for (const id of l) {
        const [ax, az, bx, bz, half] = segs[id]
        const dx = bx - ax, dz = bz - az
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
        const ex = ax + dx * t - x, ez = az + dz * t - z
        const r = half + margin
        if (ex * ex + ez * ez < r * r) return true
      }
      return false
    },
  }
}

function resample(pts, step) {
  const out = [pts[0]]
  let carry = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i]
    const l = Math.hypot(bx - ax, bz - az)
    let d = step - carry
    while (d <= l) {
      out.push([ax + ((bx - ax) * d) / l, az + ((bz - az) * d) / l])
      d += step
    }
    carry = l - (d - step)
  }
  return out
}

// ---------- flyovers
// A bridge counts as a flyover when it crosses a road or railway, or its name says so.
// River bridges stay at ground level. Decks are DECK_H metres up (x layer) and ramp down
// over the connecting approach roads.
const DECK_H = 7
const RAMP = 170
const FLY_NAME = /flyover|over ?bridge|\bROB\b/i
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

function segCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0
}
function makeLineIndex(lines, cell = 100) {
  const map = new Map()
  lines.forEach((pts, li) => {
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i]
      for (let cx = Math.floor(Math.min(ax, bx) / cell); cx <= Math.floor(Math.max(ax, bx) / cell); cx++)
        for (let cz = Math.floor(Math.min(az, bz) / cell); cz <= Math.floor(Math.max(az, bz) / cell); cz++) {
          const k = cx * 100003 + cz
          let l = map.get(k)
          if (!l) map.set(k, (l = []))
          l.push(li, i)
        }
    }
  })
  return (pts) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]
      for (let cx = Math.floor(Math.min(a[0], b[0]) / cell); cx <= Math.floor(Math.max(a[0], b[0]) / cell); cx++)
        for (let cz = Math.floor(Math.min(a[1], b[1]) / cell); cz <= Math.floor(Math.max(a[1], b[1]) / cell); cz++) {
          const l = map.get(cx * 100003 + cz)
          if (!l) continue
          for (let j = 0; j < l.length; j += 2) {
            const q = lines[l[j]]
            if (segCross(a, b, q[l[j + 1] - 1], q[l[j + 1]])) return true
          }
        }
    }
    return false
  }
}

// Height above ground for every vertex of every road that is on or leads up to a flyover.
// Returns Map(roadIndex -> Float32Array).
function computeElevation(data) {
  const roads = data.roads
  const lenOf = (pts) => pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0)
  const ground = roads.filter((r) => !r.bridge && r.type !== 'service').map((r) => r.pts)
  const crossesRoad = makeLineIndex(ground)
  const crossesRail = makeLineIndex((data.rails || []).filter((r) => !r.bridge).map((r) => r.pts))
  const crossesWater = makeLineIndex([...(data.rivers || []), ...(data.water || [])])
  const fly = new Set()
  roads.forEach((r, i) => {
    if (!r.bridge || (r.layer ?? 1) < 1) return
    const len = lenOf(r.pts)
    if (FLY_NAME.test(r.name || '') || crossesRoad(r.pts) || crossesRail(r.pts) || (len > 250 && !crossesWater(r.pts))) fly.add(i)
  })
  const H = new Map()
  const hOf = (i) => {
    let h = H.get(i)
    if (!h) H.set(i, (h = new Float32Array(roads[i].pts.length)))
    return h
  }
  const key = (p) => p[0] + ',' + p[1]
  const nodes = new Map() // vertex -> [[road, vertex], ...]
  roads.forEach((r, ri) =>
    r.pts.forEach((p, vi) => {
      const k = key(p)
      let l = nodes.get(k)
      if (!l) nodes.set(k, (l = []))
      l.push([ri, vi])
    }),
  )
  // follow a chain of approach roads away from a deck end, up to RAMP metres
  const chainFrom = (ri, vi) => {
    const chain = []
    let len = 0, cur = ri, at = vi
    for (let guard = 0; guard < 8 && len < RAMP; guard++) {
      const pts = roads[cur].pts
      const fwd = at === 0
      if (!fwd && at !== pts.length - 1) break // joins in the middle of a road: not an approach
      chain.push([cur, fwd])
      len += lenOf(pts)
      const far = pts[fwd ? pts.length - 1 : 0]
      const next = (nodes.get(key(far)) || []).filter(([r2]) => r2 !== cur && !fly.has(r2))
      if (next.length !== 1 || chain.some(([c]) => c === next[0][0])) break // junction or dead end
      ;[cur, at] = next[0]
    }
    return { chain, len }
  }
  for (const fi of fly) {
    const r = roads[fi]
    const deck = DECK_H * Math.max(1, r.layer ?? 1)
    const hf = hOf(fi)
    hf.fill(deck)
    for (const end of [0, r.pts.length - 1]) {
      const links = (nodes.get(key(r.pts[end])) || []).filter(([r2]) => r2 !== fi)
      if (links.some(([r2]) => fly.has(r2))) continue // the deck continues
      const approaches = links.map(([r2, v2]) => chainFrom(r2, v2)).filter((c) => c.chain.length)
      if (!approaches.length) {
        // no approach road: ramp down inside the deck itself
        const pts = r.pts, n = pts.length
        let d = 0
        const L = Math.min(RAMP, lenOf(pts) / 2)
        for (let k = 0; k < n; k++) {
          const i = end === 0 ? k : n - 1 - k
          if (k) d += Math.hypot(pts[i][0] - pts[end === 0 ? i - 1 : i + 1][0], pts[i][1] - pts[end === 0 ? i - 1 : i + 1][1])
          hf[i] = Math.min(hf[i], deck * smooth(d / L))
        }
        continue
      }
      for (const { chain, len } of approaches) {
        const L = Math.min(RAMP, len)
        let d = 0
        for (const [ci, fwd] of chain) {
          const pts = roads[ci].pts, n = pts.length, h = hOf(ci)
          for (let k = 0; k < n; k++) {
            const i = fwd ? k : n - 1 - k
            if (k) d += Math.hypot(pts[i][0] - pts[fwd ? i - 1 : i + 1][0], pts[i][1] - pts[fwd ? i - 1 : i + 1][1])
            h[i] = Math.max(h[i], deck * (1 - smooth(d / L)))
          }
        }
      }
    }
  }
  for (const [i, h] of H) if (!h.some((v) => v > 0.05)) H.delete(i)
  return { H, fly }
}

// Concrete deck: side walls with parapets (solid down to the ground on low ramps), the
// slab underside, and pillars with pier caps where the deck is high.
const C_SLAB = new THREE.Color('#cfc9bd'), C_PARAPET = new THREE.Color('#e2ddd2'), C_PILLAR = new THREE.Color('#bcb5a8')
function addDeck(B, pts, w, h, yTop, onGround) {
  const n = pts.length
  const N = normals(pts)
  const half = w / 2 + 0.3
  const lift = (i) => h[i] > 0.6
  for (let i = 0; i < n - 1; i++) {
    if (!lift(i) && !lift(i + 1)) continue
    const t0 = yTop + h[i], t1 = yTop + h[i + 1]
    const b0 = h[i] < 3.5 ? 0 : t0 - 1.4, b1 = h[i + 1] < 3.5 ? 0 : t1 - 1.4
    for (const side of [1, -1]) {
      const o = half * side
      const a = [pts[i][0] + N[i][0] * o, pts[i][1] + N[i][1] * o]
      const b = [pts[i + 1][0] + N[i + 1][0] * o, pts[i + 1][1] + N[i + 1][1] * o]
      const out = [N[i][0] * side, 0, N[i][1] * side]
      const inn = [-out[0], 0, -out[2]]
      // outer face: slab edge + parapet
      tri(B, [a[0], b0, a[1]], [b[0], b1, b[1]], [b[0], t1 + 0.9, b[1]], out, C_SLAB)
      tri(B, [a[0], b0, a[1]], [b[0], t1 + 0.9, b[1]], [a[0], t0 + 0.9, a[1]], out, C_SLAB)
      // parapet inner face and top
      const ai = [a[0] - N[i][0] * 0.25 * side, a[1] - N[i][1] * 0.25 * side]
      const bi = [b[0] - N[i + 1][0] * 0.25 * side, b[1] - N[i + 1][1] * 0.25 * side]
      tri(B, [ai[0], t0, ai[1]], [bi[0], t1, bi[1]], [bi[0], t1 + 0.9, bi[1]], inn, C_PARAPET)
      tri(B, [ai[0], t0, ai[1]], [bi[0], t1 + 0.9, bi[1]], [ai[0], t0 + 0.9, ai[1]], inn, C_PARAPET)
      tri(B, [a[0], t0 + 0.9, a[1]], [b[0], t1 + 0.9, b[1]], [bi[0], t1 + 0.9, bi[1]], UP, C_PARAPET)
      tri(B, [a[0], t0 + 0.9, a[1]], [bi[0], t1 + 0.9, bi[1]], [ai[0], t0 + 0.9, ai[1]], UP, C_PARAPET)
    }
  }
  // underside of the slab where it is off the ground
  const under = h.map((v) => (v < 3.5 ? -1 : yTop + v - 1.4))
  for (let i = 0; i < n - 1; i++) {
    if (under[i] < 0 || under[i + 1] < 0) continue
    const L0 = [pts[i][0] + N[i][0] * half, under[i], pts[i][1] + N[i][1] * half], R0 = [pts[i][0] - N[i][0] * half, under[i], pts[i][1] - N[i][1] * half]
    const L1 = [pts[i + 1][0] + N[i + 1][0] * half, under[i + 1], pts[i + 1][1] + N[i + 1][1] * half], R1 = [pts[i + 1][0] - N[i + 1][0] * half, under[i + 1], pts[i + 1][1] - N[i + 1][1] * half]
    tri(B, L0, R0, R1, [0, -1, 0], C_SLAB)
    tri(B, L0, R1, L1, [0, -1, 0], C_SLAB)
  }
  // pillars every ~32 m, skipped where they would stand on a road below
  let next = 16, d = 0
  for (let i = 0; i < n - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1]
    const seg = Math.hypot(bx - ax, bz - az)
    while (next <= d + seg) {
      const f = (next - d) / (seg || 1)
      const x = ax + (bx - ax) * f, z = az + (bz - az) * f, hh = h[i] + (h[i + 1] - h[i]) * f
      next += 32
      if (hh < 4 || onGround(x, z)) continue
      const ux = (bx - ax) / (seg || 1), uz = (bz - az) / (seg || 1)
      const top = yTop + hh - 1.4
      addBox(B, x, z, ux, uz, 1.0, Math.min(1.1, w * 0.18), 0, top - 0.8, C_PILLAR) // column
      addBox(B, x, z, ux, uz, 1.3, w * 0.42, top - 0.8, top, C_PILLAR) // pier cap across the deck
    }
    d += seg
  }
}
// Oriented box: half length `hl` along (ux, uz), half width `hw` across, from y0 to y1
function addBox(B, x, z, ux, uz, hl, hw, y0, y1, color) {
  const vx = -uz, vz = ux
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + ux * hl * a + vx * hw * b, z + uz * hl * a + vz * hw * b])
  for (let i = 0; i < 4; i++) {
    const p = c[i], q = c[(i + 1) % 4]
    const mx = (p[0] + q[0]) / 2 - x, mz = (p[1] + q[1]) / 2 - z
    const out = [mx, 0, mz]
    tri(B, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], out, color)
    tri(B, [p[0], y0, p[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], out, color)
  }
  tri(B, [c[0][0], y1, c[0][1]], [c[1][0], y1, c[1][1]], [c[2][0], y1, c[2][1]], UP, color)
  tri(B, [c[0][0], y1, c[0][1]], [c[2][0], y1, c[2][1]], [c[3][0], y1, c[3][1]], UP, color)
}

// Split a polyline into runs where the road is at ground level (for footpaths and trees)
function groundRuns(pts, h) {
  if (!h) return [pts]
  const runs = []
  let run = []
  for (let i = 0; i < pts.length; i++) {
    if (h[i] < 0.3) run.push(pts[i])
    else {
      if (run.length > 1) runs.push(run)
      run = []
    }
  }
  if (run.length > 1) runs.push(run)
  return runs
}
const cumOf = (pts) => pts.reduce((a, p, i) => (a.push(i ? a[i - 1] + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), a), [])

// ---------- public transport
// Trace a bus route along the major-road graph through waypoints (Dijkstra), preferring
// roads whose name matches `prefer` and avoiding raised flyover decks.
function traceRoute(roads, waypoints, prefer) {
  const key = (p) => p[0] + ',' + p[1]
  const id = new Map(), P = [], Hh = [], adj = []
  const vid = (p, h) => {
    const k = key(p)
    let i = id.get(k)
    if (i === undefined) id.set(k, (i = P.length)), P.push(p), Hh.push(h), adj.push([])
    return i
  }
  for (const r of roads) {
    const mult = (prefer.test(r.name || '') ? 0.5 : 1) * (r.h && Math.max(...r.h) > 2 ? 6 : 1)
    for (let i = 1; i < r.pts.length; i++) {
      const a = vid(r.pts[i - 1], r.h ? r.h[i - 1] : 0), b = vid(r.pts[i], r.h ? r.h[i] : 0)
      const w = Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]) * mult
      adj[a].push(b, w)
      adj[b].push(a, w)
    }
  }
  const nearest = ([x, z]) => {
    let best = -1, bd = Infinity
    for (let i = 0; i < P.length; i++) {
      if (Hh[i] > 0.3) continue
      const d = (P[i][0] - x) ** 2 + (P[i][1] - z) ** 2
      if (d < bd) (bd = d), (best = i)
    }
    return best
  }
  const path = (from, to) => {
    const dist = new Float64Array(P.length).fill(Infinity), prev = new Int32Array(P.length).fill(-1)
    const heap = [[0, from]]
    dist[from] = 0
    const push = (e) => {
      heap.push(e)
      let i = heap.length - 1
      while (i > 0) {
        const p = (i - 1) >> 1
        if (heap[p][0] <= heap[i][0]) break
        ;[heap[p], heap[i]] = [heap[i], heap[p]]
        i = p
      }
    }
    const pop = () => {
      const top = heap[0], last = heap.pop()
      if (heap.length) {
        heap[0] = last
        let i = 0
        for (;;) {
          const l = 2 * i + 1, r = l + 1
          let m = i
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i], heap[m]]
          i = m
        }
      }
      return top
    }
    while (heap.length) {
      const [d, u] = pop()
      if (u === to) break
      if (d > dist[u]) continue
      const e = adj[u]
      for (let j = 0; j < e.length; j += 2) {
        const nd = d + e[j + 1]
        if (nd < dist[e[j]]) (dist[e[j]] = nd), (prev[e[j]] = u), push([nd, e[j]])
      }
    }
    const out = []
    for (let u = to; u !== -1; u = prev[u]) out.push(u)
    return out.reverse()
  }
  const ids = waypoints.map(nearest)
  const seq = [ids[0]]
  for (let i = 1; i < ids.length; i++) seq.push(...path(ids[i - 1], ids[i]).slice(1))
  return { pts: seq.map((i) => P[i]), h: seq.map((i) => Hh[i]), stopVertex: ids }
}

function makeBlocker(buildings, cell = 40) {
  const grid = new Map()
  buildings.forEach((b, i) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
    for (const [x, z] of b.pts) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (z0 = Math.min(z0, z)), (z1 = Math.max(z1, z))
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++)
      for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
        const k = gx * 100003 + gz
        if (!grid.has(k)) grid.set(k, [])
        grid.get(k).push(i)
      }
  })
  const blocked = (x, z, pad = 2) => {
    const list = grid.get(Math.floor(x / cell) * 100003 + Math.floor(z / cell))
    if (!list) return false
    for (const i of list) {
      const r = buildings[i].pts
      if (pointInRing(x, z, r) || pointInRing(x + pad, z, r) || pointInRing(x - pad, z, r) || pointInRing(x, z + pad, r) || pointInRing(x, z - pad, r)) return true
    }
    return false
  }
  // index of the building containing (x, z), or -1
  blocked.find = (x, z) => {
    const list = grid.get(Math.floor(x / cell) * 100003 + Math.floor(z / cell))
    if (list) for (const i of list) if (pointInRing(x, z, buildings[i].pts)) return i
    return -1
  }
  return blocked
}

// Phone build: lighter buildings, buildings only within LITE_RADIUS of the centre, fewer
// trees and no lane dashes. Set per build from data.lite.
let LITE = false
const LITE_RADIUS = 4500
export function buildCity(data) {
  LITE = !!data.lite
  const rand = rng(1234)
  const asphalt = new THREE.Color('#45474c')

  // ---------- roads
  const minor = buf(), major = buf(), foot = buf(), marks = buf(), median = buf(), overlay = buf()
  const majorRoads = []
  const white = new THREE.Color('#e9e7e1'), yellow = new THREE.Color('#e0b53a')
  const paver = new THREE.Color('#a8a196'), divider = new THREE.Color('#c9c4ba')
  const trees = []
  const walkways = []
  const footCandidates = []
  const roadGrid = makeRoadGrid()
  const groundGrid = makeRoadGrid() // roads at ground level (pillars must not stand on them)
  const elevGrid = makeRoadGrid() // raised roads (no trees underneath)
  const blocked = makeBlocker(data.buildings)
  const { H: elev } = computeElevation(data)
  const deck = buf()
  const decks = []

  for (const [ri, r] of data.roads.entries()) {
    const st = ROAD_STYLE[r.type] || { w: 4 }
    // measured width (scripts/measure_road_widths.py) or the usual width for the road type
    const w = r.w || st.w + (r.lanes > 2 ? (r.lanes - 2) * 1.5 : 0)
    const cum = [0]
    for (let i = 1; i < r.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]))
    const len = cum[cum.length - 1]
    if (len < 1) continue
    roadGrid.add(r.pts, w / 2)
    const h = elev.get(ri) // per-vertex height above ground, only for flyovers and their ramps
    if (h) elevGrid.add(r.pts, w / 2 + 2.5), decks.push([r.pts, w, h, st.major ? Y.major : Y.minor])
    else groundGrid.add(r.pts, w / 2)
    const lift = (y) => (h ? Array.from(h, (v) => v + y) : y)
    const runs = groundRuns(r.pts, h)

    if (st.major) {
      const link = r.type.endsWith('_link')
      const twoWay = !r.oneway
      const hasMedian = twoWay && !link && w >= 11
      const lanesPerDir = r.oneway ? Math.max(1, Math.round(w / 3.5)) : Math.max(1, Math.floor((w / 2 - (hasMedian ? 0.6 : 0)) / 3.4))
      for (const run of runs) addRibbon(foot, run, w + 6, Y.footpath, paver) // no footpath up on a flyover
      addRibbon(major, r.pts, w, lift(Y.major), asphalt)
      const vStart = overlay.n / 3
      const vCount = addRibbon(overlay, r.pts, w * 0.92, lift(Y.overlay), new THREE.Color('#888'))
      // markings
      addRibbon(marks, offsetLine(r.pts, w / 2 - 0.5), 0.2, lift(Y.marking), white)
      addRibbon(marks, offsetLine(r.pts, -(w / 2 - 0.5)), 0.2, lift(Y.marking), white)
      if (hasMedian) addCurb(median, r.pts, 1.2, lift(Y.median), 0.35, divider)
      else if (twoWay) addDashes(marks, r.pts, cum, 0, 3, 5, 0.18, lift(Y.marking), yellow)
      const half = r.oneway ? w : w / 2 - (hasMedian ? 0.6 : 0)
      const lw = half / lanesPerDir
      for (let k = 1; k < lanesPerDir; k++) {
        const o = (hasMedian ? 0.6 : 0) + k * lw
        if (r.oneway) addDashes(marks, r.pts, cum, -w / 2 + k * lw, 3, 6, 0.15, lift(Y.marking), white)
        else {
          addDashes(marks, r.pts, cum, o, 3, 6, 0.15, lift(Y.marking), white)
          addDashes(marks, r.pts, cum, -o, 3, 6, 0.15, lift(Y.marking), white)
        }
      }
      for (const run of runs) {
        const rc = cumOf(run)
        if (!link && rc[rc.length - 1] > 40) footCandidates.push({ pts: run, off: w / 2 + 1.5, sides: r.oneway ? [1] : [1, -1] })
        // avenue trees (neem / gulmohar) along the footpath
        // a one-way half of a divided road only has a footpath on its left (outer) side
        if (!link) plantAlong(run, rc, w / 2 + 3, 20, 0.75, r.oneway ? [1] : [1, -1])
      }
      majorRoads.push({ id: r.id, name: r.name, type: r.type, oneway: r.oneway, w, pts: r.pts, cum, len, vStart, vCount, lanesPerDir, hasMedian, h: h || null })
    } else {
      addRibbon(minor, r.pts, w, lift(Y.minor), r.type === 'service' ? new THREE.Color('#55565a') : new THREE.Color('#4b4d52'))
      if (r.type === 'residential' || r.type === 'unclassified') for (const run of runs) plantAlong(run, cumOf(run), w / 2 + 2, 28, 0.3)
    }
  }

  // flyover decks, pillars kept off the roads below
  for (const [pts, w, h, y] of decks) addDeck(deck, pts, w, h, y, (x, z) => groundGrid.onRoad(x, z, 1.2))
  // nothing grows under a flyover deck
  for (let i = trees.length - 4; i >= 0; i -= 4) if (elevGrid.onRoad(trees[i], trees[i + 1], 0)) trees.splice(i, 4)

  // railway lines: ballast bed with two steel rails (below road level, so level crossings show the road)
  const ballast = new THREE.Color('#8b8378'), steel = new THREE.Color('#6d6f73')
  for (const rail of data.rails || []) {
    if (rail.pts.length < 2) continue
    addRibbon(marks, rail.pts, 3.4, 0.4, ballast)
    for (const o of [0.72, -0.72]) addRibbon(marks, offsetLine(rail.pts, o), 0.12, 0.46, steel)
  }

  // ---------- BRTS corridor and bus stops
  const transit = buf()
  let brts = null
  if (data.brts && majorRoads.length) {
    const wp = data.brts.waypoints.map((w) => fromLatLon(data.center, w.lat, w.lon))
    const route = traceRoute(majorRoads, wp, /ring/i)
    if (route.pts.length > 1) {
      const pts = resample(route.pts, 4)
      const cum = cumOf(pts)
      // height along the route (it may climb a railway overbridge)
      const rc = cumOf(route.pts)
      const hs = cum.map((d) => {
        let i = 1
        while (i < rc.length - 1 && rc[i] < d) i++
        const f = (d - rc[i - 1]) / (rc[i] - rc[i - 1] || 1)
        return route.h[i - 1] + (route.h[i] - route.h[i - 1]) * Math.min(1, Math.max(0, f))
      })
      const red = new THREE.Color(data.brts.colour), glass = new THREE.Color('#7fb3d5'), concrete = new THREE.Color('#d6d0c4')
      for (const o of [3.2, -3.2]) addRibbon(transit, offsetLine(pts, o), 3.2, hs.map((h) => h + Y.marking - 0.012), red) // red bus lanes
      const stations = []
      data.brts.waypoints.forEach((w, i) => {
        if (!w.station) return
        // distance along the route of the waypoint's nearest vertex
        const p = wp[i]
        let bi = 0, bd = Infinity
        for (let k = 0; k < pts.length; k++) {
          const d = (pts[k][0] - p[0]) ** 2 + (pts[k][1] - p[1]) ** 2
          if (d < bd) (bd = d), (bi = k)
        }
        stations.push({ name: w.name, s: cum[bi] })
        // median station: raised platform with a blue glass canopy, between the two bus lanes
        const a = pts[Math.max(0, bi - 3)], b = pts[Math.min(pts.length - 1, bi + 3)]
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L
        const [x, z] = pts[bi]
        const y = hs[bi] + Y.major
        // addBox takes half lengths
        addBox(transit, x, z, ux, uz, 11, 1.3, hs[bi], y + 0.9, concrete)
        for (const t of [-9, -3, 3, 9]) addBox(transit, x + ux * t, z + uz * t, ux, uz, 0.12, 0.12, y + 0.9, y + 3.4, concrete)
        addBox(transit, x, z, ux, uz, 11.5, 1.6, y + 3.4, y + 3.6, glass)
      })
      brts = { name: data.brts.name, colour: data.brts.colour, pts: new Float32Array(pts.flat()), h: new Float32Array(hs), cum: new Float32Array(cum), len: cum[cum.length - 1], stations }
    }
  }
  // city bus stops: small shelters; bus stations: big canopies
  const stopRoof = new THREE.Color('#e67e22'), post = new THREE.Color('#5d6d7e')
  for (const st of data.transit?.stops || []) {
    if (st.kind === 'brts') continue // drawn as median stations above
    const [x, z] = st.p
    if (st.kind === 'station') {
      addBox(transit, x, z, 1, 0, 14, 7, 5.5, 5.9, stopRoof)
      for (const [a, c] of [[-12, -5], [12, -5], [-12, 5], [12, 5]]) addBox(transit, x + a, z + c, 1, 0, 0.25, 0.25, 0, 5.5, post)
    } else {
      addBox(transit, x, z, 1, 0, 2.2, 0.9, 2.5, 2.65, stopRoof)
      for (const a of [-1.9, 1.9]) addBox(transit, x + a, z - 0.6, 1, 0, 0.06, 0.06, 0, 2.5, post)
    }
  }

  // People only walk where the footpath is really footpath: sample each side every 2.5 m and keep
  // stretches that no carriageway (this road, a crossing street, a parallel road) or building covers.
  for (const f of footCandidates) {
    for (const side of f.sides) {
      const line = resample(offsetLine(f.pts, f.off * side), 2.5)
      let run = []
      const flush = () => {
        if (run.length >= 8) {
          const cum = [0]
          for (let i = 1; i < run.length; i++) cum.push(cum[i - 1] + Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]))
          walkways.push({ pts: run, cum, len: cum[cum.length - 1], off: 0, kind: 'footpath' })
        }
        run = []
      }
      for (const p of line) {
        if (roadGrid.onRoad(p[0], p[1], 0.7) || blocked(p[0], p[1])) flush()
        else run.push(p)
      }
      flush()
    }
  }

  function plantAlong(pts, cum, off, step, prob, sides = [1, -1]) {
    const total = cum[cum.length - 1]
    if (total < 30) return
    let seg = 0
    for (let s = 12; s < total - 12; s += step) {
      while (seg < cum.length - 2 && cum[seg + 1] < s) seg++
      const a = pts[seg], b = pts[seg + 1]
      const f = (s - cum[seg]) / (cum[seg + 1] - cum[seg] || 1)
      let dx = b[0] - a[0], dz = b[1] - a[1]
      const l = Math.hypot(dx, dz) || 1
      dx /= l; dz /= l
      for (const side of sides) {
        if (rand() > prob) continue
        const x = a[0] + (b[0] - a[0]) * f + dz * off * side
        const z = a[1] + (b[1] - a[1]) * f - dx * off * side
        if (!blocked(x, z)) trees.push(x, z, 0.8 + rand() * 0.6, rand())
      }
    }
  }

  // park trees + walking loops just inside each park edge
  for (const ring of data.parks) {
    const r = cleanRing(ring)
    if (r.length < 3) continue
    {
      const ccw = ringArea(r) > 0
      const loop = offsetLine([...r, r[0]], ccw ? 4 : -4)
      const cum = [0]
      for (let i = 1; i < loop.length; i++) cum.push(cum[i - 1] + Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]))
      if (cum[cum.length - 1] > 200) walkways.push({ pts: loop, cum, len: cum[cum.length - 1], off: 0, kind: 'park', loop: true })
    }
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
    for (const [x, z] of r) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (z0 = Math.min(z0, z)), (z1 = Math.max(z1, z))
    const area = Math.abs(ringArea(r))
    const n = Math.min(600, Math.floor(area / 260))
    for (let k = 0; k < n * 2 && k < 1500; k++) {
      const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0)
      if (pointInRing(x, z, r) && !blocked(x, z)) trees.push(x, z, 0.9 + rand() * 0.8, rand())
    }
  }
  const MAX_TREES = 30000
  const treeArr = new Float32Array(trees.slice(0, MAX_TREES * 4))

  const triToRoad = new Int32Array(overlay.n / 9)
  majorRoads.forEach((r, idx) => {
    for (let t = r.vStart / 3; t < (r.vStart + r.vCount) / 3; t++) triToRoad[t] = idx
  })

  // ---------- buildings in 600 m tiles: the GPU skips off-screen ones and the app reveals them
  // nearest-first (lazy loading). Rooftop water tanks and temples remember their tile.
  const TILE = 600
  const bTiles = new Map() // key -> { idx, B, x0, x1, z0, z1 }
  const tileOf = (x, z) => {
    const k = Math.floor(x / TILE) + ',' + Math.floor(z / TILE)
    let t = bTiles.get(k)
    if (!t) bTiles.set(k, (t = { idx: bTiles.size, B: buf(), roofs: [], x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity }))
    return t
  }
  const bTile = new Int32Array(data.buildings.length).fill(-1)
  const tanks = []
  const tankTile = []
  const bH = new Float32Array(data.buildings.length)
  const bA = new Float32Array(data.buildings.length)
  // ---------- places of worship. A low building at a temple / mosque / church point IS that
  // place: it is replaced by the model, standing on the ground on a plinth that fills the
  // footprint. Points inside tall or very large buildings (trust offices, prayer halls in
  // apartment blocks) get nothing on the roof. Points with no building get a small shrine.
  const FAITH = [
    [/hindu|jain|buddhist|temple|mandir|derasar|swaminarayan|ashram/i, 0],
    [/muslim|mosque|masjid|dargah/i, 1],
    [/christian|catholic|church/i, 2],
    [/sikh|gurdwara/i, 3],
  ]
  const faithOf = (txt) => {
    for (const [re, t] of FAITH) if (re.test(txt)) return t
    return -1
  }
  const worshipSrc = [
    ...data.places.filter((p) => p.kind === 'place_of_worship').map((p) => ({ p: p.p, t: Math.max(0, faithOf(p.name || '')), osm: true })),
    ...(data.businesses || []).filter((p) => /place of worship|religious organization/.test(p.cat)).map((p) => ({ p: p.p, t: faithOf(p.cat + ' ' + p.name) })),
  ].filter((w) => w.t >= 0)
  const templeOf = new Map() // building index -> faith
  const shrines = []
  {
    const taken = []
    for (const w of worshipSrc) {
      const [x, z] = w.p
      if (taken.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < 25)) continue
      taken.push([x, z])
      const bi = blocked.find(x, z)
      if (bi >= 0) {
        if (templeOf.has(bi)) continue
        const b = data.buildings[bi]
        const area = Math.abs(ringArea(cleanRing(b.pts)))
        const h = buildingHeight(b, bi, area)
        if (area < 12 || h > 14 || area > (w.osm ? 6000 : 1200)) continue
        templeOf.set(bi, w.t)
      } else if (!roadGrid.onRoad(x, z, 1.5)) shrines.push([x, z, w.t])
    }
  }
  const worship = []
  const worshipTile = []
  const templeStone = new THREE.Color('#ddd2bd')

  data.buildings.forEach((b, i) => {
    const area0 = Math.abs(ringArea(cleanRing(b.pts)))
    if (area0 < 8) return
    if (templeOf.has(i)) {
      const T = tileOf(b.pts[0][0], b.pts[0][1])
      bTile[i] = T.idx
      for (const [x, z] of b.pts) (T.x0 = Math.min(T.x0, x)), (T.x1 = Math.max(T.x1, x)), (T.z0 = Math.min(T.z0, z)), (T.z1 = Math.max(T.z1, z))
      const f = addPlinth(T.B, b.pts, 0.8, templeStone)
      worship.push(f.cx, 0.8, f.cz, f.size, templeOf.get(i), f.rot)
      worshipTile.push(T.idx)
      return
    }
    const h = buildingHeight(b, i, area0)
    bA[i] = area0
    const tone = hash01(i * 3 + 1) < 0.12 ? PAINTED[Math.floor(hash01(i * 5) * PAINTED.length)] : BUILDING_TONES[Math.floor(hash01(i) * BUILDING_TONES.length)]
    const T = tileOf(b.pts[0][0], b.pts[0][1])
    bTile[i] = T.idx
    for (const [x, z] of b.pts) (T.x0 = Math.min(T.x0, x)), (T.x1 = Math.max(T.x1, x)), (T.z0 = Math.min(T.z0, z)), (T.z1 = Math.max(T.z1, z))
    // facade style: 0 apartments (windows, balconies), 1 commercial (ribbon glazing), 2 old house
    const k = b.kind
    let style = 0
    if (k === 'commercial' || k === 'office' || k === 'retail' || k === 'industrial' || k === 'hospital') style = 1
    else if (h < 8.5) style = 2
    else if (h > 25 && hash01(i * 29 + 5) < 0.3) style = 1
    const roofRange = addBuilding(T.B, b.pts, h, tone, style, hash01(i * 31 + 7))
    const hr = h - Math.min(PARAPET, h * 0.2)
    bH[i] = hr
    if (roofRange && roofRange[1]) {
      // centre and a sampling radius for reading the roof colour off satellite imagery
      const rr = cleanRing(b.pts)
      const cx = rr.reduce((a, p) => a + p[0], 0) / rr.length, cz = rr.reduce((a, p) => a + p[1], 0) / rr.length
      T.roofs.push(cx, cz, Math.sqrt(area0) * 0.22, roofRange[0], roofRange[1])
    }
    const r = cleanRing(b.pts)
    const area = Math.abs(ringArea(r))
    if (area > 45 && hash01(i * 11) < 0.45) {
      const c = r.reduce((a, p) => [a[0] + p[0] / r.length, a[1] + p[1] / r.length], [0, 0])
      if (!pointInRing(c[0], c[1], r)) return
      const n = area > 300 ? 1 + Math.floor(hash01(i * 17) * 2) : 1
      for (let k = 0; k < n; k++) {
        const ox = (hash01(i * 19 + k) - 0.5) * Math.min(6, Math.sqrt(area) * 0.4)
        const oz = (hash01(i * 23 + k) - 0.5) * Math.min(6, Math.sqrt(area) * 0.4)
        if (pointInRing(c[0] + ox, c[1] + oz, r)) tanks.push(c[0] + ox, hr, c[1] + oz), tankTile.push(T.idx)
      }
    }
  })

  for (const [x, z, t] of shrines) worship.push(x, 0, z, 5, t, hash01(Math.round(x * 7 + z)) * 6.28), worshipTile.push(-1)

  // ---------- water, rivers, parks
  const water = buf()
  data.water.forEach((ring) => addFlat(water, ring, Y.water))
  data.rivers.forEach((line) => addRibbon(water, line, 24, Y.river))
  const park = buf()
  data.parks.forEach((ring) => addFlat(park, ring, Y.park))

  // ---------- search index: roads (longest piece per name) + OSM places
  const roadIdx = new Map()
  for (const r of data.roads) {
    if (!r.name) continue
    const L = r.pts.length
    const prev = roadIdx.get(r.name)
    if (!prev || prev.n < L) roadIdx.set(r.name, { n: L, p: r.pts[Math.floor(L / 2)] })
  }
  const searchIndex = [
    ...[...roadIdx.entries()].map(([name, v]) => ({ name, kind: 'Road', p: v.p })),
    ...data.places.filter((p) => p.name).map((p) => ({ name: p.name, kind: p.kind ? p.kind.replace('_', ' ') : 'Place', p: p.p })),
    ...(data.transit?.stops || []).filter((p) => p.name).map((p) => ({ name: p.name, kind: p.kind === 'brts' ? 'BRTS station' : p.kind === 'station' ? 'Bus station' : 'Bus stop', p: p.p })),
    ...(data.businesses || []).map((p) => ({ name: p.name, kind: p.cat, addr: p.addr, p: p.p })),
  ]
  for (const it of searchIndex) it.hay = (it.name + ' ' + (it.addr || '') + ' ' + (it.kind || '')).toLowerCase()

  const b = data.bbox
  const R = 6378137
  const sizeX = ((b.east - b.west) * Math.PI) / 180 * R * Math.cos((data.center.lat * Math.PI) / 180)
  const sizeZ = ((b.north - b.south) * Math.PI) / 180 * R

  return {
    center: data.center,
    bbox: data.bbox,
    size: [sizeX, sizeZ],
    majorRoads,
    triToRoad,
    majorGeo: makeGeo(major),
    overlayGeo: makeGeo(overlay),
    footGeo: makeGeo(foot),
    markGeo: makeGeo(marks),
    medianGeo: makeGeo(median),
    deckGeo: makeGeo(deck),
    transitGeo: makeGeo(transit),
    brts,
    minorGeo: makeGeo(minor),
    buildingTiles: [...bTiles.values()].map((t) => makeGeo(t.B)),
    // per tile: centre x, centre z, radius
    tileInfo: new Float32Array([...bTiles.values()].flatMap((t) => [(t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2, Math.hypot(t.x1 - t.x0, t.z1 - t.z0) / 2])),
    tankTile: new Int32Array(tankTile),
    // per building tile: [cx, cz, radius, roofStart, roofCount] per building
    roofInfo: [...bTiles.values()].map((t) => new Float32Array(t.roofs)),
    worshipTile: new Int32Array(worshipTile),
    waterGeo: makeGeo(water),
    parkGeo: makeGeo(park),
    trees: treeArr,
    tanks: new Float32Array(tanks),
    worship: new Float32Array(worship),
    walkways,
    searchIndex,
    buildingCount: data.buildings.length,
    release: data.release,
    heights: data.heights || null,
  }
}

// local metres <-> lat/lon
export function toLatLon(center, x, z) {
  const R = 6378137
  const k = Math.cos((center.lat * Math.PI) / 180)
  return { lat: center.lat - (z / R) * (180 / Math.PI), lon: center.lon + (x / (R * k)) * (180 / Math.PI) }
}
export function fromLatLon(center, lat, lon) {
  const R = 6378137
  const k = Math.cos((center.lat * Math.PI) / 180)
  return [((lon - center.lon) * Math.PI) / 180 * R * k, -((lat - center.lat) * Math.PI) / 180 * R]
}

const C_FREE = new THREE.Color('#2ecc71')
const C_SLOW = new THREE.Color('#f5a524')
const C_JAM = new THREE.Color('#e5383b')
const C_STOP = new THREE.Color('#8a0f14')
export function congestionColor(c, out = new THREE.Color()) {
  if (c < 0.35) return out.copy(C_FREE).lerp(C_SLOW, c / 0.35)
  if (c < 0.65) return out.copy(C_SLOW).lerp(C_JAM, (c - 0.35) / 0.3)
  return out.copy(C_JAM).lerp(C_STOP, Math.min(1, (c - 0.65) / 0.35))
}
