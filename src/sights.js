// The best things to see in Rajkot. Positions marked `approx` are not tagged in
// OpenStreetMap and are placed from general knowledge, so they may be off by a block or two.
export const SIGHTS = [
  {
    name: 'Watson Museum',
    lat: 22.30024, lon: 70.80192, tag: 'Museum',
    blurb: 'Colonial-era museum inside Jubilee Garden with Indus Valley finds, royal Saurashtra artefacts and a marble Queen Victoria.',
  },
  {
    name: 'Kaba Gandhi No Delo',
    lat: 22.29701, lon: 70.80496, tag: 'Heritage',
    blurb: "Gandhiji's ancestral home where he spent his childhood; now a small museum of photos and letters.",
  },
  {
    name: 'Mahatma Gandhi Museum',
    lat: 22.29835, lon: 70.80205, tag: 'Museum',
    blurb: 'Inside the old Alfred High School where Gandhi studied: a modern gallery on his life.',
  },
  {
    name: 'Race Course & Lake',
    lat: 22.29993, lon: 70.78991, tag: 'Leisure',
    blurb: 'The green heart of Rajkot: evening walks, the ring road, Bal Bhavan, Fun World and street food.',
  },
  {
    name: 'Madhavrao Scindia Cricket Ground',
    lat: 22.30198, lon: 70.78898, tag: 'Sports',
    blurb: 'Historic Race Course cricket ground, home of Saurashtra cricket for decades.',
  },
  {
    name: 'Atal Sarovar',
    lat: 22.32004, lon: 70.73131, tag: 'Lake',
    blurb: 'New smart-city lakefront: promenade, Ferris wheel, musical fountain and sunset views.',
  },
  {
    name: 'Ishwariya Park',
    lat: 22.3405, lon: 70.73, tag: 'Park', approx: true,
    blurb: 'Big hillside park and lake on the Madhapar side, popular for picnics and boating.',
  },
  {
    name: 'Jagat Mandir (Ramakrishna Ashram)',
    lat: 22.2925, lon: 70.7955, tag: 'Temple', approx: true,
    blurb: 'Serene red-stone temple of the Ramakrishna Mission on Dr. Yagnik Road.',
  },
  {
    name: 'Rotary Dolls Museum',
    lat: 22.2958, lon: 70.7928, tag: 'Museum', approx: true,
    blurb: 'Over 1,600 dolls from 100+ countries in traditional dress; a family favourite.',
  },
  {
    name: 'BAPS Swaminarayan Mandir',
    lat: 22.2866, lon: 70.7688, tag: 'Temple', approx: true,
    blurb: 'Intricately carved pink-stone temple on Kalawad Road, beautiful when lit at night.',
  },
  {
    name: 'Pradyuman Zoological Park',
    lat: 22.3046, lon: 70.8525, tag: 'Zoo', approx: true,
    blurb: 'Large zoo by Lalpari and Randarda lakes: lions, tigers, birds and lakeside paths.',
  },
  {
    name: 'Aji Dam',
    lat: 22.26793, lon: 70.83522, tag: 'Lake',
    blurb: 'Reservoir on the Aji river with a garden and quiet evening viewpoints.',
  },
]

export function sightPos(center, s) {
  const R = 6378137
  const k = Math.cos((center.lat * Math.PI) / 180)
  return [((s.lon - center.lon) * Math.PI) / 180 * R * k, -((s.lat - center.lat) * Math.PI) / 180 * R]
}
