import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

// Lazy loading of the city: building tiles (600 m) rise out of the ground nearest-first,
// a few per frame, and only once they come within range of the camera. Rooftop tanks and
// temples wait for their building to finish rising, so nothing ever floats above a roof.
const PER_FRAME = 3 // tiles started per frame
const RISE_S = 0.8 // seconds for a tile to rise

export function useReveal(city) {
  return useMemo(() => {
    const n = city.buildingTiles.length
    return { n, info: city.tileInfo, grow: new Float32Array(n), start: new Float64Array(n).fill(-1), version: 0, pending: n }
  }, [city])
}

const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)

export function Buildings({ tiles, material, reveal }) {
  const refs = useRef([])
  const order = useRef({ list: [], at: -1 })

  useFrame(({ camera, controls, scene, clock }) => {
    const R = reveal
    if (!R.n) return
    const now = clock.elapsedTime
    const target = controls?.target ?? camera.position
    const fogFar = scene.fog?.far ?? 12000

    // start the nearest waiting tiles that are within range of what the camera looks at
    if (R.pending > 0) {
      if (now - order.current.at > 0.4) {
        const list = []
        for (let i = 0; i < R.n; i++) if (R.start[i] < 0) list.push(i)
        const d = (i) => Math.hypot(R.info[i * 3] - target.x, R.info[i * 3 + 1] - target.z)
        list.sort((a, b) => d(a) - d(b))
        order.current = { list, at: now }
      }
      const range = Math.max(2500, camera.position.distanceTo(target) * 2.5)
      let started = 0
      const list = order.current.list
      while (list.length && started < PER_FRAME) {
        const i = list[0]
        if (R.start[i] >= 0) { list.shift(); continue }
        if (Math.hypot(R.info[i * 3] - target.x, R.info[i * 3 + 1] - target.z) - R.info[i * 3 + 2] > range) break
        list.shift()
        R.start[i] = now
        R.pending--
        started++
      }
    }

    let changed = false
    for (let i = 0; i < R.n; i++) {
      const mesh = refs.current[i]
      if (!mesh) continue
      if (R.start[i] >= 0 && R.grow[i] < 1) {
        R.grow[i] = ease((now - R.start[i]) / RISE_S)
        changed = true
      }
      const g = R.grow[i]
      mesh.scale.y = Math.max(g, 0.001)
      // hide tiles that have not risen yet, and those lost in the fog
      const far = camera.position.distanceTo(_v.set(R.info[i * 3], 0, R.info[i * 3 + 1])) - R.info[i * 3 + 2] > fogFar
      mesh.visible = g > 0 && !far
    }
    if (changed) R.version++
  })

  return tiles.map((g, i) => <mesh key={i} ref={(el) => (refs.current[i] = el)} geometry={g} material={material} castShadow receiveShadow />)
}
const _v = new THREE.Vector3()

// Black plastic water tanks on terraces, grouped by building tile; a tile's tanks appear
// once its buildings have fully risen.
export function RoofTanks({ data, tile, reveal, maxDist = 1800 }) {
  const geo = useMemo(() => new THREE.CylinderGeometry(0.75, 0.75, 1.4, 7).translate(0, 0.7, 0), [])
  const material = useMemo(() => new THREE.MeshStandardMaterial({ color: '#1a1a1a', roughness: 0.6 }), [])
  const groups = useMemo(() => {
    const m = new Map()
    for (let i = 0; i < tile.length; i++) {
      if (!m.has(tile[i])) m.set(tile[i], [])
      m.get(tile[i]).push(i)
    }
    return [...m.entries()]
  }, [tile])
  const refs = useRef([])
  useEffect(() => {
    const o = new THREE.Object3D()
    groups.forEach(([, idx], g) => {
      const mesh = refs.current[g]
      if (!mesh) return
      idx.forEach((i, j) => {
        o.position.set(data[i * 3], data[i * 3 + 1], data[i * 3 + 2])
        o.updateMatrix()
        mesh.setMatrixAt(j, o.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    })
  }, [groups, data])
  useFrame(({ camera }) => {
    groups.forEach(([t], g) => {
      const mesh = refs.current[g]
      if (!mesh?.boundingSphere) return
      mesh.visible = (t < 0 || reveal.grow[t] >= 1) && camera.position.distanceTo(mesh.boundingSphere.center) - mesh.boundingSphere.radius < maxDist
    })
  })
  return groups.map(([, idx], g) => <instancedMesh key={g} ref={(el) => (refs.current[g] = el)} args={[geo, material, idx.length]} visible={false} receiveShadow />)
}
