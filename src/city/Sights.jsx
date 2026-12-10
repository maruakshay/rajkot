import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import { SIGHTS, sightPos } from '../sights.js'

export function Pin({ pos, active, onClick, label, number, color = '#ff9f1c', activeColor = '#ff3d71', seed = 0, labelClass = '' }) {
  const g = useRef()
  useFrame(({ clock }) => {
    if (!g.current) return
    g.current.position.y = 70 + Math.sin(clock.elapsedTime * 2 + seed) * 4
  })
  const col = active ? activeColor : color
  return (
    <group position={[pos[0], 0, pos[1]]} onClick={(e) => (e.stopPropagation(), onClick?.())}>
      <group ref={g}>
        <mesh rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[9, 26, 16]} />
          <meshStandardMaterial color={col} emissive={col} emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[0, 16, 0]}>
          <sphereGeometry args={[11, 20, 16]} />
          <meshStandardMaterial color={col} emissive={col} emissiveIntensity={0.5} />
        </mesh>
        <Html center position={[0, 40, 0]} zIndexRange={[20, 10]}>
          <div className={'sight-label' + (labelClass ? ' ' + labelClass : active ? ' active' : '')} onClick={onClick}>
            {number != null && <b>{number}</b>} {label}
          </div>
        </Html>
      </group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 1.2, 0]}>
        <ringGeometry args={[14, 19, 40]} />
        <meshBasicMaterial color={col} transparent opacity={0.85} />
      </mesh>
    </group>
  )
}

export default function Sights({ center, active, onSelect }) {
  const positions = useMemo(() => SIGHTS.map((s) => sightPos(center, s)), [center])
  return SIGHTS.map((s, i) => (
    <Pin key={s.name} pos={positions[i]} label={s.name} number={i + 1} seed={i} active={active === i} onClick={() => onSelect(i)} />
  ))
}
