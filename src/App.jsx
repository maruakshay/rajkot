import { Suspense, useCallback, useEffect, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { hydrateBase, hydrateFull } from './city/geometry.js'
import Scene from './city/Scene.jsx'
import Overlay from './Overlay.jsx'
import { useTraffic } from './traffic.js'
import { SIGHTS, sightPos } from './sights.js'
import { Q, markStable } from './quality.js'

export default function App() {
  const [error, setError] = useState(null)
  const [override, setOverride] = useState('live')
  const [timeMode, setTimeMode] = useState('now')
  const [showTraffic, setShowTraffic] = useState(true)
  const [showTransit, setShowTransit] = useState(true)
  const [showSatellite, setShowSatellite] = useState(!Q.lite) // phones: off until turned on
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
    worker.postMessage({ base: new URL(import.meta.env.BASE_URL, location.href).href, lite: Q.lite, radius: Q.radius })
    return () => worker.terminate()
  }, [])

  // the full city has run for 15 s without the browser killing the page: clear the crash flag
  const full = city && !city.loading
  useEffect(() => {
    if (!full) return
    const id = setTimeout(markStable, 15000)
    return () => clearTimeout(id)
  }, [full])

  // The GPU dropped the page (out of graphics memory): say so instead of a blank screen
  const [lost, setLost] = useState(false)
  const onCreated = useCallback(({ gl }) => {
    gl.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      setLost(true)
    })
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
          shadows={Q.shadows}
          gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
          camera={{ position: [520, 430, 820], fov: 42, near: 3, far: 16000 }}
          dpr={Q.dpr}
          onCreated={onCreated}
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
      {lost && (
        <div className="lost">
          <p>Your device ran out of graphics memory.</p>
          <button
            onClick={() => {
              try {
                sessionStorage.setItem('rk-safe', '1') // reload in the lightest mode
              } catch {
                /* ignore */
              }
              location.reload()
            }}
          >
            Reload a lighter city
          </button>
        </div>
      )}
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
