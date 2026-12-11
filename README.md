# Rajkot 3D · Live

A 3D model of Rajkot built with React, Vite and three.js (react-three-fiber). Roads, buildings, lakes, rivers and parks come from OpenStreetMap.

## Run

```bash
npm install
npm run dev
```

## Live traffic

- Heavy traffic: roads turn red, thousands of vehicles (bikes, auto-rickshaws, cars, buses) queue in stop-and-go jams, and smog hangs over the city.
- Quiet: roads turn green, the streets are almost empty, the air is clear and birds fly over the lakes.
- Real-time data: set `VITE_TOMTOM_KEY` in `.env.local` (git-ignored) to a key from https://developer.tomtom.com. The app samples the 30 main roads every 10 minutes and paints each measured segment onto the matching roads. Without a key, it models Rajkot's usual traffic for the current IST time.
- Note: `VITE_` variables are bundled into the page, so restrict the key to your domain in the TomTom dashboard before deploying.
- The **Live / Rush hour / Peaceful** buttons let you preview each mood.

## Realism

- Vehicles: two-wheelers with riders, auto-rickshaws, cars and city buses, all with head and tail lights. They drive on the left, keep to lanes, follow the car ahead (Intelligent Driver Model) and stop at signals, so jams form real queues.
- City: buildings with windows, floors and shop fronts, lit windows at night, black rooftop water tanks, avenue and park trees, footpaths, medians, lane markings and dry soil ground.
- Flyovers: bridges from OSM that cross a road or railway, or are named "flyover", are raised 7 m (14 m for a second level). Their approach roads ramp up to them, and the decks have parapets and pillars that keep clear of the roads below. Vehicles drive up and over them. Railway lines are drawn too.
- Alignment: the Overture footprints were up to 2.6 m east of the OSM roads in the south of the city (different source images). `scripts/align_buildings.py` measures the offset on a 1 km grid and moves each building by it. This cut the road area covered by buildings by about a third. Run it after the Overture script.
- Road widths: 7,979 roads have a width measured from the satellite-traced buildings beside them. `scripts/measure_road_widths.py` casts rays sideways every 6 m, takes the narrower parts of the wall-to-wall gap and keeps about half of it as carriageway (60% on main roads). Roads named with a width, like "150 Feet Ring Road", or carrying an OSM `width` tag use that. The others keep the usual width for their type. Run it after the building scripts.
- Heights: 100,652 of the 115,019 buildings (87.5%) have a height estimated from satellite data by [3D-GloBFP](https://doi.org/10.5194/essd-16-5357-2024) (2020, CC BY 4.0), rounded to whole floors. `scripts/fetch_heights.py` downloads the Rajkot tile (210 MB, cached in `scripts/cache`) and matches it to the Overture footprints. Run it again after the Overture script. Buildings without a match get a height guessed from their footprint size.
- Buildings: every wall is split into 3.2 m floors and bays that fit its length. Apartments get windows, balcony columns and AC units, commercial blocks get glass bands, old houses get shuttered windows. Street fronts get rolling shutters and shop signs that light up at night. Terraces have parapets and stair cabins, and walls show rain streaks and dirt. All of this is drawn in the shader from per-vertex wall data, so it adds no textures. Windows have frames and concrete sunshades (chajjas), and corner pillars show on the walls.
- Satellite: with `VITE_ARCGIS_KEY` set (a free ArcGIS Location Platform key with the Basemaps privilege), Esri World Imagery covers the ground, getting sharper as you zoom in (up to about 0.5 m per pixel). Roofs near the camera show the actual photo, from a top-down render of the imagery; roofs further out take their colour from it. Turn it off with "Satellite ground and roof colours". Imagery is shown live and never saved, as Esri's terms require. Restrict the key to your domain, because `VITE_` keys are visible in the browser.
- Buses: the BRTS corridor on 150 Feet Ring Road (Madhapar Chowk to Bapa Sitaram Chowk) has red median bus lanes, glass-roofed stations and BRTS buses that stop at each station. City bus stops and bus stations from OSM get shelters and are searchable. The route is traced through waypoints in `src/transitConfig.js`, because OSM maps only a few pieces of it. Rajkot has no metro, and OSM has no city bus route data for Rajkot.
- People: walkers on footpaths along main roads and in parks. Crowds grow in the morning and evening.
- Places of worship: temples (Nagara shikhara, kalash and saffron flag), mosques, churches and a gurdwara, taken from Overture and OSM places. When the place is a low building, the temple replaces it and stands on a stone plinth at ground level, sized and turned to fit the footprint. Places inside tall or large buildings (trust offices, prayer halls in apartment blocks) get nothing on the roof. Places with no building get a small shrine, unless they fall on a road. They are floodlit at night.
- Light: the sun follows the real IST time (or the Day / Sunset / Night presets), with shadows, ambient occlusion, sky reflections, bloom on lights at night, and smog when traffic is heavy.

## Address search

Type to get instant matches from Rajkot's roads, landmarks, sights and about 15,500 shops and businesses (Overture). With a TomTom key, typing also gives house-level addresses. Press Enter to look up any full address with OpenStreetMap Nominatim. The camera then flies to the result and drops a blue pin.

## Map data

- Roads, water, parks and named places: `npm run fetch-data` downloads fresh data from the Overpass API into `public/data/rajkot.json`. Map data © OpenStreetMap contributors.
- Buildings and places: `scripts/fetch_overture.py` reads the Overture Maps release (now 2026-11-18) with DuckDB into `public/data/overture.json`. This gives 115,019 buildings from OSM, Microsoft and Google footprints, and 15,555 places. To update, change `RELEASE` in the script and run it with Python and `duckdb` installed.
- The city is built in a Web Worker (`src/city/worker.js`), so the page stays responsive while it loads. It loads lazily: roads appear first from the small OSM file, then buildings rise nearest-first in 600 m tiles once they come within range. Temples and roof tanks appear when their tile has finished rising.

## Best of Rajkot

`src/sights.js` lists the sights. Pick one in the side panel, or click its pin, to fly the camera there. Sights marked `approx` are not tagged in OSM, so their positions are estimates.

## Phones

Vertex data is stored compactly (26 bytes a vertex: float32 position, int8 normal, uint8 colour, float16 facade data) and building arrays are freed from JavaScript once they are on the GPU. On phones and tablets (`src/quality.js`) the worker builds a lighter city: buildings within 4.5 km of the centre only, no inner parapet faces, stair cabins or lane dashes. Phones also render without shadows or post effects, at a lower resolution, with fewer cars and people, and with satellite imagery off until turned on. If the browser killed the previous load (out of memory), the next load uses an even lighter city (2.5 km). The panels stack at the bottom above the search box and the credits fold into an "i" button.

## Sharing and search

`index.html` has the page title, description, Open Graph and Twitter / X card tags, structured data (schema.org `WebApplication`), the favicon set (`public/favicon.svg`, PNGs, Apple touch icon, `site.webmanifest`) and a 1200x630 share image (`public/og-image.jpg`). Social sites need full links, so the build fills in the site address: on Vercel it uses the production domain automatically, and elsewhere you set `SITE_URL=https://your.domain`. With an address, the build also writes `robots.txt` and `sitemap.xml`.

## Contributing

Contributions are welcome: map fixes, new sights, bug fixes and features. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started. To report a wrong or missing temple or place, use the "Wrong or missing place" issue form. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Code: [MIT](LICENSE). Map data: © OpenStreetMap contributors (ODbL) and Overture Maps Foundation (ODbL, CDLA-Permissive-2.0). Traffic and search: © TomTom.

Built by [Akshay Maru](https://akshaymaru.xyz).

