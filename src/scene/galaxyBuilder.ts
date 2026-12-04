import * as THREE from 'three';
import {
  GALAXY_CONSTANTS,
  computeAngularVelocityRadPerMyr,
  computeEpicyclicFreqRadPerMyr,
  computeVerticalFreqRadPerMyr,
  spiralArmAngle,
} from '../physics/galacticPotential';
import {
  SPECTRAL_CLASSES,
  SPECTRAL_ORDER,
  buildStarDataFromAttributes,
  mulberry32,
  sampleSpectralClass,
} from '../physics/stellarCatalogue';
import { NotableSystem, SpectralClass, StarData, StarOrbitParams } from '../types/astronomy';
import {
  DUST_LANE_FRAGMENT_SHADER,
  DUST_LANE_VERTEX_SHADER,
  HII_NEBULA_FRAGMENT_SHADER,
  HII_NEBULA_VERTEX_SHADER,
  MARKER_RING_FRAGMENT_SHADER,
  MARKER_RING_VERTEX_SHADER,
  SMBH_DISC_FRAGMENT_SHADER,
  SMBH_DISC_VERTEX_SHADER,
  STAR_FIELD_FRAGMENT_SHADER,
  STAR_FIELD_VERTEX_SHADER,
  STAR_PICKING_FRAGMENT_SHADER,
  STAR_PICKING_VERTEX_SHADER,
} from './galaxyShaders';

export const TOTAL_STAR_COUNT = 320_000;

export interface StarLookupStore {
  orbitA: Float32Array;
  orbitB: Float32Array;
  orbitC: Float32Array;
  spectralIndices: Uint8Array;
  regionIndices: Uint8Array;
  getStarData: (index: number) => StarData;
}

export interface NotableMarkerHandle {
  system: NotableSystem;
  group: THREE.Group;
  ringMesh: THREE.Mesh;
  ringMaterial: THREE.ShaderMaterial;
  hitMesh: THREE.Mesh;
  orbitLine: THREE.Line;
}

export interface GalaxySceneObjects {
  root: THREE.Group;
  starPoints: THREE.Points;
  starMaterial: THREE.ShaderMaterial;
  pickingPoints: THREE.Points;
  pickingMaterial: THREE.ShaderMaterial;
  dustPoints: THREE.Points;
  dustMaterial: THREE.ShaderMaterial;
  nebulaPoints: THREE.Points;
  nebulaMaterial: THREE.ShaderMaterial;
  coreGlowGroup: THREE.Group;
  smbhGroup: THREE.Group;
  smbhDiscMaterial: THREE.ShaderMaterial;
  smbhHitMesh: THREE.Mesh;
  backgroundStars: THREE.Points;
  notableMarkers: NotableMarkerHandle[];
  notableOrbitGroup: THREE.Group;
  starLookup: StarLookupStore;
  dispose: () => void;
}

const REGION_NAMES: StarData['region'][] = [
  'Galactic core',
  'Central bar',
  'Spiral arm',
  'Thin disc',
  'Outer halo',
];

function gaussian(rand: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

/**
 * Generates a smooth radial glow sprite texture via HTML5 2D Canvas (zero external files).
 */
export function createRadialGlowTexture(
  innerHex: string,
  midHex: string,
  outerHex: string,
  size = 256
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, innerHex);
  grad.addColorStop(0.24, midHex);
  grad.addColorStop(0.62, outerHex);
  grad.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Deeply saturated Hubble/JWST colour palette per spectral class + region
 * so additive accumulation never desaturates into grey-white haze.
 */
function getRichStarRGB(
  spectralCode: SpectralClass,
  regionIdx: number,
  rand: () => number
): [number, number, number] {
  const j = (rand() - 0.5) * 0.08;
  // Galactic bulge & central bar: rich warm golden-yellow & amber-orange
  if (regionIdx === 0 || regionIdx === 1) {
    if (spectralCode === 'M') return [1.0, 0.44 + j, 0.16];
    if (spectralCode === 'K') return [1.0, 0.64 + j, 0.24];
    if (spectralCode === 'G') return [1.0, 0.80 + j, 0.38];
    if (spectralCode === 'F') return [1.0, 0.88 + j, 0.58];
    return [1.0, 0.92, 0.76];
  }

  // Inter-arm thin disc & halo: warm reddish-orange & amber old population
  if (regionIdx === 3 || regionIdx === 4) {
    if (spectralCode === 'M') return [0.98, 0.36 + j, 0.16];
    if (spectralCode === 'K') return [1.0, 0.54 + j, 0.22];
    if (spectralCode === 'G') return [1.0, 0.74 + j, 0.38];
    if (spectralCode === 'F') return [0.98, 0.84 + j, 0.62];
    if (spectralCode === 'A') return [0.78, 0.86, 1.0];
    return [0.48, 0.72, 1.0];
  }

  // Spiral arms: vivid sapphire/electric blue-white O/B/A mixed with rich warm accents
  switch (spectralCode) {
    case 'O':
      return [0.34, 0.66 + j, 1.0];
    case 'B':
      return [0.48, 0.76 + j, 1.0];
    case 'A':
      return [0.74, 0.88 + j * 0.5, 1.0];
    case 'F':
      return [0.98, 0.93, 0.80];
    case 'G':
      return [1.0, 0.78 + j, 0.44];
    case 'K':
      return [1.0, 0.56 + j, 0.24];
    case 'M':
    default:
      return [0.96, 0.38 + j, 0.18];
  }
}

/**
 * Builds the 320,000-star barred spiral galaxy calibrated for Hubble/JWST visual
 * realism: near-black space, crisp low-alpha pinpoints, strong blue/gold/pink
 * colour contrast, dark inter-arm gaps, and opaque brown-black dust filaments.
 */
export function buildGalaxyScene(
  notableSystems: NotableSystem[],
  pixelRatio: number
): GalaxySceneObjects {
  const root = new THREE.Group();
  const rand = mulberry32(20260401);
  const disposables: Array<{ dispose: () => void }> = [];

  // -------------------------------------------------------------------------
  // 1. 320,000-STAR GPU ORBITAL FIELD
  // -------------------------------------------------------------------------
  const positions = new Float32Array(TOTAL_STAR_COUNT * 3);
  const orbitA = new Float32Array(TOTAL_STAR_COUNT * 4);
  const orbitB = new Float32Array(TOTAL_STAR_COUNT * 4);
  const orbitC = new Float32Array(TOTAL_STAR_COUNT * 2);
  const colors = new Float32Array(TOTAL_STAR_COUNT * 3);
  const sizes = new Float32Array(TOTAL_STAR_COUNT);
  const luminosities = new Float32Array(TOTAL_STAR_COUNT);
  const twinkles = new Float32Array(TOTAL_STAR_COUNT);
  const starIds = new Float32Array(TOTAL_STAR_COUNT);

  const spectralIndices = new Uint8Array(TOTAL_STAR_COUNT);
  const regionIndices = new Uint8Array(TOTAL_STAR_COUNT);

  const { BAR_RADIUS_KLY, GALAXY_RADIUS_KLY, BAR_PHASE_OFFSET } = GALAXY_CONSTANTS;

  // Component budgets (sum = 320,000): heavier arm concentration creates dark inter-arm gaps
  const BULGE_END = 48_000;
  const BAR_END = 88_000;
  const ARM_END = 264_000;
  const DISC_END = 308_000;

  // Pre-seed ~72 bright blue O/B star-forming cluster knots along both spiral arms
  const obClusters: Array<{ r: number; angle: number; spreadR: number; spreadA: number }> = [];
  for (let c = 0; c < 72; c++) {
    const arm: 0 | 1 = (c & 1) === 0 ? 0 : 1;
    const r = BAR_RADIUS_KLY * 1.0 + Math.pow(rand(), 0.78) * (GALAXY_RADIUS_KLY * 0.88 - BAR_RADIUS_KLY);
    const a = spiralArmAngle(r, arm, 0) - 0.03 + gaussian(rand) * 0.045;
    obClusters.push({
      r,
      angle: a,
      spreadR: 0.45 + rand() * 0.9,
      spreadA: 0.02 + rand() * 0.035,
    });
  }

  // 6 globular clusters orbiting in the outer halo
  const clusters = [
    { r: 22.0, angle: 0.9, y: 11.5 },
    { r: 29.0, angle: 2.5, y: -9.8 },
    { r: 35.0, angle: 4.1, y: 14.2 },
    { r: 18.0, angle: 5.2, y: -12.4 },
    { r: 41.0, angle: 1.7, y: 8.6 },
    { r: 26.0, angle: 3.4, y: -14.8 },
  ];

  // Fast orbital frequency lookup table across radius [0.1 .. 65] kly
  const LUT_STEPS = 1024;
  const LUT_MAX_R = 65.0;
  const omegaLut = new Float32Array(LUT_STEPS + 1);
  const kappaLut = new Float32Array(LUT_STEPS + 1);
  const nuLut = new Float32Array(LUT_STEPS + 1);
  for (let i = 0; i <= LUT_STEPS; i++) {
    const rVal = Math.max(0.12, (i / LUT_STEPS) * LUT_MAX_R);
    omegaLut[i] = computeAngularVelocityRadPerMyr(rVal);
    kappaLut[i] = computeEpicyclicFreqRadPerMyr(rVal);
    nuLut[i] = computeVerticalFreqRadPerMyr(rVal);
  }
  const sampleLut = (lut: Float32Array, r: number): number => {
    const f = Math.min(LUT_STEPS - 1, Math.max(0, (r / LUT_MAX_R) * LUT_STEPS));
    const i0 = Math.floor(f);
    const t = f - i0;
    return lut[i0] * (1 - t) + lut[i0 + 1] * t;
  };

  for (let i = 0; i < TOTAL_STAR_COUNT; i++) {
    let radiusKly: number;
    let initialAngle: number;
    let epicycleAmp: number;
    let verticalAmp: number;
    let barFactor = 0;
    let armAffinity = 0;
    let regionIdx: number;
    let isClusterOB = false;

    if (i < BULGE_END) {
      // Compact Hernquist golden bulge
      regionIdx = 0;
      const u = rand();
      radiusKly = 0.14 + 2.05 * (Math.sqrt(u) / Math.max(0.14, 1.0 - Math.sqrt(u) * 0.74));
      radiusKly = Math.min(radiusKly, 8.2);
      initialAngle = rand() * Math.PI * 2;
      epicycleAmp = radiusKly * (0.05 + rand() * 0.14);
      const bulgeScaleZ = 0.36 + 0.24 * Math.min(radiusKly, 5.8);
      verticalAmp = Math.abs(gaussian(rand)) * bulgeScaleZ;
      barFactor = radiusKly > 1.8 ? 0.28 * Math.min(1, (radiusKly - 1.8) / 3.2) : 0;
    } else if (i < BAR_END) {
      // Sculpted central golden bar feeding directly into the spiral arm roots
      regionIdx = 1;
      radiusKly = 1.5 + Math.pow(rand(), 0.82) * (BAR_RADIUS_KLY - 0.5);
      const endChoice = rand() < 0.5 ? 0 : Math.PI;
      const spread = gaussian(rand) * (0.20 + 0.18 * (1.0 - radiusKly / BAR_RADIUS_KLY));
      initialAngle = BAR_PHASE_OFFSET + endChoice + spread;
      epicycleAmp = 0.2 + rand() * 0.45;
      verticalAmp = Math.abs(gaussian(rand)) * (0.48 + 0.12 * (1.0 - radiusKly / BAR_RADIUS_KLY));
      barFactor = 0.72 + 0.25 * Math.sin((radiusKly / BAR_RADIUS_KLY) * Math.PI * 0.85);
    } else if (i < ARM_END) {
      // Two crisp, well-defined logarithmic spiral arms with dark gaps between them
      regionIdx = 2;
      const armChoice: 0 | 1 = (i & 1) === 0 ? 0 : 1;

      if (i > ARM_END - 22_000) {
        // Clumpy bright blue O/B star-forming clusters dotted along the spiral ridges
        const cl = obClusters[i % obClusters.length];
        radiusKly = Math.max(BAR_RADIUS_KLY * 0.95, cl.r + gaussian(rand) * cl.spreadR);
        initialAngle = cl.angle + gaussian(rand) * cl.spreadA;
        epicycleAmp = 0.14 + rand() * 0.32;
        verticalAmp = Math.abs(gaussian(rand)) * 0.16;
        armAffinity = 1.0;
        isClusterOB = true;
      } else {
        const u = rand();
        radiusKly =
          BAR_RADIUS_KLY * 0.94 +
          Math.pow(u, 0.80) * (GALAXY_RADIUS_KLY - BAR_RADIUS_KLY * 0.94);
        const armBase = spiralArmAngle(radiusKly, armChoice, 0);

        // Tight primary arm spine + subtle outer feathered wisps (keeps inter-arm gaps dark)
        const isFeather = rand() < 0.14;
        const armWidthRad = isFeather
          ? 0.13 + (radiusKly / GALAXY_RADIUS_KLY) * 0.11
          : 0.055 + (radiusKly / GALAXY_RADIUS_KLY) * 0.068;
        const angularSpread =
          gaussian(rand) * armWidthRad + (isFeather ? -0.10 : 0.0);

        initialAngle = armBase + angularSpread;
        epicycleAmp = 0.16 + rand() * 0.55;
        const discH = 0.20 + 0.007 * radiusKly;
        verticalAmp = Math.abs(gaussian(rand)) * discH;
        armAffinity = isFeather
          ? 0.55
          : Math.max(0.35, 1.0 - Math.abs(angularSpread) / (armWidthRad * 2.2));
      }
    } else if (i < DISC_END) {
      // Sparse old reddish-orange disc stars giving subtle texture in dark inter-arm zones
      regionIdx = 3;
      const u1 = Math.max(1e-4, rand());
      const u2 = Math.max(1e-4, rand());
      radiusKly = Math.min(
        GALAXY_RADIUS_KLY * 1.02,
        4.0 + (-Math.log(u1) - Math.log(u2)) * 9.8
      );
      initialAngle = rand() * Math.PI * 2;
      epicycleAmp = 0.35 + rand() * 1.2;
      const isThick = rand() < 0.28;
      verticalAmp = Math.abs(gaussian(rand)) * (isThick ? 1.1 : 0.34);
      armAffinity = 0.04;
    } else {
      // Faint outer halo & 6 orbiting globular clusters
      regionIdx = 4;
      if (i > TOTAL_STAR_COUNT - 2200) {
        const cl = clusters[i % clusters.length];
        radiusKly = cl.r + gaussian(rand) * 0.34;
        initialAngle = cl.angle + gaussian(rand) * 0.015;
        epicycleAmp = 0.15 + rand() * 0.2;
        verticalAmp = Math.abs(cl.y + gaussian(rand) * 0.38);
      } else {
        radiusKly = 8.0 + Math.pow(rand(), 0.65) * 50.0;
        initialAngle = rand() * Math.PI * 2;
        epicycleAmp = 1.0 + rand() * 3.0;
        verticalAmp = Math.abs(gaussian(rand)) * (3.0 + 0.15 * radiusKly);
      }
    }

    const regionName = REGION_NAMES[regionIdx];
    const spectralCode: SpectralClass = isClusterOB
      ? rand() < 0.32
        ? 'O'
        : rand() < 0.78
          ? 'B'
          : 'A'
      : sampleSpectralClass(regionName, rand);
    const specIdx = SPECTRAL_ORDER.indexOf(spectralCode);

    const omega = sampleLut(omegaLut, radiusKly);
    const epicycleFreq = sampleLut(kappaLut, radiusKly);
    const verticalFreq = sampleLut(nuLut, radiusKly);
    const phase = rand() * Math.PI * 2;

    const i3 = i * 3;
    const i4 = i * 4;
    const i2 = i * 2;

    positions[i3] = radiusKly * Math.cos(initialAngle);
    positions[i3 + 1] = 0;
    positions[i3 + 2] = radiusKly * Math.sin(initialAngle);

    orbitA[i4] = radiusKly;
    orbitA[i4 + 1] = initialAngle;
    orbitA[i4 + 2] = omega;
    orbitA[i4 + 3] = epicycleAmp;

    orbitB[i4] = epicycleFreq;
    orbitB[i4 + 1] = verticalAmp;
    orbitB[i4 + 2] = verticalFreq;
    orbitB[i4 + 3] = phase;

    orbitC[i2] = barFactor;
    orbitC[i2 + 1] = armAffinity;

    const [cr, cg, cb] = getRichStarRGB(spectralCode, regionIdx, rand);
    colors[i3] = cr;
    colors[i3 + 1] = cg;
    colors[i3 + 2] = cb;

    // Carefully calibrated low per-star alpha & pinpoint sizes to eliminate white haze:
    // Only rare O/B supergiants and core knots cross bloom threshold!
    let baseSize = 0.9;
    let baseLum = 0.032;

    if (isClusterOB) {
      baseSize = spectralCode === 'O' ? 1.7 + rand() * 1.1 : 1.15 + rand() * 0.75;
      baseLum = spectralCode === 'O' ? 0.14 + rand() * 0.24 : 0.065 + rand() * 0.11;
    } else if (spectralCode === 'O') {
      baseSize = 1.65 + rand() * 1.05;
      baseLum = 0.12 + rand() * 0.20;
    } else if (spectralCode === 'B') {
      baseSize = 1.2 + rand() * 0.65;
      baseLum = 0.055 + rand() * 0.085;
    } else if (spectralCode === 'A') {
      baseSize = 0.95 + rand() * 0.45;
      baseLum = 0.038 + rand() * 0.048;
    } else if (spectralCode === 'F') {
      baseSize = 0.82 + rand() * 0.35;
      baseLum = 0.030 + rand() * 0.035;
    } else if (spectralCode === 'G') {
      baseSize = 0.78 + rand() * 0.32;
      baseLum = 0.026 + rand() * 0.028;
    } else if (spectralCode === 'K') {
      baseSize = 0.74 + rand() * 0.30;
      baseLum = 0.024 + rand() * 0.026;
    } else {
      baseSize = 0.65 + rand() * 0.25;
      baseLum = 0.018 + rand() * 0.020;
    }

    // Regional HDR calibration: golden core rich not clipped, arms luminous blue, inter-arm gaps dark
    if (regionIdx === 0) {
      // Inner core gently brighter near r < 2 kly, smoothly falling off in outer bulge
      const coreFalloff = 0.52 + 0.85 * Math.exp(-radiusKly * 0.35);
      baseLum *= coreFalloff;
      baseSize *= 0.95;
    } else if (regionIdx === 1) {
      baseLum *= 0.82;
    } else if (regionIdx === 2) {
      baseLum *= isClusterOB ? 1.08 : 0.88;
    } else if (regionIdx === 3) {
      // Keep inter-arm old disc very subtle so dark spiral gaps read dramatically
      baseLum *= 0.46;
      baseSize *= 0.85;
    } else {
      baseLum *= 0.45;
      baseSize *= 0.8;
    }

    sizes[i] = baseSize;
    luminosities[i] = baseLum;
    twinkles[i] = rand();
    starIds[i] = i;

    spectralIndices[i] = specIdx;
    regionIndices[i] = regionIdx;
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('aOrbitA', new THREE.BufferAttribute(orbitA, 4));
  starGeo.setAttribute('aOrbitB', new THREE.BufferAttribute(orbitB, 4));
  starGeo.setAttribute('aOrbitC', new THREE.BufferAttribute(orbitC, 2));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  starGeo.setAttribute('aLuminosity', new THREE.BufferAttribute(luminosities, 1));
  starGeo.setAttribute('aTwinkle', new THREE.BufferAttribute(twinkles, 1));
  starGeo.setAttribute('aStarId', new THREE.BufferAttribute(starIds, 1));
  starGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 85);
  disposables.push(starGeo);

  const starMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTimeMyr: { value: 0 },
      uRealTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uGlobalFade: { value: 1.0 },
    },
    vertexShader: STAR_FIELD_VERTEX_SHADER,
    fragmentShader: STAR_FIELD_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  disposables.push(starMaterial);

  const starPoints = new THREE.Points(starGeo, starMaterial);
  starPoints.frustumCulled = false;
  starPoints.renderOrder = 0;
  root.add(starPoints);

  // GPU ID-picking mesh sharing exact star BufferGeometry
  const pickingMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTimeMyr: { value: 0 },
      uPixelRatio: { value: pixelRatio },
    },
    vertexShader: STAR_PICKING_VERTEX_SHADER,
    fragmentShader: STAR_PICKING_FRAGMENT_SHADER,
    transparent: false,
    depthTest: true,
    depthWrite: true,
  });
  disposables.push(pickingMaterial);

  const pickingPoints = new THREE.Points(starGeo, pickingMaterial);
  pickingPoints.frustumCulled = false;

  // -------------------------------------------------------------------------
  // 2. OPAQUE BROWN-BLACK WISPY DUST LANES ALONG INNER CONCAVE ARM EDGES
  // -------------------------------------------------------------------------
  const DUST_COUNT = 16_500;
  const dustPos = new Float32Array(DUST_COUNT * 3);
  const dustRadius = new Float32Array(DUST_COUNT);
  const dustAngle = new Float32Array(DUST_COUNT);
  const dustHeight = new Float32Array(DUST_COUNT);
  const dustSize = new Float32Array(DUST_COUNT);
  const dustOpacity = new Float32Array(DUST_COUNT);
  const dustSeed = new Float32Array(DUST_COUNT);

  for (let i = 0; i < DUST_COUNT; i++) {
    const arm: 0 | 1 = (i & 1) === 0 ? 0 : 1;
    let r: number;
    let angle: number;
    let size: number;
    let op: number;

    if (i < 2_200) {
      // Narrow curved dark bar dust lanes plunging toward the central nuclear ring
      const t = rand();
      r = 1.4 + t * (BAR_RADIUS_KLY - 1.1);
      angle =
        BAR_PHASE_OFFSET +
        arm * Math.PI +
        0.13 * (1.0 - t * 0.65) +
        gaussian(rand) * 0.036;
      size = 1.4 + rand() * 1.9;
      op = 0.62 + rand() * 0.28;
    } else if (i < 13_800) {
      // Primary dark dust lanes hugging the inner concave edge of both spiral arms
      const u = rand();
      r =
        BAR_RADIUS_KLY * 0.90 +
        Math.pow(u, 0.84) * (GALAXY_RADIUS_KLY * 0.88 - BAR_RADIUS_KLY * 0.90);
      const baseArm = spiralArmAngle(r, arm, 0);
      // Inner concave side sits slightly ahead in angle from the bright OB spine
      const innerOffset = 0.085 + 0.035 * (r / GALAXY_RADIUS_KLY);
      angle = baseArm + innerOffset + gaussian(rand) * 0.046;
      size = 1.8 + rand() * 2.8 + (r / GALAXY_RADIUS_KLY) * 1.6;
      op = (0.58 + rand() * 0.34) * (1.0 - 0.35 * (r / GALAXY_RADIUS_KLY));
    } else {
      // Secondary wispy dust feathers crossing out of the main dust lane
      const u = rand();
      r =
        BAR_RADIUS_KLY * 1.05 +
        Math.pow(u, 0.82) * (GALAXY_RADIUS_KLY * 0.82 - BAR_RADIUS_KLY);
      const baseArm = spiralArmAngle(r, arm, 0);
      angle = baseArm + 0.02 + gaussian(rand) * 0.075;
      size = 1.4 + rand() * 2.2;
      op = 0.42 + rand() * 0.28;
    }

    dustPos[i * 3] = r * Math.cos(angle);
    dustPos[i * 3 + 1] = 0;
    dustPos[i * 3 + 2] = r * Math.sin(angle);
    dustRadius[i] = r;
    dustAngle[i] = angle;
    dustHeight[i] = gaussian(rand) * 0.12;
    dustSize[i] = size;
    dustOpacity[i] = op;
    dustSeed[i] = rand();
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('aRadius', new THREE.BufferAttribute(dustRadius, 1));
  dustGeo.setAttribute('aAngle', new THREE.BufferAttribute(dustAngle, 1));
  dustGeo.setAttribute('aHeight', new THREE.BufferAttribute(dustHeight, 1));
  dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1));
  dustGeo.setAttribute('aOpacity', new THREE.BufferAttribute(dustOpacity, 1));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dustSeed, 1));
  dustGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 75);
  disposables.push(dustGeo);

  const dustMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTimeMyr: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uFade: { value: 1.0 },
    },
    vertexShader: DUST_LANE_VERTEX_SHADER,
    fragmentShader: DUST_LANE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  disposables.push(dustMaterial);

  const dustPoints = new THREE.Points(dustGeo, dustMaterial);
  dustPoints.frustumCulled = false;
  dustPoints.renderOrder = 1;
  root.add(dustPoints);

  // -------------------------------------------------------------------------
  // 3. DISTINCT PINK-RED HII EMISSION NEBULAE KNOTS ALONG SPIRAL ARMS
  // -------------------------------------------------------------------------
  const NEBULA_KNOTS = 110;
  const PUFFS_PER_KNOT = 28;
  const NEBULA_COUNT = NEBULA_KNOTS * PUFFS_PER_KNOT;
  const nebPos = new Float32Array(NEBULA_COUNT * 3);
  const nebRadius = new Float32Array(NEBULA_COUNT);
  const nebAngle = new Float32Array(NEBULA_COUNT);
  const nebHeight = new Float32Array(NEBULA_COUNT);
  const nebSize = new Float32Array(NEBULA_COUNT);
  const nebColor = new Float32Array(NEBULA_COUNT * 3);
  const nebOpacity = new Float32Array(NEBULA_COUNT);
  const nebSeed = new Float32Array(NEBULA_COUNT);

  let ni = 0;
  for (let k = 0; k < NEBULA_KNOTS; k++) {
    const arm: 0 | 1 = (k & 1) === 0 ? 0 : 1;
    const u = rand();
    const knotR =
      BAR_RADIUS_KLY * 0.96 +
      Math.pow(u, 0.80) * (GALAXY_RADIUS_KLY * 0.86 - BAR_RADIUS_KLY * 0.96);
    const knotBaseAngle = spiralArmAngle(knotR, arm, 0) - 0.025 + gaussian(rand) * 0.048;
    const knotScale = 0.75 + rand() * 0.95;

    for (let p = 0; p < PUFFS_PER_KNOT; p++) {
      const r = Math.max(BAR_RADIUS_KLY * 0.9, knotR + gaussian(rand) * 0.42 * knotScale);
      const angle = knotBaseAngle + gaussian(rand) * 0.018 * knotScale;

      nebPos[ni * 3] = r * Math.cos(angle);
      nebPos[ni * 3 + 1] = 0;
      nebPos[ni * 3 + 2] = r * Math.sin(angle);
      nebRadius[ni] = r;
      nebAngle[ni] = angle;
      nebHeight[ni] = gaussian(rand) * 0.09;
      nebSize[ni] = (0.75 + rand() * 1.35) * knotScale;

      // Vivid H-alpha crimson-pink & rose emission colours
      const variant = rand();
      if (variant < 0.72) {
        nebColor[ni * 3] = 1.0;
        nebColor[ni * 3 + 1] = 0.14 + rand() * 0.14;
        nebColor[ni * 3 + 2] = 0.42 + rand() * 0.18;
      } else {
        nebColor[ni * 3] = 0.96;
        nebColor[ni * 3 + 1] = 0.18 + rand() * 0.10;
        nebColor[ni * 3 + 2] = 0.28 + rand() * 0.14;
      }

      nebOpacity[ni] = (0.045 + rand() * 0.065) * (1.0 - 0.25 * (r / GALAXY_RADIUS_KLY));
      nebSeed[ni] = rand();
      ni++;
    }
  }

  const nebulaGeo = new THREE.BufferGeometry();
  nebulaGeo.setAttribute('position', new THREE.BufferAttribute(nebPos, 3));
  nebulaGeo.setAttribute('aRadius', new THREE.BufferAttribute(nebRadius, 1));
  nebulaGeo.setAttribute('aAngle', new THREE.BufferAttribute(nebAngle, 1));
  nebulaGeo.setAttribute('aHeight', new THREE.BufferAttribute(nebHeight, 1));
  nebulaGeo.setAttribute('aSize', new THREE.BufferAttribute(nebSize, 1));
  nebulaGeo.setAttribute('aColor', new THREE.BufferAttribute(nebColor, 3));
  nebulaGeo.setAttribute('aOpacity', new THREE.BufferAttribute(nebOpacity, 1));
  nebulaGeo.setAttribute('aSeed', new THREE.BufferAttribute(nebSeed, 1));
  nebulaGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 75);
  disposables.push(nebulaGeo);

  const nebulaMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTimeMyr: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uFade: { value: 1.0 },
    },
    vertexShader: HII_NEBULA_VERTEX_SHADER,
    fragmentShader: HII_NEBULA_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  disposables.push(nebulaMaterial);

  const nebulaPoints = new THREE.Points(nebulaGeo, nebulaMaterial);
  nebulaPoints.frustumCulled = false;
  nebulaPoints.renderOrder = 2;
  root.add(nebulaPoints);

  // -------------------------------------------------------------------------
  // 4. COMPACT WARM GOLDEN-YELLOW GALACTIC CORE GLOW (NO WASHED-OUT HAZE)
  // -------------------------------------------------------------------------
  const coreGlowGroup = new THREE.Group();
  const coreTex = createRadialGlowTexture(
    'rgba(255, 240, 195, 0.95)',
    'rgba(255, 178, 72, 0.36)',
    'rgba(196, 98, 28, 0.04)',
    256
  );
  const outerHaloTex = createRadialGlowTexture(
    'rgba(255, 192, 92, 0.24)',
    'rgba(196, 108, 36, 0.08)',
    'rgba(0, 0, 0, 0)',
    256
  );
  disposables.push(coreTex, outerHaloTex);

  const innerCoreMat = new THREE.SpriteMaterial({
    map: coreTex,
    color: 0xffc86b,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const innerCoreSprite = new THREE.Sprite(innerCoreMat);
  innerCoreSprite.scale.set(8.2, 6.2, 1);
  innerCoreSprite.renderOrder = 2;
  coreGlowGroup.add(innerCoreSprite);

  const outerCoreMat = new THREE.SpriteMaterial({
    map: outerHaloTex,
    color: 0xe89238,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const outerCoreSprite = new THREE.Sprite(outerCoreMat);
  outerCoreSprite.scale.set(17.5, 12.5, 1);
  outerCoreSprite.renderOrder = 2;
  coreGlowGroup.add(outerCoreSprite);
  disposables.push(innerCoreMat, outerCoreMat);
  root.add(coreGlowGroup);

  // -------------------------------------------------------------------------
  // 5. CENTRAL SUPERMASSIVE BLACK HOLE (SAGITTARIUS A*)
  // -------------------------------------------------------------------------
  const smbhGroup = new THREE.Group();
  const SMBH_SCALE = 0.065;
  smbhGroup.scale.setScalar(SMBH_SCALE);

  const horizonGeo = new THREE.SphereGeometry(1.12, 40, 40);
  const horizonMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const horizonMesh = new THREE.Mesh(horizonGeo, horizonMat);
  smbhGroup.add(horizonMesh);

  const photonGeo = new THREE.TorusGeometry(1.22, 0.055, 16, 72);
  const photonMat = new THREE.MeshBasicMaterial({
    color: 0xffd28e,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const photonRing = new THREE.Mesh(photonGeo, photonMat);
  photonRing.rotation.x = Math.PI * 0.48;
  smbhGroup.add(photonRing);

  const discGeo = new THREE.PlaneGeometry(10.0, 10.0, 1, 1);
  discGeo.rotateX(-Math.PI / 2);
  const smbhDiscMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uRealTime: { value: 0 },
    },
    vertexShader: SMBH_DISC_VERTEX_SHADER,
    fragmentShader: SMBH_DISC_FRAGMENT_SHADER,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const discMesh = new THREE.Mesh(discGeo, smbhDiscMaterial);
  discMesh.rotation.z = 0.14;
  smbhGroup.add(discMesh);

  const lensedMesh = new THREE.Mesh(discGeo, smbhDiscMaterial);
  lensedMesh.rotation.x = Math.PI * 0.46;
  lensedMesh.scale.set(0.62, 0.62, 0.62);
  smbhGroup.add(lensedMesh);

  // Guaranteed-raycastable invisible picking sphere
  const smbhHitGeo = new THREE.SphereGeometry(1.1, 16, 16);
  const smbhHitMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    colorWrite: false,
    depthWrite: false,
  });
  const smbhHitMesh = new THREE.Mesh(smbhHitGeo, smbhHitMat);
  smbhHitMesh.userData = { pickType: 'blackhole' };
  root.add(smbhHitMesh);

  disposables.push(
    horizonGeo,
    horizonMat,
    photonGeo,
    photonMat,
    discGeo,
    smbhDiscMaterial,
    smbhHitGeo,
    smbhHitMat
  );
  root.add(smbhGroup);

  // -------------------------------------------------------------------------
  // 6. DEEP-SPACE BACKGROUND STARFIELD (CRISP PINPOINTS ON NEAR-BLACK SPACE)
  // -------------------------------------------------------------------------
  const BG_COUNT = 6_500;
  const bgPos = new Float32Array(BG_COUNT * 3);
  const bgCol = new Float32Array(BG_COUNT * 3);
  const bgRand = mulberry32(88412);

  for (let i = 0; i < BG_COUNT; i++) {
    const u = bgRand() * 2 - 1;
    const phi = bgRand() * Math.PI * 2;
    const rad = 380 + bgRand() * 260;
    const s = Math.sqrt(1 - u * u);
    bgPos[i * 3] = rad * s * Math.cos(phi);
    bgPos[i * 3 + 1] = rad * u;
    bgPos[i * 3 + 2] = rad * s * Math.sin(phi);

    const tint = bgRand();
    const bright = 0.12 + Math.pow(bgRand(), 3.6) * 0.68;
    if (tint < 0.28) {
      bgCol[i * 3] = 0.68 * bright;
      bgCol[i * 3 + 1] = 0.82 * bright;
      bgCol[i * 3 + 2] = 1.0 * bright;
    } else if (tint < 0.72) {
      bgCol[i * 3] = 0.92 * bright;
      bgCol[i * 3 + 1] = 0.94 * bright;
      bgCol[i * 3 + 2] = 0.98 * bright;
    } else {
      bgCol[i * 3] = 1.0 * bright;
      bgCol[i * 3 + 1] = 0.76 * bright;
      bgCol[i * 3 + 2] = 0.56 * bright;
    }
  }

  const bgGeo = new THREE.BufferGeometry();
  bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
  bgGeo.setAttribute('color', new THREE.BufferAttribute(bgCol, 3));
  const bgMat = new THREE.PointsMaterial({
    size: 1.15,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const backgroundStars = new THREE.Points(bgGeo, bgMat);
  backgroundStars.frustumCulled = false;
  disposables.push(bgGeo, bgMat);
  root.add(backgroundStars);

  // -------------------------------------------------------------------------
  // 7. 40 SELECTABLE NOTABLE STAR SYSTEM MARKERS & GALACTIC ORBIT LINES
  // -------------------------------------------------------------------------
  const notableMarkers: NotableMarkerHandle[] = [];
  const notableOrbitGroup = new THREE.Group();
  notableOrbitGroup.visible = false; // Hidden by default at start
  const markerPlaneGeo = new THREE.PlaneGeometry(1, 1);
  const hitSphereGeo = new THREE.SphereGeometry(0.65, 12, 12);
  const hitSphereMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    colorWrite: false,
    depthWrite: false,
  });
  disposables.push(markerPlaneGeo, hitSphereGeo, hitSphereMat);

  for (const sys of notableSystems) {
    const group = new THREE.Group();
    const specColor = new THREE.Color(sys.star.colourHex);

    const ringMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: specColor },
        uOpacity: { value: 0.32 },
        uHighlighted: { value: 0.0 },
      },
      vertexShader: MARKER_RING_VERTEX_SHADER,
      fragmentShader: MARKER_RING_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    disposables.push(ringMaterial);

    const ringMesh = new THREE.Mesh(markerPlaneGeo, ringMaterial);
    ringMesh.renderOrder = 4;
    group.add(ringMesh);

    const hitMesh = new THREE.Mesh(hitSphereGeo, hitSphereMat);
    hitMesh.userData = { pickType: 'notable', systemId: sys.id };
    group.add(hitMesh);

    root.add(group);

    // Galactic orbit trajectory preview circle (hidden unless user toggles Orbit lines ON)
    const segs = 128;
    const orbitPts: THREE.Vector3[] = [];
    const r = sys.star.orbit.radiusKly;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      orbitPts.push(new THREE.Vector3(r * Math.cos(a), 0, r * Math.sin(a)));
    }
    const orbitGeo = new THREE.BufferGeometry().setFromPoints(orbitPts);
    const orbitMat = new THREE.LineBasicMaterial({
      color: specColor,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const orbitLine = new THREE.Line(orbitGeo, orbitMat);
    orbitLine.visible = false;
    notableOrbitGroup.add(orbitLine);
    disposables.push(orbitGeo, orbitMat);

    notableMarkers.push({
      system: sys,
      group,
      ringMesh,
      ringMaterial,
      hitMesh,
      orbitLine,
    });
  }
  root.add(notableOrbitGroup);

  const starCache = new Map<number, StarData>();
  const starLookup: StarLookupStore = {
    orbitA,
    orbitB,
    orbitC,
    spectralIndices,
    regionIndices,
    getStarData(index: number): StarData {
      const cached = starCache.get(index);
      if (cached) return cached;

      const i4 = index * 4;
      const i2 = index * 2;
      const orbit: StarOrbitParams = {
        radiusKly: orbitA[i4],
        initialAngle: orbitA[i4 + 1],
        omega: orbitA[i4 + 2],
        epicycleAmp: orbitA[i4 + 3],
        epicycleFreq: orbitB[i4],
        verticalAmp: orbitB[i4 + 1],
        verticalFreq: orbitB[i4 + 2],
        phase: orbitB[i4 + 3],
        barFactor: orbitC[i2],
        armAffinity: orbitC[i2 + 1],
      };

      const spec = SPECTRAL_ORDER[spectralIndices[index]] ?? 'G';
      const region = REGION_NAMES[regionIndices[index]] ?? 'Thin disc';
      const data = buildStarDataFromAttributes(index, spec, orbit, region);

      if (starCache.size > 512) {
        const firstKey = starCache.keys().next().value;
        if (firstKey !== undefined) starCache.delete(firstKey);
      }
      starCache.set(index, data);
      return data;
    },
  };

  return {
    root,
    starPoints,
    starMaterial,
    pickingPoints,
    pickingMaterial,
    dustPoints,
    dustMaterial,
    nebulaPoints,
    nebulaMaterial,
    coreGlowGroup,
    smbhGroup,
    smbhDiscMaterial,
    smbhHitMesh,
    backgroundStars,
    notableMarkers,
    notableOrbitGroup,
    starLookup,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
