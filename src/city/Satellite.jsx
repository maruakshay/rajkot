import { useEffect, useMemo, useRef } from 'react'
import { Q } from '../quality.js'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { fromLatLon, toLatLon } from './geometry.js'
import { U } from './materials.js'

// Satellite imagery (Esri World Imagery) on the ground, plus roof colours read from it.
//  - A low-detail layer (zoom 14) covers the whole model area.
//  - A detail layer around the camera target picks its zoom from the camera distance
//    (up to zoom 18, about 0.5 m per pixel) and loads lazily; old tiles are evicted.
//  - Roofs: the imagery around the camera is rendered top-down into a texture (RT_SIZE²) that
//    the building shader drapes over every terrace, so roofs show the real photo.
//  - Further out, when a zoom 16+ tile arrives, every building whose centre lies on it takes its roof
//    colour from the photo (median of five 3x3 samples), so roofs match what is really there.
// Needs VITE_ARCGIS_KEY (ArcGIS Location Platform API key). Imagery is displayed live and
// never stored, as Esri's terms require.
export const ARCGIS_KEY = import.meta.env.VITE_ARCGIS_KEY
const URL_T = (z, x, y) => `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?token=${ARCGIS_KEY}`
const MAX_TILES = Q.satTiles
const BASE_Z = 14
const RT_SIZE = Q.satRT
const SAT_LAYER = 5

// Web Mercator tile maths
const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z
const lat2y = (lat, z) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z
const x2lon = (x, z) => (x / 2 ** z) * 360 - 180
const y2lat = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI

function zoomFor(dist) {
  if (dist < 450) return 18
  if (dist < 1000) return 17
  if (dist < 2200) return 16
  if (dist < 5000) return 15
  return BASE_Z
}

export default function Satellite({ city, enabled }) {
  const group = useRef()
  const gl = useThree((st) => st.gl)
  const scene = useThree((st) => st.scene)
  const S = useMemo(() => ({ tiles: new Map(), last: -1, dirty: true, rect: [0, 0, 0] }), [])
  const rt = useMemo(() => {
    const t = new THREE.WebGLRenderTarget(RT_SIZE, RT_SIZE, { colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
    t.texture.anisotropy = 8
    return t
  }, [])
  const topCam = useMemo(() => {
    const c = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000)
    c.up.set(0, 0, -1) // image up = north = -z
    c.layers.set(SAT_LAYER)
    return c
  }, [])
  useEffect(() => () => {
    rt.dispose()
    U.uSatRect.value.w = 0
  }, [rt])
  const loader = useMemo(() => {
    const l = new THREE.TextureLoader()
    l.setCrossOrigin('anonymous')
    return l
  }, [])
  const canvas = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 256
    return c.getContext('2d', { willReadFrequently: true })
  }, [])

  // per building tile: sampled zoom per building, and the original roof colours to restore
  const roofs = useMemo(
    () => city.roofInfo.map((info) => ({ info, zoom: new Int8Array(info.length / 5), orig: null })),
    [city],
  )
  const { center, bbox } = city

  // put drawn colours back when satellite is switched off
  useEffect(() => {
    if (enabled) return
    roofs.forEach((r, i) => {
      if (!r.orig) return
      const attr = city.buildingTiles[i]?.getAttribute('color')
      if (!attr) return
      attr.array.set(r.orig)
      attr.needsUpdate = true
      r.zoom.fill(0)
    })
  }, [enabled, roofs, city])

  const tileMesh = (z, x, y, yLevel) => {
    const [x0, z0] = fromLatLon(center, y2lat(y, z), x2lon(x, z))
    const [x1, z1] = fromLatLon(center, y2lat(y + 1, z), x2lon(x + 1, z))
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2)
    // after rotateX(-90°) the plane's v=1 edge faces -z (north), which is the image top
    g.translate((x0 + x1) / 2, yLevel, (z0 + z1) / 2)
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: 0, transparent: true, opacity: 0, depthWrite: false })
    // sharper zooms draw over coarser ones without z-fighting
    mat.polygonOffset = true
    mat.polygonOffsetFactor = 0
    mat.polygonOffsetUnits = -1 - (z - BASE_Z)
    const m = new THREE.Mesh(g, mat)
    m.layers.enable(SAT_LAYER)
    m.receiveShadow = true
    m.renderOrder = -1
    return m
  }

  const sampleRoofs = (z, x, y, img) => {
    if (z < 16) return
    canvas.drawImage(img, 0, 0, 256, 256)
    let px
    try {
      px = canvas.getImageData(0, 0, 256, 256).data
    } catch {
      return // tainted canvas (no CORS): show imagery but keep drawn roofs
    }
    const lonL = x2lon(x, z), lonR = x2lon(x + 1, z), latT = y2lat(y, z), latB = y2lat(y + 1, z)
    const [ax, az] = fromLatLon(center, latT, lonL), [bx, bz] = fromLatLon(center, latB, lonR)
    const c = new THREE.Color(), hsl = {}
    const pick = (lx, lz) => {
      const { lat, lon } = toLatLon(center, lx, lz)
      const u = Math.floor((lon2x(lon, z) - x) * 256), v = Math.floor((lat2y(lat, z) - y) * 256)
      let r = 0, g = 0, b = 0, n = 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const uu = u + dx, vv = v + dy
          if (uu < 0 || vv < 0 || uu > 255 || vv > 255) continue
          const o = (vv * 256 + uu) * 4
          r += px[o], g += px[o + 1], b += px[o + 2], n++
        }
      return n ? [r / n, g / n, b / n] : null
    }
    roofs.forEach((R, ti) => {
      const geo = city.buildingTiles[ti]
      if (!geo) return
      const t = city.tileInfo
      // skip building tiles that do not overlap this imagery tile
      if (t[ti * 3] + t[ti * 3 + 2] < ax || t[ti * 3] - t[ti * 3 + 2] > bx || t[ti * 3 + 1] + t[ti * 3 + 2] < az || t[ti * 3 + 1] - t[ti * 3 + 2] > bz) return
      const attr = geo.getAttribute('color')
      const info = R.info
      let changed = false
      for (let k = 0; k < info.length / 5; k++) {
        const cx = info[k * 5], cz = info[k * 5 + 1]
        if (cx < ax || cx >= bx || cz < az || cz >= bz || R.zoom[k] >= z) continue
        const rad = info[k * 5 + 2]
        const s = [pick(cx, cz), pick(cx + rad, cz), pick(cx - rad, cz), pick(cx, cz + rad), pick(cx, cz - rad)].filter(Boolean)
        if (!s.length) continue
        const med = (ch) => s.map((q) => q[ch]).sort((p, q) => p - q)[s.length >> 1]
        c.setRGB(med(0) / 255, med(1) / 255, med(2) / 255, THREE.SRGBColorSpace)
        // tree shade and shadows read nearly black: keep roofs at least mid-dark
        c.getHSL(hsl)
        if (hsl.l < 0.22) c.setHSL(hsl.h, hsl.s * 0.6, 0.22)
        if (!R.orig) R.orig = attr.array.slice()
        const start = info[k * 5 + 3], count = info[k * 5 + 4]
        for (let v = start; v < start + count; v++) attr.setXYZ(v, c.r, c.g, c.b)
        R.zoom[k] = z
        changed = true
      }
      if (changed) attr.needsUpdate = true
    })
  }

  const ensure = (z, x, y, level, now) => {
    const key = z + '/' + x + '/' + y
    let t = S.tiles.get(key)
    if (t) {
      S.tiles.delete(key)
      S.tiles.set(key, t) // most recently used
      t.used = now
      return t
    }
    const mesh = tileMesh(z, x, y, level)
    group.current.add(mesh)
    t = { mesh, used: now, z }
    S.tiles.set(key, t)
    loader.load(URL_T(z, x, y), (tex) => {
      if (!S.tiles.has(key)) return tex.dispose()
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = 8
      mesh.material.map = tex
      mesh.material.needsUpdate = true
      t.flat = new THREE.MeshBasicMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: mesh.material.polygonOffsetUnits })
      S.dirty = true
      sampleRoofs(z, x, y, tex.image)
    })
    return t
  }

  useFrame(({ camera, controls, clock }, dt) => {
    if (!group.current) return
    group.current.visible = !!enabled && !!ARCGIS_KEY
    if (!group.current.visible) {
      U.uSatRect.value.w = 0
      return
    }
    const now = clock.elapsedTime
    // fade tiles in as they load
    for (const t of S.tiles.values()) {
      const m = t.mesh.material
      if (m.map && m.opacity < 1) {
        m.opacity = Math.min(1, m.opacity + dt * 3)
        if (m.opacity >= 1) (m.transparent = false), (m.depthWrite = true), (m.needsUpdate = true)
      }
    }
    if (now - S.last < 0.35) return
    S.last = now
    const target = controls?.target ?? new THREE.Vector3()
    const dist = camera.position.distanceTo(target)

    const tileRange = (z, x0, z0, x1, z1) => {
      const a = toLatLon(center, x0, z0), b = toLatLon(center, x1, z1)
      const lat0 = Math.min(Math.max(a.lat, bbox.south), bbox.north), lat1 = Math.min(Math.max(b.lat, bbox.south), bbox.north)
      const lon0 = Math.min(Math.max(a.lon, bbox.west), bbox.east), lon1 = Math.min(Math.max(b.lon, bbox.west), bbox.east)
      return [Math.floor(lon2x(lon0, z)), Math.floor(lat2y(lat0, z)), Math.floor(lon2x(lon1, z)), Math.floor(lat2y(lat1, z))]
    }
    // whole-area base layer
    {
      const [tx0, ty0, tx1, ty1] = tileRange(BASE_Z, -1e6, -1e6, 1e6, 1e6)
      for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) ensure(BASE_Z, x, y, 0.02, now)
    }
    // detail around the target
    const z = zoomFor(dist)
    if (z > BASE_Z) {
      const R = THREE.MathUtils.clamp(dist * 1.5, 500, 6000)
      const [tx0, ty0, tx1, ty1] = tileRange(z, target.x - R, target.z - R, target.x + R, target.z + R)
      let n = 0
      for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) if (n++ < 80) ensure(z, x, y, 0.06 + (z - BASE_Z) * 0.015, now)
    }
    // show only the current detail zoom (plus the base layer); evict the least recently used
    for (const t of S.tiles.values()) t.mesh.visible = t.z === BASE_Z || (t.z === z && now - t.used < 1)
    while (S.tiles.size > MAX_TILES) {
      const [key, t] = S.tiles.entries().next().value
      if (t.z === BASE_Z) {
        S.tiles.delete(key)
        S.tiles.set(key, t)
        continue
      }
      group.current.remove(t.mesh)
      t.mesh.geometry.dispose()
      t.mesh.material.map?.dispose()
      t.mesh.material.dispose()
      t.flat?.dispose()
      S.tiles.delete(key)
    }

    // roof texture: re-render the imagery top-down when tiles arrived or the view moved
    const size = THREE.MathUtils.clamp(dist * 1.6, 500, 6000)
    const [px, pz, ps] = S.rect
    if (S.dirty || Math.hypot(target.x - px, target.z - pz) > size * 0.15 || Math.abs(size - ps) > ps * 0.3) {
      S.dirty = false
      S.rect = [target.x, target.z, size]
      topCam.left = -size / 2
      topCam.right = size / 2
      topCam.top = size / 2
      topCam.bottom = -size / 2
      topCam.position.set(target.x, 1500, target.z)
      topCam.lookAt(target.x, 0, target.z)
      topCam.updateProjectionMatrix()
      const swapped = []
      for (const t of S.tiles.values()) if (t.flat) swapped.push([t.mesh, t.mesh.material]), (t.mesh.material = t.flat)
      const { background, fog } = scene
      const prevTarget = gl.getRenderTarget(), autoShadow = gl.shadowMap.autoUpdate
      scene.background = null
      scene.fog = null
      gl.shadowMap.autoUpdate = false
      gl.setRenderTarget(rt)
      const clearCol = gl.getClearColor(new THREE.Color()), clearA = gl.getClearAlpha()
      gl.setClearColor(0x000000, 0)
      gl.clear()
      gl.render(scene, topCam)
      gl.setClearColor(clearCol, clearA)
      gl.setRenderTarget(prevTarget)
      gl.shadowMap.autoUpdate = autoShadow
      scene.background = background
      scene.fog = fog
      for (const [mesh, mat] of swapped) mesh.material = mat
      U.uSat.value = rt.texture
      U.uSatRect.value.set(target.x - size / 2, target.z + size / 2, size, 1)
    }
  })

  if (!ARCGIS_KEY) return null
  return <group ref={group} />
}
