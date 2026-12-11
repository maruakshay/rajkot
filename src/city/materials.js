import * as THREE from 'three'

// Shared uniforms: uNight 0 (day) .. 1 (night)
export const U = { uNight: { value: 0 } }

const NOISE = /* glsl */ `
varying vec3 vWPos;
varying vec3 vWN;
uniform float uNight;
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x), mix(hash12(i+vec2(0,1)),hash12(i+1.),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=.5; } return s; }
`

function patch(mat, key, { frag = {}, vertexExtra = '', vertexHead = '', fragHead = '' }) {
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = U.uNight
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWN;\n' + vertexHead)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 wp_ = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp_ = instanceMatrix * wp_;
        #endif
        vWPos = (modelMatrix * wp_).xyz;
        vWN = normalize(mat3(modelMatrix) * objectNormal);
        ${vertexExtra}`,
      )
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE + fragHead)
    for (const [chunk, code] of Object.entries(frag)) {
      s.fragmentShader = s.fragmentShader.replace(`#include <${chunk}>`, `#include <${chunk}>\n${code}`)
    }
  }
  mat.customProgramCacheKey = () => key
  return mat
}

// Buildings: windows on walls, darker shop-front ground floor, lit windows at night.
export function buildingMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.0 })
  return patch(m, 'building', {
    frag: {
      color_fragment: /* glsl */ `
        float isWall = 1.0 - step(0.5, abs(vWN.y));
        vec2 tng = normalize(vec2(-vWN.z, vWN.x) + 1e-5);
        float uu = dot(vWPos.xz, tng);
        float fl = vWPos.y / 3.2;
        vec2 cell = vec2(floor(uu / 3.4), floor(fl));
        vec2 ff = vec2(fract(uu / 3.4), fract(fl));
        float camD = length(vWPos - cameraPosition);
        float fade = 1.0 - smoothstep(700.0, 2400.0, camD);
        float bWin = step(0.24, ff.x) * step(ff.x, 0.76) * step(0.32, ff.y) * step(ff.y, 0.82) * step(1.0, cell.y) * isWall;
        float rnd = hash12(cell + vec2(floor(vWN.x * 7.0), floor(vWN.z * 7.0)) * 13.0);
        float shop = isWall * (1.0 - step(1.0, fl)) * step(0.15, fl);
        // weathering stains + per-floor slab line
        float slab = isWall * (1.0 - smoothstep(0.0, 0.06, ff.y)) * step(1.0, cell.y);
        diffuseColor.rgb *= 1.0 - 0.18 * slab * fade;
        diffuseColor.rgb *= 0.9 + 0.1 * vnoise(vWPos.xy * 0.35 + vWPos.zy * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.45, shop * 0.7 * fade);
        vec3 glass = pow(mix(vec3(0.16, 0.2, 0.25), vec3(0.38, 0.46, 0.55), rnd * 0.6), vec3(2.2));
        bWin *= fade;
        diffuseColor.rgb = mix(diffuseColor.rgb, glass, bWin);
        float bLit = step(0.5, rnd) * bWin;
      `,
      roughnessmap_fragment: 'roughnessFactor = mix(roughnessFactor, 0.12, bWin);',
      metalnessmap_fragment: 'metalnessFactor = mix(metalnessFactor, 0.6, bWin);',
      emissivemap_fragment: /* glsl */ `
        vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(0.75, 0.85, 1.0), step(0.82, rnd));
        totalEmissiveRadiance += uNight * (bLit * warm * 2.2 + isWall * (1.0 - fade) * vec3(0.35, 0.25, 0.14));
        totalEmissiveRadiance += uNight * shop * fade * vec3(1.0, 0.8, 0.5) * step(0.3, rnd) * 1.4;
      `,
    },
  })
}

// Ground: dry Saurashtra soil with patches of scrub.
export function groundMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  return patch(m, 'ground', {
    frag: {
      color_fragment: /* glsl */ `
        float n1 = fbm(vWPos.xz * 0.0035);
        float n2 = fbm(vWPos.xz * 0.03 + 7.0);
        vec3 soil = vec3(0.74, 0.64, 0.49);
        vec3 dry = vec3(0.62, 0.56, 0.42);
        vec3 scrub = vec3(0.42, 0.47, 0.29);
        vec3 c = mix(soil, dry, smoothstep(0.35, 0.7, n2));
        c = mix(c, scrub, smoothstep(0.52, 0.72, n1) * 0.75);
        diffuseColor.rgb = pow(c, vec3(2.2));
      `,
    },
  })
}

// Grass in parks
export function grassMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
  return patch(m, 'grass', {
    frag: {
      color_fragment: /* glsl */ `
        float g = fbm(vWPos.xz * 0.05);
        diffuseColor.rgb = pow(mix(vec3(0.33, 0.47, 0.22), vec3(0.50, 0.56, 0.30), g), vec3(2.2));
      `,
    },
  })
}

// Asphalt with subtle wear; warm sodium-lamp glow at night.
export function asphaltMaterial(base, offset) {
  // constant depth offset only: a slope factor pulls roads in front of building walls at low angles
  const m = new THREE.MeshStandardMaterial({ color: base, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: offset })
  return patch(m, 'asphalt' + offset, {
    frag: {
      color_fragment: /* glsl */ `
        float w = fbm(vWPos.xz * 0.15);
        diffuseColor.rgb *= 0.85 + 0.25 * w;
      `,
      emissivemap_fragment: 'totalEmissiveRadiance += uNight * vec3(0.30, 0.17, 0.05) * (0.6 + 0.4 * fbm(vWPos.xz * 0.05));',
    },
  })
}

// Water with moving ripples
export function waterMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#2f6f80', roughness: 0.08, metalness: 0.65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  m.userData.time = { value: 0 }
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = m.userData.time
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos2;').replace(
      '#include <project_vertex>',
      '#include <project_vertex>\nvWPos2 = (modelMatrix * vec4(transformed,1.0)).xyz;',
    )
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos2;\nuniform float uTime;')
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        vec2 q = vWPos2.xz * 0.08;
        float r1 = sin(q.x * 3.1 + uTime * 0.9) * cos(q.y * 2.7 - uTime * 0.7);
        float r2 = sin(q.x * 7.3 - uTime * 1.3 + q.y * 5.1);
        normal = normalize(normal + vec3(r1 * 0.06 + r2 * 0.03, 0.0, r2 * 0.05) );`,
      )
  }
  m.customProgramCacheKey = () => 'water'
  return m
}

// Vehicles: per-vertex aGlow drives head/tail lights.
export function vehicleMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 })
  return patch(m, 'vehicle', {
    vertexHead: 'attribute vec3 aGlow;\nvarying vec3 vGlow;',
    vertexExtra: 'vGlow = aGlow;',
    fragHead: '\nvarying vec3 vGlow;',
    frag: {
      emissivemap_fragment: 'totalEmissiveRadiance += vGlow * (0.25 + uNight * 4.0);',
    },
  })
}
