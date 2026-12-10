// Builds the whole city off the main thread: download, parse, triangulate, then
// transfer the typed arrays back without copying.
import { buildCity, transferList } from './geometry.js'

self.onmessage = async ({ data: { base } }) => {
  try {
    const say = (msg) => self.postMessage({ progress: msg })
    say('Downloading Rajkot map…')
    const [osm, ov] = await Promise.all([
      fetch(`${base}data/rajkot.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('Run `npm run fetch-data` first')))),
      fetch(`${base}data/overture.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
    if (ov) {
      osm.buildings = ov.buildings.map((a) => {
        const pts = []
        for (let i = 2; i < a.length; i += 2) pts.push([a[i], a[i + 1]])
        return { h: a[0], kind: a[1], pts }
      })
      osm.businesses = ov.places
      osm.release = ov.release
    }
    say(`Building ${osm.buildings.length.toLocaleString('en-IN')} buildings…`)
    const t0 = performance.now()
    const city = buildCity(osm)
    city.buildMs = Math.round(performance.now() - t0)
    self.postMessage({ city }, transferList(city))
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
