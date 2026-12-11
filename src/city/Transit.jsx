import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Y } from './geometry.js'

// BRTS buses running up and down the corridor in their red median lanes, stopping at each
// station and turning round at the ends. India drives on the left.
const SPEED = 11 // m/s cruise
const DWELL = 18 // seconds at a station
const LANE = 3.2

function busGeometry() {
  const part = (g, color) => {
    g = g.toNonIndexed()
    const c = new THREE.Color(color)
    const n = g.attributes.position.count
    const col = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3)
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.deleteAttribute('uv')
    return g
  }
  return mergeGeometries([
    part(new THREE.BoxGeometry(2.55, 2.4, 12).translate(0, 1.6, 0), '#c0392b'), // body
    part(new THREE.BoxGeometry(2.6, 0.85, 11.2).translate(0, 2.25, 0.2), '#1d2733'), // window band
    part(new THREE.BoxGeometry(2.4, 0.35, 5).translate(0, 3.0, -1.5), '#e8e8e8'), // roof AC unit
    part(new THREE.BoxGeometry(2.3, 0.5, 0.1).translate(0, 2.55, 6.02), '#f4d03f'), // route board
    ...[[-1.2, -3.8], [1.2, -3.8], [-1.2, 3.8], [1.2, 3.8]].map(([x, z]) =>
      part(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 10).rotateZ(Math.PI / 2).translate(x, 0.5, z), '#111'),
    ),
  ])
}

export default function BrtsBuses({ brts, visible }) {
  const mesh = useRef()
  const geo = useMemo(busGeometry, [])
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }), [])
  const buses = useMemo(() => {
    if (!brts) return []
    const per = Math.max(2, Math.round(brts.len / 900))
    const out = []
    for (const dir of [1, -1]) for (let i = 0; i < per; i++) out.push({ s: ((i + (dir < 0 ? 0.5 : 0)) / per) * brts.len, dir, wait: 0, last: -1 })
    return out
  }, [brts])
  const o = useMemo(() => new THREE.Object3D(), [])
  useEffect(() => {
    if (mesh.current) mesh.current.count = buses.length
  }, [buses])

  useFrame((_, dtRaw) => {
    if (!brts || !mesh.current || !visible) return
    const dt = Math.min(dtRaw, 0.05)
    const { pts, cum, len, stations } = brts
    for (const b of buses) {
      if (b.wait > 0) b.wait -= dt
      else {
        // next station ahead in the direction of travel
        let next = b.dir > 0 ? len : 0
        for (const st of stations) if (st.s !== b.last && (st.s - b.s) * b.dir > 0 && Math.abs(st.s - b.s) < Math.abs(next - b.s)) next = st.s
        const gap = Math.abs(next - b.s)
        const v = Math.min(SPEED, Math.max(1.5, gap * 0.45))
        const step = Math.min(gap, v * dt)
        b.s += step * b.dir
        if (gap - step < 0.05) {
          b.last = next
          b.wait = next === 0 || next === len ? DWELL * 1.5 : DWELL
          if (next === 0 || next === len) (b.dir = -b.dir), (b.last = -1)
        }
      }
      // place on the path
      let lo = 0, hi = cum.length - 1
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1
        if (cum[m] <= b.s) lo = m
        else hi = m
      }
      const ax = pts[lo * 2], az = pts[lo * 2 + 1], bx = pts[hi * 2], bz = pts[hi * 2 + 1]
      const seg = cum[hi] - cum[lo] || 1
      const f = Math.min(1, Math.max(0, (b.s - cum[lo]) / seg))
      const dx = (bx - ax) / seg, dz = (bz - az) / seg
      const side = LANE * b.dir // left of travel
      const h = brts.h[lo] + (brts.h[hi] - brts.h[lo]) * f
      const pitch = -Math.atan(((brts.h[hi] - brts.h[lo]) / seg) * b.dir)
      o.position.set(ax + (bx - ax) * f + dz * side, Y.major + 0.02 + h, az + (bz - az) * f - dx * side)
      o.rotation.set(pitch, Math.atan2(dx * b.dir, dz * b.dir), 0, 'YXZ')
      o.updateMatrix()
      mesh.current.setMatrixAt(buses.indexOf(b), o.matrix)
    }
    mesh.current.instanceMatrix.needsUpdate = true
  })

  if (!brts) return null
  return <instancedMesh ref={mesh} args={[geo, material, Math.max(1, buses.length)]} visible={visible} frustumCulled={false} castShadow />
}
