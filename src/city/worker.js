// Builds the city off the main thread in two steps (lazy loading):
//   1. 'base': roads, water and parks from the small OSM file, so the map shows quickly.
//   2. 'full': all buildings, temples, trees and people once the Overture file arrives.
// Typed arrays are transferred back without copying.
import { buildCity, transferList } from './geometry.js'
import { BRTS } from '../transitConfig.js'

self.onmessage = async ({ data: { base, lite, radius } }) => {
  try {
    const say = (msg) => self.postMessage({ progress: msg })
    say('Downloading Rajkot map…')
    const osmP = fetch(`${base}data/rajkot.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('Run `npm run fetch-data` first'))))
    const ovP = fetch(`${base}data/overture.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)

    const osm = await osmP
    osm.brts = BRTS
    osm.lite = !!lite
    let t0 = performance.now()
    const roads = buildCity({ ...osm, buildings: [], businesses: [] })
    roads.buildMs = Math.round(performance.now() - t0)
    self.postMessage({ city: roads, phase: 'base' }, transferList(roads))

    const ov = await ovP
    if (ov) {
      // phones: only buildings near the centre (the rest is beyond the fog), dropped before
      // they are unpacked so the worker never holds the whole city
      const near = radius ? ov.buildings.filter((a) => Math.hypot(a[2], a[3]) < radius) : ov.buildings
      ov.buildings = null
      osm.buildings = near.map((a) => {
        const pts = []
        for (let i = 2; i < a.length; i += 2) pts.push([a[i], a[i + 1]])
        return { h: a[0], kind: a[1], pts }
      })
      osm.businesses = ov.places
      osm.release = ov.release
      osm.heights = ov.heights || null
    }
    t0 = performance.now()
    const city = buildCity(osm)
    city.buildMs = Math.round(performance.now() - t0)
    self.postMessage({ city, phase: 'full' }, transferList(city))
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
