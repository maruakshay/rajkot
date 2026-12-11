// Rajkot BRTS (150 Feet Ring Road). OpenStreetMap maps only a few short pieces of the
// corridor, so the app traces the route along the road network through these waypoints,
// preferring roads named "Ring Road" and staying off flyover decks.
//
// Sources: station positions are OpenStreetMap bus stops; Madhapar Chowk and Bapa Sitaram
// Chowk come from business addresses on "150 Feet Ring Road" (Overture places) and are
// approximate. The corridor continues south to Gondal Road Chowkdi, outside the model area.
// To fix a position, edit lat/lon here. Mark real stations with `station: true`.
export const BRTS = {
  name: 'BRTS · 150 Feet Ring Road',
  colour: '#c0392b',
  waypoints: [
    { name: 'Madhapar Chowk', lat: 22.3351, lon: 70.7736, approx: true },
    { name: 'Raiya Telephone Exchange', lat: 22.2947223, lon: 70.7697932, station: true },
    { name: 'Om Nagar Chowk', lat: 22.2679684, lon: 70.7824376, station: true },
    { name: 'Bapa Sitaram Chowk', lat: 22.2608207, lon: 70.7816299, station: true, approx: true },
  ],
}
