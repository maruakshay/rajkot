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

// Satellite roof texture: a top-down render of the imagery around the camera (Satellite.jsx).
// uSatRect = (x0, z1, size, on): u = (x - x0) / size, v = (z1 - z) / size.
const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1)
blank.needsUpdate = true
U.uSat = { value: blank }
U.uSatRect = { value: new THREE.Vector4(0, 0, 1, 0) }

// Buildings, drawn from per-vertex facade data aB = (u along wall, wall length, height H,
// style + random): floors of 3.2 m, windows centred in bays that fit each wall, balconies in
// some bay columns, AC units, shop shutters and signboards at street level, a parapet band,
// rain streaks and dirt. Styles: 0 apartments, 1 commercial glazing, 2 old house.
// Roofs show the satellite photo when it is loaded.
export function buildingMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.0 })
  const inner = patch(m, 'building2', {
    vertexHead: 'attribute vec4 aB;\nvarying vec4 vB;',
    vertexExtra: 'vB = aB;',
    fragHead: 'varying vec4 vB;\nuniform sampler2D uSat;\nuniform vec4 uSatRect;',
    frag: {
      color_fragment: /* glsl */ `
        float isWall = 1.0 - step(0.5, abs(vWN.y));
        float isRoof = step(0.5, vWN.y) * step(-0.5, vB.y); // wall length -1 marks temple plinths
        float H = vB.z, L = vB.y, u = vB.x;
        float style = floor(vB.w), brnd = fract(vB.w);
        float y = vWPos.y;
        float camD = length(vWPos - cameraPosition);
        float fade = 1.0 - smoothstep(700.0, 2400.0, camD);
        float FH = 3.2;
        float fl = y / FH, floorI = floor(fl), fy = fract(fl);
        float nFloors = floor((H - 0.9 + 0.05) / FH);
        float nb = max(1.0, floor(L / 3.3));
        float bx = u / max(L / nb, 0.01), bi = floor(bx), fx = fract(bx);
        float wallOK = isWall * step(2.4, L);
        float upper = wallOK * step(1.0, floorI) * step(floorI, nFloors - 1.0);
        float ground = wallOK * (1.0 - step(1.0, floorI));
        float para = isWall * step(H - 0.9, y) * step(y, H + 0.01);
        float rnd = hash12(vec2(bi, floorI) + brnd * 97.0);
        float colR = hash12(vec2(bi, 3.0) + brnd * 31.0); // same for the whole bay column
        vec3 base = diffuseColor.rgb;

        // weathering: rain streaks from the top, dirt near the ground, older buildings darker
        float age = 0.4 + 0.6 * fract(brnd * 7.13);
        float streak = smoothstep(0.45, 0.95, vnoise(vec2(u * 0.9 + brnd * 50.0, y * 0.05)));
        float fromTop = 1.0 - smoothstep(0.0, 3.0 + 9.0 * brnd, H - y);
        float dirt = isWall * age * (0.22 * streak * (0.4 + fromTop) + 0.2 * (1.0 - smoothstep(0.0, 0.9, y)));
        base *= 1.0 - dirt;
        base *= 0.93 + 0.12 * vnoise(vec2(u, y) * 0.6 + brnd * 9.0);

        // corner pillars (RCC columns show at wall ends) and a darker base band
        float pillar = wallOK * step(2.0, floorI + 1.0) * (1.0 - step(0.45, u) * step(u, L - 0.45)) * (1.0 - para);
        base = mix(base, base * 1.07, pillar * fade);
        base = mix(base, base * 0.74, isWall * (1.0 - step(0.45, y)));

        // floor slab lines
        float slab = upper * (1.0 - smoothstep(0.0, 0.07, fy));
        base *= 1.0 - 0.16 * slab * fade;

        vec3 glass = pow(mix(vec3(0.15, 0.19, 0.23), vec3(0.42, 0.5, 0.58), rnd * 0.7), vec3(2.2));
        float win = 0.0;
        float bal = 0.0;
        float frameW = 0.0;
        if (style < 0.5) {
          // apartments: punched windows, balconies in some bay columns, AC units
          bal = upper * step(0.55, colR) * step(3.0, L);
          float w = step(0.22, fx) * step(fx, 0.78) * step(0.3, fy) * step(fy, 0.86);
          float door = step(0.3, fx) * step(fx, 0.7) * step(0.08, fy) * step(fy, 0.86);
          win = upper * mix(w, door, bal);
          // balcony: lit slab edge, railing with bars, deep shadow behind
          float edge = bal * step(fy, 0.07);
          float rail = bal * step(0.07, fy) * step(fy, 0.38) * step(0.04, fx) * step(fx, 0.96);
          float bars = step(0.55, fract(u * 5.0));
          base = mix(base, base * 1.18, edge * fade);
          base = mix(base, mix(base * 0.42, vec3(0.05), bars * 0.6), rail * fade);
          float ac = upper * (1.0 - bal) * step(rnd, 0.22) * step(0.81, fx) * step(fx, 0.97) * step(0.32, fy) * step(fy, 0.52);
          base = mix(base, vec3(0.62, 0.62, 0.6), ac * fade);
          // window frame, sill and a concrete sunshade (chajja) with its shadow
          float sill = upper * (1.0 - bal) * step(0.2, fx) * step(fx, 0.8) * step(0.26, fy) * step(fy, 0.3);
          base = mix(base, base * 1.2, sill * fade);
          float chajja = upper * (1.0 - bal) * step(0.16, fx) * step(fx, 0.84) * step(0.87, fy) * step(fy, 0.93);
          base = mix(base, base * 1.22, chajja * fade);
          base = mix(base, base * 0.7, upper * (1.0 - bal) * step(0.16, fx) * step(fx, 0.84) * step(0.93, fy) * step(fy, 0.97) * fade);
          float inner = step(0.245, fx) * step(fx, 0.755) * step(0.33, fy) * step(fy, 0.83);
          frameW = w * (1.0 - inner) * (1.0 - bal);
          glass *= 1.0 - 0.6 * step(abs(fx - 0.5), 0.012) - 0.4 * step(abs(fy - 0.58), 0.01);
          glass *= mix(1.0, 0.45, bal);
          glass *= 1.0 - 0.35 * smoothstep(0.7, 0.83, fy) * (1.0 - bal); // chajja shadow on the glass
        } else if (style < 1.5) {
          // commercial: continuous glazing bands with thin mullions
          win = upper * step(0.25, fy) * step(fy, 0.92) * step(0.02, fx) * step(fx, 0.98);
          glass = pow(mix(vec3(0.16, 0.26, 0.3), vec3(0.4, 0.55, 0.62), colR), vec3(2.2));
          glass *= 1.0 - 0.5 * step(fract(u / 1.5), 0.04);
        } else {
          // old house: few windows with wooden shutters, painted plinth
          float w = step(0.32, fx) * step(fx, 0.68) * step(0.32, fy) * step(fy, 0.8) * step(0.3, rnd);
          win = upper * w;
          float shutter = upper * w * (step(fx, 0.37) + step(0.63, fx));
          float chajja = upper * step(0.3, rnd) * step(0.27, fx) * step(fx, 0.73) * step(0.82, fy) * step(fy, 0.88);
          base = mix(base, base * 1.2, chajja * fade);
          glass = mix(glass, pow(vec3(0.33, 0.22, 0.13), vec3(2.2)), shutter);
          float plinth = isWall * (1.0 - step(0.6, y));
          base = mix(base, base * 0.7, plinth);
        }

        // street level: rolling shutters and shop signs (apartments and commercial), doors (houses)
        float shopBldg = step(style, 1.5) * step(0.3, brnd);
        float shopBay = ground * shopBldg * step(0.06, fx) * step(fx, 0.94);
        float shutterA = shopBay * step(0.2, y) * step(y, 2.55);
        float open = step(rnd, 0.45);
        vec3 shutterC = vec3(0.5, 0.51, 0.53) * (0.82 + 0.18 * step(0.5, fract(y * 7.0)));
        vec3 shopIn = pow(vec3(0.22, 0.18, 0.14), vec3(2.2));
        base = mix(base, mix(shutterC, shopIn, open), shutterA * fade);
        float sign = shopBay * step(2.6, y) * step(y, 3.1);
        // clamp: rounding can push the base just below 0, and pow() of a negative is NaN
        vec3 signC = pow(clamp(0.5 + 0.5 * cos(6.2831 * (colR + vec3(0.0, 0.33, 0.67))), 0.0, 1.0), vec3(2.2));
        base = mix(base, signC, sign * fade);
        float hdoor = ground * (1.0 - shopBldg) * step(bi, 0.5) * step(0.35, fx) * step(fx, 0.65) * step(y, 2.2);
        base = mix(base, pow(vec3(0.3, 0.2, 0.12), vec3(2.2)), hdoor * fade);

        // parapet band with a lighter coping
        base = mix(base, diffuseColor.rgb * 1.08, para * 0.8);
        base = mix(base, diffuseColor.rgb * 1.25, isWall * step(H - 0.12, y) * step(y, H + 0.01));

        win *= fade;
        vec3 frameC = mix(vec3(0.62, 0.6, 0.57), vec3(0.08), step(0.6, brnd)); // white or dark aluminium frames
        win *= 1.0 - frameW;
        base = mix(base, frameC, frameW * fade);
        diffuseColor.rgb = mix(base, glass, win);
        float bLit = step(0.5, rnd) * win;
        float shopLit = shutterA * open + sign;

        // terrace: concrete stains, or the satellite photo
        vec2 st = vec2(vWPos.x - uSatRect.x, uSatRect.y - vWPos.z) / uSatRect.z;
        vec4 sat = texture2D(uSat, st);
        float inR = uSatRect.w * step(0.0, st.x) * step(st.x, 1.0) * step(0.0, st.y) * step(st.y, 1.0) * sat.a;
        vec3 terrace = diffuseColor.rgb * (0.82 + 0.25 * fbm(vWPos.xz * 0.4));
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(terrace, sat.rgb, inR), isRoof);
      `,
      roughnessmap_fragment: 'roughnessFactor = mix(roughnessFactor, 0.12, win);',
      metalnessmap_fragment: 'metalnessFactor = mix(metalnessFactor, 0.6, win);',
      emissivemap_fragment: /* glsl */ `
        vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(0.75, 0.85, 1.0), step(0.82, rnd));
        totalEmissiveRadiance += uNight * (bLit * warm * 2.2 + isWall * (1.0 - fade) * vec3(0.35, 0.25, 0.14));
        totalEmissiveRadiance += uNight * fade * shopLit * mix(vec3(1.0, 0.8, 0.5), signC * 3.0, sign) * 1.4;
      `,
    },
  })
  const prev = inner.onBeforeCompile
  inner.onBeforeCompile = (sh) => {
    prev(sh)
    sh.uniforms.uSat = U.uSat
    sh.uniforms.uSatRect = U.uSatRect
  }
  return inner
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
