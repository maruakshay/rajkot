import { useEffect, useState } from 'react'
import { istNow, hasLiveKey } from './traffic.js'
import { SIGHTS } from './sights.js'
import Search from './Search.jsx'
import { ARCGIS_KEY } from './city/Satellite.jsx'

const MOOD = {
  heavy: { label: 'Heavy traffic', sub: 'Roads jammed, queues at every signal', cls: 'heavy' },
  moderate: { label: 'Moderate traffic', sub: 'Steady flow across the city', cls: 'moderate' },
  peaceful: { label: 'Peaceful', sub: 'Quiet roads, birds over the lakes', cls: 'peaceful' },
}

function Seg({ value, set, options }) {
  return (
    <div className="seg">
      {options.map(([k, l]) => (
        <button key={k} className={value === k ? 'on' : ''} onClick={() => set(k)}>
          {l}
        </button>
      ))}
    </div>
  )
}

export default function Overlay(props) {
  const { city, traffic, override, setOverride, timeMode, setTimeMode, showTraffic, setShowTraffic, showTransit, setShowTransit, showSatellite, setShowSatellite, hover, activeSight, onSelectSight, searchPin, onSearch } = props
  const [now, setNow] = useState(istNow())
  const narrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches
  const [ctlOpen, setCtlOpen] = useState(!narrow)
  const [sightsOpen, setSightsOpen] = useState(!narrow)
  const [creditsOpen, setCreditsOpen] = useState(!narrow)
  useEffect(() => {
    const id = setInterval(() => setNow(istNow()), 1000)
    return () => clearInterval(id)
  }, [])
  const mood = MOOD[traffic?.mood || 'moderate']
  const sight = activeSight != null ? SIGHTS[activeSight] : null
  const n = SIGHTS.length

  return (
    <div className="overlay">
      <div className="panel top-left">
        <div className="title">
          Rajkot <span className="live-dot" /> <span className="live">LIVE</span>
          <button className="fold" onClick={() => setCtlOpen((v) => !v)} aria-label="Toggle controls">
            {ctlOpen ? '–' : '+'}
          </button>
        </div>
        <div className="byline">
          Built by{' '}
          <a href="https://akshaymaru.xyz" target="_blank" rel="noopener">
            Akshay Maru
          </a>
        </div>
        <div className="clock">
          {now.date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} IST ·{' '}
          {now.date.toLocaleDateString('en-IN', { weekday: 'long' })}
        </div>
        <div className={'mood ' + mood.cls}>
          <div className="mood-label">{mood.label}</div>
          <div className="mood-sub">{mood.sub}</div>
          {traffic && (
            <div className="meter">
              <div style={{ width: `${Math.round(traffic.overall * 100)}%` }} />
            </div>
          )}
        </div>
        {ctlOpen && (
          <>
        <div className="ctl-label">Traffic</div>
        <Seg value={override} set={setOverride} options={[['live', 'Live'], ['rush', 'Rush hour'], ['calm', 'Peaceful']]} />
        <div className="ctl-label">Sky</div>
        <Seg value={timeMode} set={setTimeMode} options={[['now', 'Now'], ['day', 'Day'], ['sunset', 'Sunset'], ['night', 'Night']]} />
        <label className="check">
          <input type="checkbox" checked={showTraffic} onChange={(e) => setShowTraffic(e.target.checked)} /> Show traffic colours on roads
        </label>
        <label className="check">
          <input type="checkbox" checked={showTransit} onChange={(e) => setShowTransit(e.target.checked)} /> Show BRTS and bus stops
        </label>
        <label className="check" title={ARCGIS_KEY ? '' : 'Add VITE_ARCGIS_KEY to turn on satellite imagery'}>
          <input type="checkbox" disabled={!ARCGIS_KEY} checked={!!ARCGIS_KEY && showSatellite} onChange={(e) => setShowSatellite(e.target.checked)} /> Satellite ground and roof colours
          {!ARCGIS_KEY && <> (needs VITE_ARCGIS_KEY)</>}
        </label>
        {showTransit && city?.brts && (
          <div className="legend">
            <span style={{ background: city.brts.colour }} /> {city.brts.name} · {(city.brts.len / 1000).toFixed(1)} km, {city.brts.stations.length} mapped stations
          </div>
        )}
        <div className="source">
          {traffic?.source === 'tomtom' ? (
            <>
              <b>Real-time</b> TomTom traffic · updated {traffic.updatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
            </>
          ) : override === 'live' ? (
            <>
              Simulated from Rajkot's typical traffic at this hour
              {!hasLiveKey && <> · add VITE_TOMTOM_KEY for real live data</>}
              {traffic?.error && <> · live fetch failed: {traffic.error}</>}
            </>
          ) : (
            <>Preview mode</>
          )}
        </div>
        {showTraffic && (
          <div className="legend">
            <span style={{ background: '#2ecc71' }} /> Free <span style={{ background: '#f5a524' }} /> Slow <span style={{ background: '#e5383b' }} /> Jam{' '}
            <span style={{ background: '#8a0f14' }} /> Stopped
          </div>
        )}
          </>
        )}
      </div>

      <Search city={city} onPick={onSearch} />

      <div className="panel sights">
        <div className="sights-title" onClick={() => setSightsOpen((v) => !v)}>
          Best of Rajkot <span className="fold-ic">{sightsOpen ? '–' : '+'}</span>
        </div>
        {sightsOpen && (
        <ol>
          {SIGHTS.map((s, i) => (
            <li key={s.name} className={activeSight === i ? 'on' : ''} onClick={() => (onSelectSight(i), narrow && setSightsOpen(false))}>
              <span className="n">{i + 1}</span>
              <span className="nm">{s.name}</span>
              <span className="tg">{s.tag}</span>
            </li>
          ))}
        </ol>
        )}
        <div className="tour">
          <button onClick={() => onSelectSight(activeSight == null ? n - 1 : (activeSight + n - 1) % n)}>‹ Prev</button>
          <button onClick={() => onSelectSight(activeSight == null ? 0 : (activeSight + 1) % n)}>Next ›</button>
        </div>
      </div>

      {sight && (
        <div className="panel sight-card">
          <div className="sc-tag">
            {sight.tag}
            {sight.approx && ' · approx. location'}
          </div>
          <div className="sc-name">{sight.name}</div>
          <div className="sc-blurb">{sight.blurb}</div>
          <button className="sc-close" onClick={() => onSelectSight(null)}>
            ×
          </button>
        </div>
      )}
      {!sight && searchPin && !searchPin.inside && (
        <div className="panel sight-card">
          <div className="sc-tag">Outside the 3D area</div>
          <div className="sc-name">{searchPin.label}</div>
          <div className="sc-blurb">This address is beyond the modelled part of Rajkot, so you'll see the pin on open ground.</div>
        </div>
      )}

      {hover && (
        <div className="panel hover">
          <b>{hover.name}</b>
          <span>
            {hover.c > 0.65 ? 'Jammed' : hover.c > 0.35 ? 'Slow' : 'Moving freely'} · {Math.round(hover.c * 100)}% congestion · {hover.lanes} lane
            {hover.lanes > 1 ? 's' : ''} each way
          </span>
        </div>
      )}

      {narrow && (
        <button className="attrib-btn" onClick={() => setCreditsOpen((v) => !v)} aria-label="Map data credits" aria-expanded={creditsOpen}>
          {creditsOpen ? '×' : 'i'}
        </button>
      )}
      <div className="attrib" hidden={!creditsOpen}>
        {city?.release && <>{city.buildingCount.toLocaleString('en-IN')} buildings · Overture Maps {city.release.slice(0, 10)} · </>}
        {city?.heights && (
          <>
            Heights:{' '}
            <a href="https://doi.org/10.5194/essd-16-5357-2024" target="_blank" rel="noreferrer">
              {city.heights.source}
            </a>{' '}
            ({city.heights.year}, {city.heights.license}) ·{' '}
          </>
        )}
        Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors
        {traffic?.source === 'tomtom' && <> · Traffic © TomTom</>}
        {ARCGIS_KEY && showSatellite && <> · Imagery © Esri, Maxar, Earthstar Geographics</>}
      </div>
    </div>
  )
}
