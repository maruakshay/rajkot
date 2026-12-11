// Downloads real Rajkot map data from OpenStreetMap (Overpass API) and converts
// it to a compact JSON in local metres, centred on the city centre.
// Run: npm run fetch-data
import { writeFileSync, mkdirSync } from 'node:fs'

// Central Rajkot: Race Course, Jubilee, Yagnik Rd, Kalawad Rd, Aji/Lalpari lakes edge
export const BBOX = { south: 22.255, west: 70.72, north: 22.345, east: 70.865 }
export const CENTER = { lat: 22.2984, lon: 70.7964 } // near Race Course

const b = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`
const query = `
[out:json][timeout:180];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](${b});
  way["building"](${b});
  way["railway"="rail"](${b});
  way["highway"~"^(busway|bus_guideway)$"](${b});
  node["highway"="bus_stop"](${b});
  node["amenity"="bus_station"](${b});
  way["amenity"="bus_station"](${b});
  way["natural"="water"](${b});
  way["water"](${b});
  way["waterway"~"^(river|stream|canal)$"](${b});
  way["leisure"~"^(park|garden|pitch|stadium)$"](${b});
  way["landuse"~"^(grass|recreation_ground|forest|meadow)$"](${b});
  node["name"]["amenity"~"^(hospital|college|university|bus_station|cinema|place_of_worship)$"](${b});
  node["name"]["tourism"](${b});
  node["name"]["railway"="station"](${b});
  way["name"]["tourism"](${b});
  way["name"]["leisure"="stadium"](${b});
);
out geom tags;
`

const R = 6378137
const k = Math.cos((CENTER.lat * Math.PI) / 180)
const proj = (lat, lon) => [
  +(((lon - CENTER.lon) * Math.PI) / 180 * R * k).toFixed(1),
  +(-((lat - CENTER.lat) * Math.PI) / 180 * R).toFixed(1), // z points south
]

const endpoints = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]

async function run() {
  let json
  for (const url of endpoints) {
    try {
      console.log('Querying', url)
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'rajkot-3d-city/1.0' },
      })
      if (!res.ok) throw new Error(res.status + ' ' + (await res.text()).slice(0, 200))
      json = await res.json()
      break
    } catch (e) {
      console.warn('Failed:', e.message)
    }
  }
  if (!json) throw new Error('All Overpass endpoints failed')

  const out = { center: CENTER, bbox: BBOX, roads: [], rails: [], buildings: [], water: [], rivers: [], parks: [], places: [], transit: { stops: [], guideways: [] } }
  for (const el of json.elements) {
    const t = el.tags || {}
    // public transport: BRTS / city bus stops and bus stations
    const stopKind = t.highway === 'bus_stop' ? (/BRTS/i.test(t.name || '') ? 'brts' : 'bus') : t.amenity === 'bus_station' ? 'station' : null
    if (stopKind) {
      const p = el.type === 'node' ? proj(el.lat, el.lon) : el.geometry ? (() => { const q = el.geometry.map((g) => proj(g.lat, g.lon)); return q.reduce((a, v) => [a[0] + v[0] / q.length, a[1] + v[1] / q.length], [0, 0]).map((v) => +v.toFixed(1)) })() : null
      if (p) out.transit.stops.push({ name: t['name:en'] || t.name || null, kind: /BRTS/i.test(t.name || '') ? 'brts' : stopKind, p })
      if (el.type === 'node') continue
    }
    if (t.highway === 'busway' || t.highway === 'bus_guideway') {
      if (el.geometry) out.transit.guideways.push(el.geometry.map((g) => proj(g.lat, g.lon)))
      continue
    }
    if (el.type === 'node') {
      out.places.push({ name: t['name:en'] || t.name, kind: t.amenity || t.tourism || t.railway, p: proj(el.lat, el.lon) })
      continue
    }
    if (!el.geometry) continue
    const pts = el.geometry.map((g) => proj(g.lat, g.lon))
    if (t.highway) {
      const road = { id: el.id, type: t.highway, name: t['name:en'] || t.name || null, lanes: +t.lanes || 0, oneway: t.oneway === 'yes', pts }
      // flyovers and bridges: the app raises bridge decks that cross roads or railways
      if (t.bridge && t.bridge !== 'no') road.bridge = 1
      if (t.layer && +t.layer) road.layer = +t.layer
      // mapped carriageway width in metres (scripts/measure_road_widths.py prefers it)
      if (t.width && parseFloat(t.width) > 1) road.wTag = parseFloat(t.width)
      out.roads.push(road)
    } else if (t.railway === 'rail') {
      out.rails.push({ pts, bridge: t.bridge && t.bridge !== 'no' ? 1 : 0 })
    } else if (t.building) {
      let h = parseFloat(t.height)
      if (!h && t['building:levels']) h = parseFloat(t['building:levels']) * 3.2
      out.buildings.push({ h: h || 0, kind: t.building, pts })
    } else if (t.waterway) {
      out.rivers.push(pts)
    } else if (t.natural === 'water' || t.water) {
      out.water.push(pts)
    } else if (t.leisure || t.landuse) {
      out.parks.push(pts)
    }
    if (t.name && (t.tourism || t.leisure === 'stadium')) {
      const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0])
      out.places.push({ name: t['name:en'] || t.name, kind: t.tourism || 'stadium', p: c.map((v) => +v.toFixed(1)) })
    }
  }
  mkdirSync('public/data', { recursive: true })
  writeFileSync('public/data/rajkot.json', JSON.stringify(out))
  console.log(`stops ${out.transit.stops.length}, guideways ${out.transit.guideways.length}, roads ${out.roads.length} (${out.roads.filter((r) => r.bridge).length} bridges), rails ${out.rails.length}, buildings ${out.buildings.length}, water ${out.water.length}, rivers ${out.rivers.length}, parks ${out.parks.length}, places ${out.places.length}`)
}
run()
