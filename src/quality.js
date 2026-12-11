// Phones and tablets get a lighter render: less resolution, a smaller shadow map, no ambient
// occlusion and fewer cars and people. Desktop GPUs keep the full quality. Decided once at load.
const mq = (q) => typeof window !== 'undefined' && window.matchMedia(q).matches
export const MOBILE = mq('(pointer: coarse)') || mq('(max-width: 760px)')
export const Q = MOBILE
  ? { dpr: [1, 1.25], shadowMap: 2048, ao: false, vehicles: 5000, people: 1500, stars: 1500, satRT: 1024, satTiles: 160 }
  : { dpr: [1, 1.75], shadowMap: 4096, ao: true, vehicles: 14000, people: 6000, stars: 5000, satRT: 2048, satTiles: 320 }
