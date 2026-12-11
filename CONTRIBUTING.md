# Contributing to Rajkot 3D · Live

Thank you for helping make Rajkot 3D better. Contributions of every size are welcome: a fix to one temple position, a new sight, a faster shader or a whole new feature.

If you know Rajkot well, your local knowledge is valuable even if you don't write code. Open an issue to say that a place is wrong or missing.

## Ways to contribute

- **Fix the map.** Report a wrong or missing temple, sight, road or building with the "Wrong or missing place" issue form.
- **Add a sight.** Add an entry to `src/sights.js` (see below).
- **Report a bug.** Use the "Bug report" form. Include your browser, device and a screenshot.
- **Suggest a feature.** Use the "Feature request" form, or start a discussion first for big ideas.
- **Improve the code.** Pick an open issue, especially those labelled `good first issue` or `help wanted`.

## Set up the project

You need Node.js 20 or newer (CI uses Node 22).

```bash
git clone https://github.com/maruakshay/rajkot.git
cd rajkot
npm install
npm run dev
```

Open http://localhost:5173. The first load builds about 115,000 buildings in a Web Worker, so it takes a few seconds.

### Live traffic (optional)

Without a key, the app simulates Rajkot traffic for the current IST time. For real-time traffic and house-level address search:

1. Get a free key at https://developer.tomtom.com.
2. Copy `.env.example` to `.env.local` and set `VITE_TOMTOM_KEY`.

`.env.local` is git-ignored. **Never commit a key**, and never paste one into an issue, a pull request or a screenshot.

## Project structure

```
public/data/            Map data used by the app (generated, see "Map data")
  rajkot.json           OSM roads, water, rivers, parks, named places
  overture.json         Overture buildings and places (compact format)
scripts/
  fetch-osm.mjs         npm run fetch-data: downloads OSM data via Overpass
  fetch_overture.py     downloads Overture buildings/places with DuckDB
  fetch_heights.py      adds 3D-GloBFP building heights to overture.json
  align_buildings.py    lines building footprints up with the OSM roads
  measure_road_widths.py  road widths from the gaps between buildings
src/
  App.jsx               Loads the city in a Web Worker, holds app state
  Overlay.jsx           Panels: mood, controls, search, sights, legend
  Search.jsx            Local search + TomTom typeahead + Nominatim
  traffic.js            Live TomTom traffic and the IST traffic model
  sights.js             "Best of Rajkot" list
  transitConfig.js      BRTS route waypoints and stations
  city/
    worker.js           Fetches the data and calls buildCity off the main thread
    geometry.js         Builds roads, footpaths, buildings, trees, places of worship
    Scene.jsx           three.js scene: lights, sky, meshes, post-processing
    materials.js        Shader patches (windows, night lights, asphalt, water)
    Vehicles.jsx        Traffic simulation (lanes, signals, IDM car-following)
    Pedestrians.jsx     People on footpaths and in parks
    Worship.jsx         Temple, mosque, church and gurdwara models
    Transit.jsx         BRTS buses
    Satellite.jsx       Esri imagery tiles and roof colours
    Reveal.jsx          Lazy loading: buildings rise nearest-first; roof tanks
    Props.jsx           Trees, sun light, camera fly-to, depth range
    Sights.jsx, Birds.jsx
```

Coordinates: `geometry.js` projects latitude and longitude to local metres around Race Course (x east, z south). Use `fromLatLon` and `toLatLon` to convert.

## Common changes

### Add or fix a sight

Add an object to `SIGHTS` in `src/sights.js`:

```js
{
  name: 'Your place',
  lat: 22.30000, lon: 70.80000, tag: 'Heritage',
  blurb: 'One or two sentences on why it is worth a visit.',
},
```

Take coordinates from OpenStreetMap: right-click the place, then "Show address". Add `approx: true` if you are not sure of the exact spot.

### Fix the BRTS route or add stations

Edit `src/transitConfig.js`. Each waypoint has a name, `lat` and `lon`. The app traces the route along the roads between waypoints. Add `station: true` for a real BRTS station. Better still, map the stations in OpenStreetMap as `highway=bus_stop` with "BRTS" in the name, then refresh the data.

### Fix a temple or other place of worship

Places of worship come from OpenStreetMap and Overture data, so the best fix is upstream. In OpenStreetMap, tag the place as `amenity=place_of_worship` and give it a `name`, then refresh the data.

The app picks the model from the name and category, using the `FAITH` list in `src/city/geometry.js`. For example, "mandir", "derasar" or "Swaminarayan" gives a temple, and "masjid" or "dargah" gives a mosque. OSM places whose name matches nothing are shown as temples. To recognise a new word, add it to `FAITH`.

### Refresh the map data

- OSM: `npm run fetch-data` writes `public/data/rajkot.json`.
- Overture: install Python 3 and `pip install duckdb`, set `RELEASE` in `scripts/fetch_overture.py` to the newest release from https://docs.overturemaps.org/release/latest/, then run `python3 scripts/fetch_overture.py`.
- Heights: after the Overture step, run `python3 -m venv .venv && .venv/bin/pip install pyshp numpy && .venv/bin/python scripts/fetch_heights.py`, then `.venv/bin/pip install pillow && .venv/bin/python scripts/align_buildings.py`, then `.venv/bin/python scripts/measure_road_widths.py` (run it again after `npm run fetch-data` too). Adding a `width` tag to a road in OpenStreetMap overrides the estimate.

Data refreshes make large diffs. Send them in their own pull request, separate from code changes.

## Coding guidelines

- **Performance comes first.** The city has about 115k buildings and up to 14k vehicles and 6k people. Use `InstancedMesh`, merged geometry and typed arrays. Don't create objects inside `useFrame`.
- Heavy work at load time goes in the worker (`geometry.js` / `worker.js`), not on the main thread.
- Keep the style of the surrounding code: plain JavaScript, React function components, no new dependencies unless they are really needed.
- Shader colours are written in sRGB and converted with `pow(c, 2.2)`. Follow that pattern so colours match.
- Run `npm run lint` and `npm run build` before you push. CI runs both.

### Check your change visually

Any change to the 3D scene needs a quick look in the browser:

- Day and Night (Sky buttons), and Rush hour and Peaceful (Traffic buttons).
- A phone-sized window (the panels fold away below 760 px).
- The browser console has no new errors.

Add before and after screenshots to your pull request.

## Pull requests

1. Fork the repository and create a branch from `main`, for example `fix/temple-mavdi` or `feat/night-markets`.
2. Keep each pull request to one topic.
3. Write clear commit messages in the imperative, for example "Add Lal Pari lake to sights".
4. Fill in the pull request template, with screenshots for visual changes.
5. A maintainer reviews it. Small fixes are often merged within a few days.

By contributing, you agree that your code is released under the project's [MIT License](LICENSE).

## Data and attribution

Map data © OpenStreetMap contributors (ODbL). Buildings and places from Overture Maps Foundation (ODbL and CDLA-Permissive-2.0). Traffic and address search © TomTom. Keep these credits visible in the app if you change the overlay.

Don't copy data from Google Maps or other sources whose licence forbids it. Use OpenStreetMap, Overture or your own local knowledge.

## Code of conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). Be kind and patient. Many contributors are new to open source.
