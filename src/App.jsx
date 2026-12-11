import { Suspense, useCallback, useEffect, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { hydrateBase, hydrateFull } from './city/geometry.js'
import Scene from './city/Scene.jsx'
import Overlay from './Overlay.jsx'
import { useTraffic } from './traffic.js'
import { SIGHTS, sightPos } from './sights.js'
import { Q } from './quality.js'

export default function App() {
  const [error, setError] = useState(null)
  const [override, setOverride] = useState('live')
  const [timeMode, setTimeMode] = useState('now')
  const [showTraffic, setShowTraffic] = useState(true)
  const [showTransit, setShowTransit] = useState(true)
  const [showSatellite, setShowSatellite] = useState(true)
  const [hover, setHover] = useState(null)
  const [activeSight, setActiveSight] = useState(null)
  const [focus, setFocus] = useState(null)
  const [searchPin, setSearchPin] = useState(null)

  const [city, setCity] = useState(null)
  const [progress, setProgress] = useState('Building Rajkot…')
  useEffect(() => {
    const worker = new Worker(new URL('./city/worker.js', import.meta.url), { type: 'module' })
    let base = null
    worker.onmessage = ({ data }) => {
      if (data.progress) setProgress(data.progress)
      else if (data.error) setError(data.error)
      else if (data.city) {
        if (import.meta.env.DEV) console.info(`City ${data.phase} built in ${data.city.buildMs} ms (worker)`)
        if (data.phase === 'base') {
          base = hydrateBase(data.city)
          setCity(base)
          setProgress('Loading buildings…')
        } else {
          setCity(hydrateFull(data.city, base))
          worker.terminate()
        }
      }
    }
    worker.postMessage({ base: new URL(import.meta.env.BASE_URL, location.href).href })
    return () => worker.terminate()
  }, [])

  const traffic = useTraffic(city, override)

  const selectSight = useCallback(
    (i) => {
      setActiveSight(i)
      if (i != null && city) setFocus({ p: sightPos(city.center, SIGHTS[i]), key: Date.now() })
    },
    [city],
  )
  const pickSearch = useCallback((res) => {
    setSearchPin(res)
    if (res) {
      setActiveSight(null)
      setFocus({ p: res.p, zoom: 0.8, key: Date.now() })
    }
  }, [])

  return (
    <>
      {city ? (
        <Canvas
          shadows
          gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
          camera={{ position: [520, 430, 820], fov: 42, near: 3, far: 16000 }}
          dpr={Q.dpr}
        >
          <Suspense fallback={null}>
            <Scene
              city={city}
              traffic={traffic}
              onHover={setHover}
              activeSight={activeSight}
              onSelectSight={selectSight}
              focus={focus}
              searchPin={searchPin}
              timeMode={timeMode}
              showTraffic={showTraffic}
              showTransit={showTransit}
              showSatellite={showSatellite}
            />
          </Suspense>
        </Canvas>
      ) : (
        <div className="loading">{error || progress}</div>
      )}
      {city?.loading && <div className="loading-pill">{progress}</div>}
      <Overlay
        city={city}
        traffic={traffic}
        override={override}
        setOverride={setOverride}
        timeMode={timeMode}
        setTimeMode={setTimeMode}
        showTraffic={showTraffic}
        setShowTraffic={setShowTraffic}
        showTransit={showTransit}
        setShowTransit={setShowTransit}
        showSatellite={showSatellite}
        setShowSatellite={setShowSatellite}
        hover={hover}
        activeSight={activeSight}
        onSelectSight={selectSight}
        searchPin={searchPin}
        onSearch={pickSearch}
      />
    </>
  )
}
