import * as THREE from 'three';
import { mulberry32 } from '../physics/stellarCatalogue';
import { NotableSystem, PlanetData, PlanetType } from '../types/astronomy';
import { createRadialGlowTexture } from './galaxyBuilder';
import {
  PLANET_ATMOS_FRAGMENT_SHADER,
  PLANET_ATMOS_VERTEX_SHADER,
  PLANET_SURFACE_FRAGMENT_SHADER,
  PLANET_SURFACE_VERTEX_SHADER,
  STAR_SURFACE_FRAGMENT_SHADER,
  STAR_SURFACE_VERTEX_SHADER,
} from './galaxyShaders';

/**
 * Local planetary scene scale in galactic world units (1 unit = 1 kly).
 * Keeps the entire planetary system crisp with zero depth-buffer Z-fighting
 * while enabling seamless zoom straight from 100,000 ly down to individual worlds.
 */
export const SYSTEM_WORLD_SCALE = 0.011;

export interface PlanetRuntimeHandle {
  data: PlanetData;
  pivot: THREE.Group;
  tiltGroup: THREE.Group;
  mesh: THREE.Mesh;
  surfaceMaterial: THREE.ShaderMaterial;
  atmosMaterial: THREE.ShaderMaterial | null;
  orbitLine: THREE.LineLoop;
  moons: Array<{ mesh: THREE.Mesh; radius: number; speed: number; angle: number; inclination: number }>;
  /** Keplerian angular speed in radians per real second (scales strictly with a^-1.5 * sqrt(M)) */
  visualAngularSpeed: number;
  currentAngle: number;
}

export interface PlanetarySystemInstance {
  system: NotableSystem;
  root: THREE.Group;
  starMesh: THREE.Mesh;
  starMaterial: THREE.ShaderMaterial;
  orbitLinesGroup: THREE.Group;
  hzRingMesh: THREE.Mesh;
  planets: PlanetRuntimeHandle[];
  pickableMeshes: THREE.Object3D[];
  update: (
    dtRealSec: number,
    realTime: number,
    starWorldPos: THREE.Vector3,
    orbitRateScale: number
  ) => void;
  setOrbitLinesVisible: (visible: boolean) => void;
  dispose: () => void;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const hash = (ix: number, iy: number) => {
    const h = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
    return h - Math.floor(h);
  };
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm2D(x: number, y: number, seed: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2D(x * freq, y * freq, seed + i * 19.3);
    freq *= 2.04;
    amp *= 0.5;
  }
  return value;
}

/**
 * Procedurally generates a high-detail equirectangular planet albedo CanvasTexture.
 */
function createPlanetTexture(
  type: PlanetType,
  seed: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;
  const rng = mulberry32(seed);
  const nSeed = (seed % 997) * 0.137;

  // Palette variants per planet type
  const gasHueShift = rng();
  const desertWarmth = rng();

  for (let py = 0; py < height; py++) {
    const v = py / height;
    const lat = (v - 0.5) * Math.PI; // -pi/2 .. pi/2
    const absLat = Math.abs(v - 0.5) * 2.0; // 0 equator .. 1 poles

    for (let px = 0; px < width; px++) {
      const u = px / width;
      const lon = u * Math.PI * 2;
      // Tile seamlessly horizontally using periodic cos/sin coordinates
      const nx = Math.cos(lon) * 2.4 + 3.0;
      const ny = Math.sin(lon) * 2.4 + 3.0;
      const nz = Math.sin(lat) * 2.4 + 3.0;

      let r = 128;
      let g = 128;
      let b = 128;

      if (type === 'Ocean') {
        const cont = fbm2D(nx + nz * 0.55, ny + nz * 0.45, nSeed, 5);
        const clouds = fbm2D(nx * 1.9 + 5.1, ny * 1.9 - nz * 1.1, nSeed + 31.4, 4);
        if (absLat > 0.84 - cont * 0.1) {
          // Polar ice cap
          r = 228;
          g = 238;
          b = 248;
        } else if (cont < 0.52) {
          // Deep to shallow ocean
          const depth = Math.max(0, cont / 0.52);
          r = 16 + depth * 28;
          g = 52 + depth * 64;
          b = 118 + depth * 72;
        } else {
          // Continents: emerald lowlands -> ochre highlands -> snowy peaks
          const elev = (cont - 0.52) / 0.48;
          if (elev < 0.45) {
            r = 44 + elev * 90;
            g = 112 + elev * 45;
            b = 58 + elev * 20;
          } else if (elev < 0.78) {
            r = 118 + (elev - 0.45) * 140;
            g = 104 + (elev - 0.45) * 90;
            b = 72 + (elev - 0.45) * 65;
          } else {
            r = 208;
            g = 212;
            b = 218;
          }
        }
        // Wispy cloud deck
        if (clouds > 0.58) {
          const cf = Math.min(0.85, (clouds - 0.58) * 3.1);
          r = r * (1 - cf) + 245 * cf;
          g = g * (1 - cf) + 249 * cf;
          b = b * (1 - cf) + 255 * cf;
        }
      } else if (type === 'Rocky') {
        const h = fbm2D(nx * 1.6, ny * 1.6 + nz, nSeed, 5);
        const fine = fbm2D(nx * 5.2, ny * 5.2 - nz * 2.1, nSeed + 12.1, 3);
        const shade = 0.42 + h * 0.55 + (fine - 0.5) * 0.24;
        r = Math.min(255, Math.max(25, (148 + desertWarmth * 34) * shade));
        g = Math.min(255, Math.max(22, (134 + desertWarmth * 16) * shade));
        b = Math.min(255, Math.max(20, (124 - desertWarmth * 12) * shade));
      } else if (type === 'Desert') {
        const dune = fbm2D(nx * 1.4, ny * 1.4 + nz * 0.8, nSeed, 5);
        const rift = fbm2D(nx * 3.5 + 2.0, ny * 3.5, nSeed + 7.4, 3);
        const t = Math.min(1, Math.max(0, dune * 0.78 + rift * 0.22));
        if (absLat > 0.91) {
          r = 225;
          g = 216;
          b = 206;
        } else {
          r = 142 + t * 96;
          g = 72 + t * 88 + desertWarmth * 18;
          b = 42 + t * 48;
        }
      } else if (type === 'Gas giant') {
        // Turbulent zonal bands
        const turb = fbm2D(nx * 2.2, v * 12.0 + ny * 0.6, nSeed, 4);
        const bandCoord = v * 16.0 + (turb - 0.5) * 1.65;
        const band = 0.5 + 0.5 * Math.sin(bandCoord * Math.PI);
        const fineBand = 0.5 + 0.5 * Math.cos(bandCoord * 2.7 * Math.PI);
        const m = band * 0.7 + fineBand * 0.3;

        if (gasHueShift < 0.5) {
          // Jupiter / Saturn ochre-amber-cream bands
          r = 165 + m * 76;
          g = 122 + m * 86;
          b = 84 + m * 78;
        } else if (gasHueShift < 0.8) {
          // Warm gold-bronze giant
          r = 178 + m * 68;
          g = 148 + m * 74;
          b = 104 + m * 68;
        } else {
          // Deep copper-indigo hot giant
          r = 126 + m * 92;
          g = 96 + m * 74;
          b = 114 + m * 82;
        }
        // Anticyclonic storm oval
        const du = Math.min(Math.abs(u - 0.38), 1 - Math.abs(u - 0.38)) * 12.0;
        const dv = (v - 0.62) * 18.0;
        const storm = Math.exp(-(du * du + dv * dv));
        if (storm > 0.08) {
          r = r * (1 - storm * 0.7) + 216 * storm * 0.7;
          g = g * (1 - storm * 0.7) + 104 * storm * 0.7;
          b = b * (1 - storm * 0.7) + 68 * storm * 0.7;
        }
      } else {
        // Ice giant (Neptune / Uranus methane cyan-indigo bands)
        const swirl = fbm2D(nx * 1.6, v * 8.0 + ny * 0.4, nSeed, 4);
        const band = 0.5 + 0.5 * Math.sin((v * 9.0 + swirl * 0.9) * Math.PI);
        const isCyan = gasHueShift > 0.45;
        if (isCyan) {
          r = 98 + band * 64;
          g = 182 + band * 54;
          b = 212 + band * 38;
        } else {
          r = 56 + band * 58;
          g = 108 + band * 76;
          b = 196 + band * 54;
        }
      }

      const idx = (py * width + px) * 4;
      data[idx] = Math.min(255, Math.max(0, Math.round(r)));
      data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
      data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // Subtle craters overlay on Rocky worlds
  if (type === 'Rocky') {
    for (let c = 0; c < 36; c++) {
      const cx = rng() * width;
      const cy = (0.12 + rng() * 0.76) * height;
      const cr = 3 + rng() * 14;
      ctx.beginPath();
      ctx.arc(cx, cy, cr, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 18, 16, 0.24)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(220, 212, 200, 0.16)';
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a concentric radial ring texture with Cassini-like gaps.
 */
function createRingTexture(type: PlanetType, seed: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = 16;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(seed + 555);
  const isIce = type === 'Ice giant';

  for (let x = 0; x < size; x++) {
    const t = x / (size - 1); // 0 inner edge .. 1 outer edge
    const edgeFade = Math.sin(t * Math.PI);
    const ringlets =
      0.55 +
      0.25 * Math.sin(t * 48.0 + seed) +
      0.2 * Math.cos(t * 112.0);
    // Cassini gap around t = 0.62
    const gap = Math.abs(t - 0.62) < 0.045 ? 0.12 : 1.0;
    const gap2 = Math.abs(t - 0.28) < 0.022 ? 0.25 : 1.0;
    const alpha = Math.min(0.88, Math.max(0, edgeFade * ringlets * gap * gap2 * (isIce ? 0.52 : 0.85)));

    const r = isIce ? Math.round(145 + rng() * 35) : Math.round(206 + rng() * 32);
    const g = isIce ? Math.round(196 + rng() * 32) : Math.round(182 + rng() * 30);
    const b = isIce ? Math.round(228 + rng() * 24) : Math.round(142 + rng() * 28);
    ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
    ctx.fillRect(x, 0, 1, 16);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function getAtmosphereProfile(type: PlanetType): {
  colour: THREE.Color;
  strength: number;
  oceanSpec: number;
} {
  switch (type) {
    case 'Ocean':
      return { colour: new THREE.Color(0x4da8ff), strength: 0.95, oceanSpec: 0.72 };
    case 'Desert':
      return { colour: new THREE.Color(0xf29f6d), strength: 0.55, oceanSpec: 0.08 };
    case 'Gas giant':
      return { colour: new THREE.Color(0xe6be8a), strength: 0.65, oceanSpec: 0.12 };
    case 'Ice giant':
      return { colour: new THREE.Color(0x70d6ff), strength: 0.85, oceanSpec: 0.24 };
    case 'Rocky':
    default:
      return { colour: new THREE.Color(0x94a3b8), strength: 0.14, oceanSpec: 0.05 };
  }
}

/**
 * Builds the detailed close-up 3D planetary system scene for a notable star.
 */
export function buildPlanetarySystem(
  system: NotableSystem,
  maxAnisotropy: number
): PlanetarySystemInstance {
  const root = new THREE.Group();
  root.scale.setScalar(SYSTEM_WORLD_SCALE);

  const disposables: Array<{ dispose: () => void }> = [];
  const pickableMeshes: THREE.Object3D[] = [];
  const starColor = new THREE.Color(system.star.colourHex);

  // -------------------------------------------------------------------------
  // 1. HOST STAR WITH CONVECTIVE PHOTOSPHERE & LAYERED CORONA GLOW
  // -------------------------------------------------------------------------
  const visualStarRadius = Math.max(
    1.15,
    Math.min(2.25, 1.35 + Math.log10(Math.max(system.star.radiusSolar, 0.2)) * 0.42)
  );
  const starGeo = new THREE.SphereGeometry(visualStarRadius, 48, 48);
  const starMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uBaseColor: { value: starColor },
      uRealTime: { value: 0 },
      uSeed: { value: (system.star.temperatureK % 100) * 0.13 },
    },
    vertexShader: STAR_SURFACE_VERTEX_SHADER,
    fragmentShader: STAR_SURFACE_FRAGMENT_SHADER,
  });
  const starMesh = new THREE.Mesh(starGeo, starMaterial);
  starMesh.userData = { pickType: 'system-star', systemId: system.id };
  root.add(starMesh);
  pickableMeshes.push(starMesh);
  disposables.push(starGeo, starMaterial);

  // Inner & outer corona sprites
  const coronaTex = createRadialGlowTexture(
    'rgba(255, 255, 255, 0.95)',
    `rgba(${Math.round(starColor.r * 255)}, ${Math.round(starColor.g * 255)}, ${Math.round(starColor.b * 255)}, 0.45)`,
    'rgba(0, 0, 0, 0)',
    256
  );
  disposables.push(coronaTex);

  const coronaInnerMat = new THREE.SpriteMaterial({
    map: coronaTex,
    color: starColor,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const coronaInner = new THREE.Sprite(coronaInnerMat);
  coronaInner.scale.setScalar(visualStarRadius * 4.4);
  root.add(coronaInner);

  const coronaOuterMat = new THREE.SpriteMaterial({
    map: coronaTex,
    color: starColor,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const coronaOuter = new THREE.Sprite(coronaOuterMat);
  coronaOuter.scale.setScalar(visualStarRadius * 8.6);
  root.add(coronaOuter);
  disposables.push(coronaInnerMat, coronaOuterMat);

  // -------------------------------------------------------------------------
  // 2. ORBIT LINES GROUP & SUBTLE HABITABLE ZONE BAND
  // -------------------------------------------------------------------------
  const orbitLinesGroup = new THREE.Group();
  root.add(orbitLinesGroup);

  // Estimate visual radius of habitable zone from planets or star luminosity
  const hzPlanets = system.planets.filter((p) => p.inHabitableZone);
  let hzVisInner = 7.0;
  let hzVisOuter = 9.4;
  if (hzPlanets.length > 0) {
    const minVis = Math.min(...hzPlanets.map((p) => p.visualOrbitRadius));
    const maxVis = Math.max(...hzPlanets.map((p) => p.visualOrbitRadius));
    hzVisInner = Math.max(visualStarRadius + 1.1, minVis - 0.95);
    hzVisOuter = maxVis + 0.95;
  }
  const hzGeo = new THREE.RingGeometry(hzVisInner, hzVisOuter, 96);
  hzGeo.rotateX(-Math.PI / 2);
  const hzMat = new THREE.MeshBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.06,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const hzRingMesh = new THREE.Mesh(hzGeo, hzMat);
  orbitLinesGroup.add(hzRingMesh);
  disposables.push(hzGeo, hzMat);

  // -------------------------------------------------------------------------
  // 3. PROCEDURAL KEPLERIAN PLANETS
  // -------------------------------------------------------------------------
  const planets: PlanetRuntimeHandle[] = [];
  const starMassSqrt = Math.sqrt(Math.max(system.star.massSolar, 0.08));
  const planetSphereGeo = new THREE.SphereGeometry(1, 40, 32);
  const atmosSphereGeo = new THREE.SphereGeometry(1.065, 32, 24);
  const moonSphereGeo = new THREE.SphereGeometry(0.085, 14, 12);
  const moonMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4b4,
    roughness: 0.88,
    metalness: 0.05,
  });
  disposables.push(planetSphereGeo, atmosSphereGeo, moonSphereGeo, moonMat);

  // Normalize angular speed so innermost planet moves visibly at ~0.48 rad/s
  // while strictly preserving Kepler's 3rd Law: omega_i / omega_0 = (a_i / a_0)^(-1.5)
  const minAU = Math.min(...system.planets.map((p) => p.orbitalDistanceAU));
  const keplerScale = 0.44 * Math.pow(minAU, 1.5) / starMassSqrt;

  for (const pData of system.planets) {
    // Elliptical Keplerian orbit line
    const segs = 128;
    const a = pData.visualOrbitRadius;
    const b = a * Math.sqrt(1 - pData.eccentricity * pData.eccentricity);
    const cFocus = a * pData.eccentricity;
    const orbitPts: THREE.Vector3[] = [];
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      orbitPts.push(new THREE.Vector3(a * Math.cos(ang) - cFocus, 0, b * Math.sin(ang)));
    }
    const orbitGeo = new THREE.BufferGeometry().setFromPoints(orbitPts);
    const orbitMat = new THREE.LineBasicMaterial({
      color: pData.inHabitableZone ? 0x5eead4 : 0x7aa2d4,
      transparent: true,
      opacity: pData.inHabitableZone ? 0.36 : 0.22,
      depthWrite: false,
    });
    const orbitLine = new THREE.LineLoop(orbitGeo, orbitMat);
    orbitLinesGroup.add(orbitLine);
    disposables.push(orbitGeo, orbitMat);

    const pivot = new THREE.Group();
    const tiltGroup = new THREE.Group();
    tiltGroup.rotation.z = pData.axialTiltRad;
    pivot.add(tiltGroup);
    root.add(pivot);

    const texture = createPlanetTexture(pData.type, pData.seed, maxAnisotropy);
    disposables.push(texture);

    const atmosProfile = getAtmosphereProfile(pData.type);

    const surfaceMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: texture },
        uStarWorldPos: { value: new THREE.Vector3() },
        uStarColor: { value: starColor.clone().lerp(new THREE.Color(0xffffff), 0.35) },
        uAtmosColor: { value: atmosProfile.colour },
        uAtmosStrength: { value: atmosProfile.strength },
        uOceanSpec: { value: atmosProfile.oceanSpec },
      },
      vertexShader: PLANET_SURFACE_VERTEX_SHADER,
      fragmentShader: PLANET_SURFACE_FRAGMENT_SHADER,
    });
    disposables.push(surfaceMaterial);

    const mesh = new THREE.Mesh(planetSphereGeo, surfaceMaterial);
    mesh.scale.setScalar(pData.visualRadius);
    mesh.userData = {
      pickType: 'planet',
      systemId: system.id,
      planetId: pData.id,
    };
    tiltGroup.add(mesh);
    pickableMeshes.push(mesh);

    // Invisible slightly larger pick sphere guaranteed to raycast cleanly on every planet
    const pickPadGeo = new THREE.SphereGeometry(Math.max(pData.visualRadius * 1.65, 0.72), 12, 12);
    const pickPadMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      colorWrite: false,
      depthWrite: false,
    });
    const pickPad = new THREE.Mesh(pickPadGeo, pickPadMat);
    pickPad.userData = mesh.userData;
    pivot.add(pickPad);
    pickableMeshes.push(pickPad);
    disposables.push(pickPadGeo, pickPadMat);

    // Atmosphere glow shell
    let atmosMaterial: THREE.ShaderMaterial | null = null;
    if (atmosProfile.strength > 0.2) {
      atmosMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uStarWorldPos: { value: new THREE.Vector3() },
          uAtmosColor: { value: atmosProfile.colour },
          uIntensity: { value: atmosProfile.strength * 0.95 },
        },
        vertexShader: PLANET_ATMOS_VERTEX_SHADER,
        fragmentShader: PLANET_ATMOS_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
      });
      const atmosMesh = new THREE.Mesh(atmosSphereGeo, atmosMaterial);
      atmosMesh.scale.setScalar(pData.visualRadius);
      tiltGroup.add(atmosMesh);
      disposables.push(atmosMaterial);
    }

    // Planetary rings (Gas giants & selected Ice giants)
    if (pData.hasRings) {
      const innerR = pData.visualRadius * 1.32;
      const outerR = pData.visualRadius * (pData.type === 'Gas giant' ? 2.38 : 1.92);
      const ringGeo = new THREE.RingGeometry(innerR, outerR, 96, 1);
      // Remap UVs radially (u = 0 inner edge -> 1 outer edge)
      const posAttr = ringGeo.attributes.position;
      const uvAttr = ringGeo.attributes.uv;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        const rad = Math.sqrt(vx * vx + vy * vy);
        const u = (rad - innerR) / (outerR - innerR);
        uvAttr.setXY(i, u, 0.5);
      }
      ringGeo.rotateX(-Math.PI / 2);

      const ringTex = createRingTexture(pData.type, pData.seed);
      const ringMat = new THREE.MeshBasicMaterial({
        map: ringTex,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      tiltGroup.add(ringMesh);
      disposables.push(ringGeo, ringTex, ringMat);
    }

    // Visual orbiting moons (up to 3 rendered moonlets)
    const moonCount = Math.min(3, pData.moons);
    const moons: PlanetRuntimeHandle['moons'] = [];
    const moonRng = mulberry32(pData.seed + 91);
    for (let m = 0; m < moonCount; m++) {
      const moonMesh = new THREE.Mesh(moonSphereGeo, moonMat);
      const scaleM = 0.65 + moonRng() * 0.65;
      moonMesh.scale.setScalar(scaleM);
      pivot.add(moonMesh);
      moons.push({
        mesh: moonMesh,
        radius: pData.visualRadius * (pData.hasRings ? 2.55 : 1.75) + m * 0.42,
        speed: 1.4 - m * 0.34,
        angle: moonRng() * Math.PI * 2,
        inclination: (moonRng() - 0.5) * 0.32,
      });
    }

    // Kepler's Third Law: omega = sqrt(M_star) / a^(3/2)
    const visualAngularSpeed =
      (keplerScale * starMassSqrt) / Math.pow(pData.orbitalDistanceAU, 1.5);

    planets.push({
      data: pData,
      pivot,
      tiltGroup,
      mesh,
      surfaceMaterial,
      atmosMaterial,
      orbitLine,
      moons,
      visualAngularSpeed,
      currentAngle: pData.initialAngle,
    });
  }

  // Subtle PointLight for moons' MeshStandardMaterial shading
  const moonLight = new THREE.PointLight(starColor, 2.2, 80 * SYSTEM_WORLD_SCALE, 0.6);
  root.add(moonLight);

  return {
    system,
    root,
    starMesh,
    starMaterial,
    orbitLinesGroup,
    hzRingMesh,
    planets,
    pickableMeshes,
    update(dtRealSec, realTime, starWorldPos, orbitRateScale) {
      root.position.copy(starWorldPos);
      starMaterial.uniforms.uRealTime.value = realTime;
      starMesh.rotation.y += dtRealSec * 0.08;

      for (const p of planets) {
        // Advance Keplerian orbit
        p.currentAngle += p.visualAngularSpeed * dtRealSec * orbitRateScale;
        const a = p.data.visualOrbitRadius;
        const b = a * Math.sqrt(1 - p.data.eccentricity * p.data.eccentricity);
        const cFocus = a * p.data.eccentricity;
        p.pivot.position.set(
          a * Math.cos(p.currentAngle) - cFocus,
          0,
          b * Math.sin(p.currentAngle)
        );

        // Axial spin
        p.mesh.rotation.y += p.data.rotationSpeed * dtRealSec * Math.max(0.2, orbitRateScale);

        // Update live star world position for accurate day-night shading
        p.surfaceMaterial.uniforms.uStarWorldPos.value.copy(starWorldPos);
        if (p.atmosMaterial) {
          p.atmosMaterial.uniforms.uStarWorldPos.value.copy(starWorldPos);
        }

        // Orbit moons around planet
        for (const m of p.moons) {
          m.angle += m.speed * dtRealSec * Math.max(0.25, orbitRateScale);
          m.mesh.position.set(
            Math.cos(m.angle) * m.radius,
            Math.sin(m.angle) * m.radius * Math.sin(m.inclination),
            Math.sin(m.angle) * m.radius * Math.cos(m.inclination)
          );
        }
      }
    },
    setOrbitLinesVisible(visible) {
      orbitLinesGroup.visible = true;
      hzRingMesh.visible = visible;
      for (const p of planets) {
        const mat = p.orbitLine.material as THREE.LineBasicMaterial;
        mat.opacity = visible
          ? p.data.inHabitableZone
            ? 0.52
            : 0.36
          : p.data.inHabitableZone
            ? 0.22
            : 0.14;
      }
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
