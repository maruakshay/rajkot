import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { MapControls, Sky, Stars, Environment } from '@react-three/drei'
import { EffectComposer, N8AO, Bloom, ToneMapping, SMAA, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import * as THREE from 'three'
import { congestionColor } from './geometry.js'
import { U, buildingMaterial, groundMaterial, grassMaterial, asphaltMaterial, waterMaterial } from './materials.js'
import Vehicles from './Vehicles.jsx'
import Birds from './Birds.jsx'
import Pedestrians from './Pedestrians.jsx'
import Worship from './Worship.jsx'
import BrtsBuses from './Transit.jsx'
import Satellite from './Satellite.jsx'
import Sights, { Pin } from './Sights.jsx'
import { Trees, SunLight, CameraRig } from './Props.jsx'
import { useReveal, Buildings, RoofTanks } from './Reveal.jsx'
import { istNow } from '../traffic.js'
import { Q, MOBILE } from '../quality.js'

const PRESET_HOURS = { day: 11, sunset: 18.2, night: 22 }

function useHour(timeMode) {
  const [h, setH] = useState(() => istNow().hour)
  useEffect(() => {
    const id = setInterval(() => setH(istNow().hour), 60000)
    return () => clearInterval(id)
  }, [])
  return PRESET_HOURS[timeMode] ?? h
}

function sunFor(hour) {
  const a = ((hour - 6.3) / 12.2) * Math.PI // sunrise ~6:20, sunset ~18:30 IST
  const el = Math.sin(a)
  const dir = new THREE.Vector3(Math.cos(a), Math.max(el, 0.02) * 1.1, 0.45).normalize()
  const night = THREE.MathUtils.clamp((0.08 - el) / 0.16, 0, 1)
  return { dir: dir.toArray(), el, night }
}

export default function Scene({ city, traffic, onHover, activeSight, onSelectSight, focus, searchPin, timeMode, showTraffic, showTransit, showSatellite }) {
  const hour = useHour(timeMode)
  const sun = useMemo(() => sunFor(hour), [hour])
  const mood = traffic?.mood ?? 'moderate'
  const overlayRef = useRef()
  const { scene } = useThree()
  const reveal = useReveal(city)

  const mats = useMemo(
    () => ({
      building: buildingMaterial(),
      ground: groundMaterial(),
      grass: grassMaterial(),
      minor: asphaltMaterial('#4c4e53', -2),
      foot: asphaltMaterial('#a39c90', -3),
      major: asphaltMaterial('#3f4146', -4),
      water: waterMaterial(),
    }),
    [],
  )

  // paint congestion on the traffic overlay (Google-style traffic layer)
  useEffect(() => {
    if (!traffic || !overlayRef.current) return
    const attr = overlayRef.current.geometry.getAttribute('color')
    const c = new THREE.Color()
    city.majorRoads.forEach((r, i) => {
      congestionColor(traffic.per[i], c)
      for (let v = r.vStart; v < r.vStart + r.vCount; v++) attr.setXYZ(v, c.r, c.g, c.b)
    })
    attr.needsUpdate = true
  }, [traffic, city])

  // atmosphere: brown smog when jammed, crisp when peaceful, dark blue at night
  useEffect(() => {
    const dayCol = new THREE.Color(mood === 'heavy' ? '#cdbb9f' : mood === 'peaceful' ? '#c9dcea' : '#d3d9dc')
    const col = dayCol.lerp(new THREE.Color('#0c1222'), sun.night)
    if (sun.el > -0.05 && sun.el < 0.25) col.lerp(new THREE.Color('#e9a46d'), 0.35 * (1 - sun.night))
    const [near, far] = mood === 'heavy' ? [900, 7000] : mood === 'peaceful' ? [3500, 16000] : [2500, 12000]
    scene.fog = new THREE.Fog(col, near, far)
    scene.background = col
  }, [mood, sun, scene])

  useFrame(({ clock }, dt) => {
    U.uNight.value += (sun.night - U.uNight.value) * Math.min(1, dt * 2)
    mats.water.userData.time.value = clock.elapsedTime
  })

  const ground = useMemo(() => new THREE.PlaneGeometry(city.size[0] * 2.2, city.size[1] * 2.2).rotateX(-Math.PI / 2), [city])
  const lastHover = useRef(-1)
  const day = 1 - sun.night
  const golden = sun.el < 0.3 && sun.el > -0.05

  return (
    <>
      {day > 0.05 && (
        <Sky
          sunPosition={sun.dir.map((v) => v * 1000)}
          turbidity={mood === 'heavy' ? 12 : 5}
          rayleigh={mood === 'heavy' ? 2.5 : 1.4}
          mieCoefficient={0.006}
          distance={45000}
        />
      )}
      {sun.night > 0.3 && <Stars radius={12000} depth={3000} count={Q.stars} factor={150} fade />}
      <Environment frames={1} resolution={128} environmentIntensity={0.12 + day * 0.28} key={Math.round(hour * 4) + mood}>
        {day > 0.05 ? <Sky sunPosition={sun.dir.map((v) => v * 1000)} distance={400} /> : <color attach="background" args={['#18203a']} />}
      </Environment>

      <hemisphereLight args={[day > 0.5 ? '#dfe9f5' : '#5a6a9a', day > 0.5 ? '#b49a74' : '#151520', 0.24 + day * 0.21]} />
      <SunLight
        dir={sun.night > 0.5 ? [0.3, 0.9, -0.3] : sun.dir}
        intensity={sun.night > 0.5 ? 0.45 : 0.5 + Math.max(0, sun.el) * 1.5}
        color={sun.night > 0.5 ? '#9fb4ff' : golden ? '#ffb877' : '#fff3df'}
      />

      <mesh geometry={ground} material={mats.ground} receiveShadow />
      <Satellite city={city} enabled={showSatellite} />
      <mesh geometry={city.parkGeo} material={mats.grass} receiveShadow />
      <mesh geometry={city.waterGeo} material={mats.water} receiveShadow />
      <mesh geometry={city.minorGeo} material={mats.minor} receiveShadow />
      <mesh geometry={city.footGeo} material={mats.foot} receiveShadow />
      <mesh
        geometry={city.majorGeo}
        material={mats.major}
        receiveShadow
        onPointerMove={MOBILE ? undefined : (e) => {
          const idx = city.triToRoad[e.faceIndex]
          if (idx === undefined || idx === lastHover.current) return
          lastHover.current = idx
          const r = city.majorRoads[idx]
          if (r) onHover({ name: r.name || 'Unnamed ' + r.type.replace('_', ' ') + ' road', type: r.type, c: traffic?.per[idx] ?? 0, lanes: r.lanesPerDir })
        }}
        onPointerOut={() => ((lastHover.current = -1), onHover(null))}
      />
      <mesh geometry={city.markGeo} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.6} polygonOffset polygonOffsetFactor={0} polygonOffsetUnits={-2} />
      </mesh>
      <mesh geometry={city.medianGeo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.9} />
      </mesh>
      {/* BRTS lanes and stations, bus stop shelters */}
      <mesh geometry={city.transitGeo} visible={showTransit} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.7} />
      </mesh>
      {/* flyover decks, parapets and pillars */}
      <mesh geometry={city.deckGeo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.85} />
      </mesh>
      <mesh ref={overlayRef} geometry={city.overlayGeo} visible={showTraffic} renderOrder={2}>
        <meshBasicMaterial vertexColors transparent opacity={0.42} depthWrite={false} polygonOffset polygonOffsetFactor={0} polygonOffsetUnits={-2} toneMapped={false} />
      </mesh>
      <Buildings tiles={city.buildingTiles} material={mats.building} reveal={reveal} />
      <Trees data={city.trees} />
      <RoofTanks data={city.tanks} tile={city.tankTile} reveal={reveal} />
      <Worship data={city.worship} tile={city.worshipTile} reveal={reveal} />

      <Vehicles roads={city.majorRoads} traffic={traffic} />
      <BrtsBuses brts={city.brts} visible={showTransit} />
      <Pedestrians walkways={city.walkways} hour={hour} traffic={traffic} />
      <Birds visible={mood === 'peaceful' && day > 0.5} />

      <Sights center={city.center} active={activeSight} onSelect={onSelectSight} />
      {searchPin && <Pin pos={searchPin.p} label={searchPin.label} color="#2563eb" activeColor="#2563eb" active labelClass="search" />}
      <CameraRig focus={focus} />

      <MapControls makeDefault maxPolarAngle={Math.PI / 2.15} minDistance={25} maxDistance={9000} screenSpacePanning={false} enableDamping dampingFactor={0.08} />

      {Q.post && (
      <EffectComposer multisampling={0} enableNormalPass={false}>
        {Q.ao && <N8AO halfRes aoRadius={10} distanceFalloff={0.6} intensity={2.2} quality="medium" />}
        <Bloom luminanceThreshold={0.95} luminanceSmoothing={0.2} intensity={0.25 + sun.night * 1.1} mipmapBlur />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        <SMAA />
        <Vignette offset={0.3} darkness={0.45} />
      </EffectComposer>
      )}
    </>
  )
}
