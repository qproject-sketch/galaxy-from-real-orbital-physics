import {
  BlackHoleData,
  NotableSystem,
  PlanetData,
  PlanetType,
  SpectralClass,
  SpectralClassMeta,
  StarData,
  StarOrbitParams,
} from '../types/astronomy';
import {
  GALAXY_CONSTANTS,
  computeAngularVelocityRadPerMyr,
  computeCircularVelocityKms,
  computeEpicyclicFreqRadPerMyr,
  computeOrbitalPeriodMyr,
  computeVerticalFreqRadPerMyr,
  spiralArmAngle,
} from './galacticPotential';

/**
 * Deterministic fast PRNG (Mulberry32) so every star, notable system,
 * and procedural planet is reproducible across frames and sessions.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Accurate blackbody spectral class catalogue (O, B, A, F, G, K, M).
 * Colours match physically calibrated sRGB blackbody chromaticities.
 */
export const SPECTRAL_CLASSES: Record<SpectralClass, SpectralClassMeta> = {
  O: {
    code: 'O',
    label: 'O-type blue hypergiant',
    tempMinK: 30000,
    tempMaxK: 48000,
    displayTemp: '35,000 K',
    hex: '#9bb8ff',
    rgb: [0.608, 0.722, 1.0],
    massRange: [16.0, 60.0],
    radiusRange: [6.6, 18.0],
    luminosityRange: [30000, 650000],
    ageRangeGyr: [0.002, 0.015],
  },
  B: {
    code: 'B',
    label: 'B-type blue-white star',
    tempMinK: 10500,
    tempMaxK: 29500,
    displayTemp: '18,000 K',
    hex: '#b8ceff',
    rgb: [0.722, 0.808, 1.0],
    massRange: [2.1, 15.5],
    radiusRange: [1.8, 6.5],
    luminosityRange: [25, 28000],
    ageRangeGyr: [0.01, 0.18],
  },
  A: {
    code: 'A',
    label: 'A-type white star',
    tempMinK: 7500,
    tempMaxK: 10200,
    displayTemp: '8,800 K',
    hex: '#e2ecff',
    rgb: [0.886, 0.925, 1.0],
    massRange: [1.4, 2.1],
    radiusRange: [1.4, 1.85],
    luminosityRange: [5.0, 25.0],
    ageRangeGyr: [0.15, 1.2],
  },
  F: {
    code: 'F',
    label: 'F-type yellow-white star',
    tempMinK: 6000,
    tempMaxK: 7450,
    displayTemp: '6,600 K',
    hex: '#fff7e8',
    rgb: [1.0, 0.969, 0.91],
    massRange: [1.04, 1.4],
    radiusRange: [1.15, 1.45],
    luminosityRange: [1.5, 5.2],
    ageRangeGyr: [1.0, 4.2],
  },
  G: {
    code: 'G',
    label: 'G-type yellow dwarf',
    tempMinK: 5200,
    tempMaxK: 5980,
    displayTemp: '5,780 K',
    hex: '#ffe4b5',
    rgb: [1.0, 0.894, 0.71],
    massRange: [0.8, 1.04],
    radiusRange: [0.88, 1.15],
    luminosityRange: [0.6, 1.5],
    ageRangeGyr: [2.0, 9.2],
  },
  K: {
    code: 'K',
    label: 'K-type orange dwarf',
    tempMinK: 3750,
    tempMaxK: 5180,
    displayTemp: '4,400 K',
    hex: '#ffbe7d',
    rgb: [1.0, 0.745, 0.49],
    massRange: [0.45, 0.8],
    radiusRange: [0.68, 0.92],
    luminosityRange: [0.08, 0.6],
    ageRangeGyr: [3.5, 12.2],
  },
  M: {
    code: 'M',
    label: 'M-type red dwarf',
    tempMinK: 2500,
    tempMaxK: 3720,
    displayTemp: '3,200 K',
    hex: '#ff8a5c',
    rgb: [1.0, 0.541, 0.361],
    massRange: [0.09, 0.45],
    radiusRange: [0.15, 0.68],
    luminosityRange: [0.001, 0.08],
    ageRangeGyr: [4.0, 13.1],
  },
};

export const SPECTRAL_ORDER: SpectralClass[] = ['O', 'B', 'A', 'F', 'G', 'K', 'M'];

export const CENTRAL_BLACK_HOLE: BlackHoleData = {
  kind: 'blackhole',
  id: 'sgr-a-star',
  name: 'Sagittarius A*',
  catalogueName: 'Sgr A* (SMBH-001)',
  massSolar: 4.3e6,
  schwarzschildRadiusKm: 1.27e7,
  schwarzschildRadiusAU: 0.0849,
  distanceFromCentreLy: 0,
  description:
    'The supermassive black hole anchoring the galactic centre. Its immense gravitational well, combined with the Hernquist stellar bulge, drives the rapid inner orbital velocities of the central bar.',
};

/**
 * Sample a spectral class based on a Kroupa/Salpeter-inspired initial mass
 * function modulated by galactic environment (young OB stars in spiral arms,
 * evolved yellow-red K/M/G stars in the central bulge and bar).
 */
export function sampleSpectralClass(
  region: StarData['region'],
  rand: () => number
): SpectralClass {
  const u = rand();
  if (region === 'Spiral arm') {
    // Active star-forming arm: enriched with young O, B, A stars
    if (u < 0.075) return 'O';
    if (u < 0.27) return 'B';
    if (u < 0.48) return 'A';
    if (u < 0.65) return 'F';
    if (u < 0.78) return 'G';
    if (u < 0.90) return 'K';
    return 'M';
  }
  if (region === 'Galactic core' || region === 'Central bar') {
    // Old stellar population: dominated by yellow, orange, and red stars
    if (u < 0.002) return 'B';
    if (u < 0.02) return 'A';
    if (u < 0.12) return 'F';
    if (u < 0.34) return 'G';
    if (u < 0.70) return 'K';
    return 'M';
  }
  if (region === 'Outer halo') {
    // Metal-poor older halo stars
    if (u < 0.01) return 'A';
    if (u < 0.10) return 'F';
    if (u < 0.32) return 'G';
    if (u < 0.68) return 'K';
    return 'M';
  }
  // Thin disc: balanced IMF across all classes
  if (u < 0.008) return 'O';
  if (u < 0.045) return 'B';
  if (u < 0.13) return 'A';
  if (u < 0.27) return 'F';
  if (u < 0.46) return 'G';
  if (u < 0.72) return 'K';
  return 'M';
}

const CATALOGUE_PREFIXES = ['HD', 'HIP', 'TYC', 'GAIA', 'GJ', 'HR', 'BD'];

/**
 * Generates deterministic realistic astrophysical metadata for any of the
 * 320,000 stars on demand when hovered or clicked.
 */
export function buildStarDataFromAttributes(
  starIndex: number,
  spectralCode: SpectralClass,
  orbit: StarOrbitParams,
  region: StarData['region']
): StarData {
  const rng = mulberry32(starIndex * 2654435761 + 1013904223);
  const meta = SPECTRAL_CLASSES[spectralCode];
  const t = rng();

  const temperatureK = Math.round(
    meta.tempMinK + t * (meta.tempMaxK - meta.tempMinK)
  );
  const massSolar = Number(
    (meta.massRange[0] + Math.pow(t, 1.35) * (meta.massRange[1] - meta.massRange[0])).toFixed(2)
  );
  const radiusSolar = Number(
    (meta.radiusRange[0] + Math.pow(t, 1.15) * (meta.radiusRange[1] - meta.radiusRange[0])).toFixed(2)
  );
  const luminositySolar = Number(
    (
      meta.luminosityRange[0] *
      Math.pow(meta.luminosityRange[1] / meta.luminosityRange[0], t)
    ).toPrecision(3)
  );
  const ageGyr = Number(
    (meta.ageRangeGyr[0] + rng() * (meta.ageRangeGyr[1] - meta.ageRangeGyr[0])).toFixed(
      spectralCode === 'O' || spectralCode === 'B' ? 3 : 2
    )
  );

  const subDigit = Math.min(9, Math.max(0, Math.floor((1 - t) * 10)));
  const lumClass =
    region === 'Galactic core' && (spectralCode === 'K' || spectralCode === 'M') && rng() < 0.4
      ? 'III'
      : spectralCode === 'O' && rng() < 0.35
        ? 'Ia'
        : 'V';

  const prefix = CATALOGUE_PREFIXES[starIndex % CATALOGUE_PREFIXES.length];
  const number = 10000 + ((starIndex * 7919) % 889999);
  const catalogueName = `${prefix} ${number}`;

  const distanceFromCentreLy = Math.round(orbit.radiusKly * 1000);
  const orbitalVelocityKms = Number(
    computeCircularVelocityKms(orbit.radiusKly).toFixed(1)
  );
  const orbitalPeriodMyr = Number(
    computeOrbitalPeriodMyr(orbit.radiusKly).toFixed(1)
  );

  return {
    kind: 'star',
    id: `star-${starIndex}`,
    starIndex,
    catalogueName,
    spectralClass: spectralCode,
    spectralSubtype: `${spectralCode}${subDigit}${lumClass}`,
    temperatureK,
    massSolar,
    radiusSolar,
    luminositySolar,
    ageGyr,
    distanceFromCentreLy,
    orbitalVelocityKms,
    orbitalPeriodMyr,
    region,
    isNotable: false,
    colourHex: meta.hex,
    orbit,
  };
}

interface NotableSeed {
  name: string;
  catalogueCode: string;
  spectralClass: SpectralClass;
  spectralSubtype: string;
  temperatureK: number;
  massSolar: number;
  radiusSolar: number;
  luminositySolar: number;
  ageGyr: number;
  radiusKly: number;
  armIndex: 0 | 1 | 'bar' | 'disc';
  angleOffset: number;
  verticalAmp: number;
  planetCount: number;
  description: string;
}

const NOTABLE_SEEDS: NotableSeed[] = [
  {
    name: 'Sol',
    catalogueCode: 'Sol (G2V)',
    spectralClass: 'G',
    spectralSubtype: 'G2V',
    temperatureK: 5778,
    massSolar: 1.0,
    radiusSolar: 1.0,
    luminositySolar: 1.0,
    ageGyr: 4.6,
    radiusKly: 26.2,
    armIndex: 0,
    angleOffset: 0.24,
    verticalAmp: 0.18,
    planetCount: 8,
    description:
      'Our home yellow dwarf star orbiting along the inner edge of the Orion Spur, completing one galactic revolution every ~223 million years.',
  },
  {
    name: 'Alpha Centauri A',
    catalogueCode: 'Rigil Kentaurus',
    spectralClass: 'G',
    spectralSubtype: 'G2V',
    temperatureK: 5790,
    massSolar: 1.1,
    radiusSolar: 1.22,
    luminositySolar: 1.52,
    ageGyr: 5.3,
    radiusKly: 25.8,
    armIndex: 0,
    angleOffset: 0.14,
    verticalAmp: 0.16,
    planetCount: 4,
    description:
      'A luminous solar-type star in the local Orion Spur neighbourhood, hosting temperate rocky worlds and an outer ice giant.',
  },
  {
    name: 'Sirius',
    catalogueCode: 'Alpha Canis Majoris',
    spectralClass: 'A',
    spectralSubtype: 'A1V',
    temperatureK: 9940,
    massSolar: 2.06,
    radiusSolar: 1.71,
    luminositySolar: 25.4,
    ageGyr: 0.24,
    radiusKly: 26.9,
    armIndex: 0,
    angleOffset: 0.34,
    verticalAmp: 0.14,
    planetCount: 3,
    description:
      'A brilliant white main-sequence star radiating twenty-five times the luminosity of the Sun, with wide outer planetary orbits.',
  },
  {
    name: 'Vega',
    catalogueCode: 'Alpha Lyrae',
    spectralClass: 'A',
    spectralSubtype: 'A0V',
    temperatureK: 9602,
    massSolar: 2.13,
    radiusSolar: 2.36,
    luminositySolar: 40.1,
    ageGyr: 0.45,
    radiusKly: 24.4,
    armIndex: 0,
    angleOffset: -0.05,
    verticalAmp: 0.22,
    planetCount: 5,
    description:
      'Rapidly rotating blue-white star surrounded by a dusty debris architecture and wide gas-giant resonances.',
  },
  {
    name: 'Rigel',
    catalogueCode: 'Beta Orionis',
    spectralClass: 'B',
    spectralSubtype: 'B8Ia',
    temperatureK: 12100,
    massSolar: 21.0,
    radiusSolar: 15.8,
    luminositySolar: 120000,
    ageGyr: 0.008,
    radiusKly: 29.8,
    armIndex: 0,
    angleOffset: 0.04,
    verticalAmp: 0.12,
    planetCount: 4,
    description:
      'An immense blue supergiant illuminating the outer ridge of the Perseus spiral wave with intense ultraviolet radiation.',
  },
  {
    name: 'Betelgeuse',
    catalogueCode: 'Alpha Orionis',
    spectralClass: 'M',
    spectralSubtype: 'M1-2Ia',
    temperatureK: 3600,
    massSolar: 16.5,
    radiusSolar: 14.2,
    luminositySolar: 95000,
    ageGyr: 0.01,
    radiusKly: 28.4,
    armIndex: 0,
    angleOffset: -0.11,
    verticalAmp: 0.2,
    planetCount: 3,
    description:
      'A vast evolved red supergiant nearing the end of its nuclear life, bathed in warm crimson convective cells.',
  },
  {
    name: 'Deneb',
    catalogueCode: 'Alpha Cygni',
    spectralClass: 'A',
    spectralSubtype: 'A2Ia',
    temperatureK: 8525,
    massSolar: 19.0,
    radiusSolar: 13.5,
    luminositySolar: 196000,
    ageGyr: 0.012,
    radiusKly: 33.2,
    armIndex: 0,
    angleOffset: 0.06,
    verticalAmp: 0.16,
    planetCount: 4,
    description:
      'One of the most luminous A-type supergiants in the spiral disc, anchoring a bright star-forming spur.',
  },
  {
    name: 'Altair',
    catalogueCode: 'Alpha Aquilae',
    spectralClass: 'A',
    spectralSubtype: 'A7V',
    temperatureK: 7670,
    massSolar: 1.79,
    radiusSolar: 1.63,
    luminositySolar: 10.6,
    ageGyr: 1.1,
    radiusKly: 23.1,
    armIndex: 1,
    angleOffset: -0.22,
    verticalAmp: 0.25,
    planetCount: 5,
    description:
      'Fast-spinning white star in the inner disc with a compact suite of rocky and desert worlds.',
  },
  {
    name: 'Antares',
    catalogueCode: 'Alpha Scorpii',
    spectralClass: 'M',
    spectralSubtype: 'M1.5Iab',
    temperatureK: 3660,
    massSolar: 12.0,
    radiusSolar: 12.6,
    luminositySolar: 75000,
    ageGyr: 0.015,
    radiusKly: 18.6,
    armIndex: 1,
    angleOffset: 0.05,
    verticalAmp: 0.19,
    planetCount: 3,
    description:
      'A glowing red supergiant embedded near the inner Sagittarius-Carina spiral arm.',
  },
  {
    name: 'Polaris',
    catalogueCode: 'Alpha Ursae Minoris',
    spectralClass: 'F',
    spectralSubtype: 'F7Ib',
    temperatureK: 6015,
    massSolar: 5.4,
    radiusSolar: 8.2,
    luminositySolar: 1260,
    ageGyr: 0.07,
    radiusKly: 27.6,
    armIndex: 0,
    angleOffset: -0.28,
    verticalAmp: 0.35,
    planetCount: 5,
    description:
      'A yellow supergiant Cepheid variable oscillating gently above the galactic mid-plane.',
  },
  {
    name: 'Aldebaran',
    catalogueCode: 'Alpha Tauri',
    spectralClass: 'K',
    spectralSubtype: 'K5III',
    temperatureK: 3910,
    massSolar: 1.16,
    radiusSolar: 6.4,
    luminositySolar: 439,
    ageGyr: 6.4,
    radiusKly: 26.5,
    armIndex: 'disc',
    angleOffset: 1.85,
    verticalAmp: 0.32,
    planetCount: 4,
    description:
      'An evolved orange giant orbited by a massive ringed gas giant and scorched inner rocky planets.',
  },
  {
    name: 'Spica',
    catalogueCode: 'Alpha Virginis',
    spectralClass: 'B',
    spectralSubtype: 'B1III',
    temperatureK: 25300,
    massSolar: 11.4,
    radiusSolar: 7.4,
    luminositySolar: 20500,
    ageGyr: 0.012,
    radiusKly: 21.8,
    armIndex: 1,
    angleOffset: 0.03,
    verticalAmp: 0.14,
    planetCount: 3,
    description:
      'A blistering hot B-type blue star riding the leading shock front of the primary spiral density wave.',
  },
  {
    name: 'Arcturus',
    catalogueCode: 'Alpha Boötis',
    spectralClass: 'K',
    spectralSubtype: 'K1.5III',
    temperatureK: 4286,
    massSolar: 1.08,
    radiusSolar: 5.5,
    luminositySolar: 170,
    ageGyr: 7.1,
    radiusKly: 24.8,
    armIndex: 'disc',
    angleOffset: 3.9,
    verticalAmp: 0.95,
    planetCount: 4,
    description:
      'An ancient thick-disc orange giant on a steep vertical oscillation through the galactic plane.',
  },
  {
    name: 'Capella',
    catalogueCode: 'Alpha Aurigae',
    spectralClass: 'G',
    spectralSubtype: 'G8III',
    temperatureK: 4970,
    massSolar: 2.57,
    radiusSolar: 4.8,
    luminositySolar: 78.7,
    ageGyr: 0.62,
    radiusKly: 27.1,
    armIndex: 0,
    angleOffset: 0.45,
    verticalAmp: 0.24,
    planetCount: 6,
    description:
      'A bright golden giant surrounded by a rich six-world planetary architecture.',
  },
  {
    name: 'Procyon',
    catalogueCode: 'Alpha Canis Minoris',
    spectralClass: 'F',
    spectralSubtype: 'F5IV',
    temperatureK: 6530,
    massSolar: 1.5,
    radiusSolar: 2.04,
    luminositySolar: 6.93,
    ageGyr: 1.87,
    radiusKly: 25.4,
    armIndex: 'disc',
    angleOffset: 0.62,
    verticalAmp: 0.18,
    planetCount: 5,
    description:
      'A yellow-white subgiant whose broad habitable zone cradles a temperate ocean world.',
  },
  {
    name: 'Fomalhaut',
    catalogueCode: 'Alpha Piscis Austrini',
    spectralClass: 'A',
    spectralSubtype: 'A3V',
    temperatureK: 8590,
    massSolar: 1.92,
    radiusSolar: 1.84,
    luminositySolar: 16.6,
    ageGyr: 0.44,
    radiusKly: 26.0,
    armIndex: 1,
    angleOffset: 0.19,
    verticalAmp: 0.21,
    planetCount: 4,
    description:
      'A youthful white star famous for its sculpted dust ring and wide-orbit gas giants.',
  },
  {
    name: 'Achernar',
    catalogueCode: 'Alpha Eridani',
    spectralClass: 'B',
    spectralSubtype: 'B6Vep',
    temperatureK: 15000,
    massSolar: 6.7,
    radiusSolar: 7.3,
    luminositySolar: 3150,
    ageGyr: 0.037,
    radiusKly: 22.9,
    armIndex: 0,
    angleOffset: -0.02,
    verticalAmp: 0.16,
    planetCount: 3,
    description:
      'An oblate, intensely luminous B-type star racing along the inner spiral crest.',
  },
  {
    name: 'Canopus',
    catalogueCode: 'Alpha Carinae',
    spectralClass: 'A',
    spectralSubtype: 'A9II',
    temperatureK: 7400,
    massSolar: 8.0,
    radiusSolar: 9.2,
    luminositySolar: 10700,
    ageGyr: 0.032,
    radiusKly: 28.9,
    armIndex: 1,
    angleOffset: -0.06,
    verticalAmp: 0.17,
    planetCount: 5,
    description:
      'A luminous white-yellow bright giant acting as a navigational beacon in the Carina sector.',
  },
  {
    name: 'Kepler-186',
    catalogueCode: 'KOI-571',
    spectralClass: 'M',
    spectralSubtype: 'M1V',
    temperatureK: 3755,
    massSolar: 0.54,
    radiusSolar: 0.52,
    luminositySolar: 0.055,
    ageGyr: 4.0,
    radiusKly: 24.9,
    armIndex: 0,
    angleOffset: 0.31,
    verticalAmp: 0.22,
    planetCount: 5,
    description:
      'A quiet red dwarf harbouring five tightly packed terrestrial planets, with its outermost rocky world inside the habitable zone.',
  },
  {
    name: 'TRAPPIST-1',
    catalogueCode: '2MASS J2306-0502',
    spectralClass: 'M',
    spectralSubtype: 'M8V',
    temperatureK: 2566,
    massSolar: 0.09,
    radiusSolar: 0.12,
    luminositySolar: 0.00055,
    ageGyr: 7.6,
    radiusKly: 26.4,
    armIndex: 'disc',
    angleOffset: 2.35,
    verticalAmp: 0.28,
    planetCount: 7,
    description:
      'An ultra-cool red dwarf encircled by seven resonant Earth-sized worlds, three lying within its compact habitable zone.',
  },
  {
    name: 'Tau Ceti',
    catalogueCode: 'HD 10700',
    spectralClass: 'G',
    spectralSubtype: 'G8V',
    temperatureK: 5344,
    massSolar: 0.78,
    radiusSolar: 0.79,
    luminositySolar: 0.52,
    ageGyr: 5.8,
    radiusKly: 26.1,
    armIndex: 'disc',
    angleOffset: 4.75,
    verticalAmp: 0.26,
    planetCount: 6,
    description:
      'A metal-poor, remarkably stable G-type dwarf hosting super-Earths and an extensive outer belt.',
  },
  {
    name: 'Epsilon Eridani',
    catalogueCode: 'Ran (HD 22049)',
    spectralClass: 'K',
    spectralSubtype: 'K2V',
    temperatureK: 5084,
    massSolar: 0.82,
    radiusSolar: 0.74,
    luminositySolar: 0.34,
    ageGyr: 0.8,
    radiusKly: 26.7,
    armIndex: 0,
    angleOffset: 0.42,
    verticalAmp: 0.15,
    planetCount: 5,
    description:
      'A young orange dwarf orbited by a Jupiter-class ringed giant and inner rocky proto-worlds.',
  },
  {
    name: '51 Pegasi',
    catalogueCode: 'Helvetios',
    spectralClass: 'G',
    spectralSubtype: 'G2IV',
    temperatureK: 5793,
    massSolar: 1.11,
    radiusSolar: 1.24,
    luminositySolar: 1.36,
    ageGyr: 6.1,
    radiusKly: 25.1,
    armIndex: 'disc',
    angleOffset: 5.4,
    verticalAmp: 0.24,
    planetCount: 4,
    description:
      'A Sun-like star famous for hosting a close-in hot gas giant alongside temperate outer worlds.',
  },
  {
    name: 'Gliese 581',
    catalogueCode: 'HO Librae',
    spectralClass: 'M',
    spectralSubtype: 'M3V',
    temperatureK: 3480,
    massSolar: 0.31,
    radiusSolar: 0.3,
    luminositySolar: 0.013,
    ageGyr: 8.2,
    radiusKly: 23.6,
    armIndex: 'disc',
    angleOffset: 1.12,
    verticalAmp: 0.31,
    planetCount: 5,
    description:
      'A long-lived red dwarf with a compact multi-planet system straddling the liquid-water habitable zone.',
  },
  {
    name: 'Eta Carinae',
    catalogueCode: 'HD 93308',
    spectralClass: 'O',
    spectralSubtype: 'O3Ia',
    temperatureK: 37200,
    massSolar: 58.0,
    radiusSolar: 17.5,
    luminositySolar: 580000,
    ageGyr: 0.003,
    radiusKly: 22.4,
    armIndex: 1,
    angleOffset: 0.01,
    verticalAmp: 0.09,
    planetCount: 2,
    description:
      'A colossal luminous blue hypergiant embedded in the star-forming HII nurseries of the Carina spiral arm.',
  },
  {
    name: 'Naos',
    catalogueCode: 'Zeta Puppis',
    spectralClass: 'O',
    spectralSubtype: 'O4If',
    temperatureK: 40000,
    massSolar: 42.0,
    radiusSolar: 14.0,
    luminositySolar: 440000,
    ageGyr: 0.004,
    radiusKly: 31.4,
    armIndex: 0,
    angleOffset: -0.01,
    verticalAmp: 0.11,
    planetCount: 2,
    description:
      'A blazing O-type supergiant carved out of dense molecular gas along the outer spiral density wave.',
  },
  {
    name: 'Alnilam',
    catalogueCode: 'Epsilon Orionis',
    spectralClass: 'B',
    spectralSubtype: 'B0Ia',
    temperatureK: 27500,
    massSolar: 34.0,
    radiusSolar: 13.8,
    luminositySolar: 375000,
    ageGyr: 0.005,
    radiusKly: 34.8,
    armIndex: 0,
    angleOffset: 0.02,
    verticalAmp: 0.13,
    planetCount: 3,
    description:
      'An ultra-luminous blue supergiant illuminating nearby spiral arm dust lanes.',
  },
  {
    name: 'Scutum Prime',
    catalogueCode: 'Sct-402 A',
    spectralClass: 'O',
    spectralSubtype: 'O6V',
    temperatureK: 38500,
    massSolar: 31.0,
    radiusSolar: 10.4,
    luminositySolar: 210000,
    ageGyr: 0.004,
    radiusKly: 14.2,
    armIndex: 0,
    angleOffset: 0.02,
    verticalAmp: 0.12,
    planetCount: 3,
    description:
      'A fierce blue star cluster beacon right where the central galactic bar feeds into the Scutum-Centaurus spiral arm.',
  },
  {
    name: 'Perseus Beacon',
    catalogueCode: 'Per-881 B',
    spectralClass: 'B',
    spectralSubtype: 'B2V',
    temperatureK: 21400,
    massSolar: 9.8,
    radiusSolar: 5.4,
    luminositySolar: 5800,
    ageGyr: 0.022,
    radiusKly: 37.5,
    armIndex: 1,
    angleOffset: 0.03,
    verticalAmp: 0.14,
    planetCount: 4,
    description:
      'A young blue-white star marking the sweeping outer arc of the opposite logarithmic spiral arm.',
  },
  {
    name: 'Norma Outpost',
    catalogueCode: 'Nor-219 G',
    spectralClass: 'F',
    spectralSubtype: 'F3V',
    temperatureK: 6780,
    massSolar: 1.32,
    radiusSolar: 1.38,
    luminositySolar: 3.4,
    ageGyr: 2.4,
    radiusKly: 16.4,
    armIndex: 1,
    angleOffset: -0.04,
    verticalAmp: 0.18,
    planetCount: 6,
    description:
      'A bright yellow-white star orbiting swiftly near the inner Norma arm with an ocean world in its habitable zone.',
  },
  {
    name: 'Bar Tip Alpha',
    catalogueCode: 'GalBar-01',
    spectralClass: 'K',
    spectralSubtype: 'K0III',
    temperatureK: 4720,
    massSolar: 1.9,
    radiusSolar: 5.2,
    luminositySolar: 64.0,
    ageGyr: 5.9,
    radiusKly: 10.6,
    armIndex: 'bar',
    angleOffset: 0.04,
    verticalAmp: 0.42,
    planetCount: 4,
    description:
      'A golden giant tracing an elongated resonant orbit at the leading tip of the central galactic bar.',
  },
  {
    name: 'Bar Tip Beta',
    catalogueCode: 'GalBar-02',
    spectralClass: 'G',
    spectralSubtype: 'G5III',
    temperatureK: 5150,
    massSolar: 1.65,
    radiusSolar: 4.1,
    luminositySolar: 42.0,
    ageGyr: 6.8,
    radiusKly: 10.4,
    armIndex: 'bar',
    angleOffset: Math.PI + 0.05,
    verticalAmp: 0.48,
    planetCount: 5,
    description:
      'An evolved yellow star anchoring the opposite end of the rotating galactic bar.',
  },
  {
    name: 'Bulge Sentinel',
    catalogueCode: 'GC-1104 K',
    spectralClass: 'K',
    spectralSubtype: 'K3III',
    temperatureK: 4180,
    massSolar: 1.24,
    radiusSolar: 6.1,
    luminositySolar: 112.0,
    ageGyr: 9.8,
    radiusKly: 5.2,
    armIndex: 'bar',
    angleOffset: 0.72,
    verticalAmp: 1.1,
    planetCount: 3,
    description:
      'An ancient inner-bulge giant whipping around the galactic core on a rapid 48-million-year orbit.',
  },
  {
    name: 'Core Warden',
    catalogueCode: 'Sgr-042 M',
    spectralClass: 'K',
    spectralSubtype: 'K4III',
    temperatureK: 4050,
    massSolar: 1.12,
    radiusSolar: 5.8,
    luminositySolar: 92.0,
    ageGyr: 10.4,
    radiusKly: 3.1,
    armIndex: 'bar',
    angleOffset: 2.4,
    verticalAmp: 0.85,
    planetCount: 2,
    description:
      'Deep inside the central Hernquist bulge, experiencing immense stellar density and rapid differential precession.',
  },
  {
    name: 'Cygnus Haven',
    catalogueCode: 'Cyg-714 G',
    spectralClass: 'G',
    spectralSubtype: 'G4V',
    temperatureK: 5640,
    massSolar: 0.96,
    radiusSolar: 0.94,
    luminositySolar: 0.86,
    ageGyr: 4.9,
    radiusKly: 36.2,
    armIndex: 0,
    angleOffset: 0.08,
    verticalAmp: 0.2,
    planetCount: 7,
    description:
      'A calm solar analogue in the outer spiral arm with seven diverse planets including two ringed gas giants.',
  },
  {
    name: 'Vespera',
    catalogueCode: 'HD 284910',
    spectralClass: 'F',
    spectralSubtype: 'F8V',
    temperatureK: 6180,
    massSolar: 1.15,
    radiusSolar: 1.19,
    luminositySolar: 1.84,
    ageGyr: 3.1,
    radiusKly: 31.0,
    armIndex: 1,
    angleOffset: 0.09,
    verticalAmp: 0.23,
    planetCount: 6,
    description:
      'A warm yellow-white star whose habitable zone encloses a lush ocean planet and an arid desert neighbour.',
  },
  {
    name: 'Aurelia',
    catalogueCode: 'HD 319044',
    spectralClass: 'K',
    spectralSubtype: 'K1V',
    temperatureK: 5120,
    massSolar: 0.85,
    radiusSolar: 0.81,
    luminositySolar: 0.41,
    ageGyr: 6.2,
    radiusKly: 19.8,
    armIndex: 0,
    angleOffset: -0.08,
    verticalAmp: 0.21,
    planetCount: 5,
    description:
      'An orange dwarf bathing its inner ocean world in warm amber starlight.',
  },
  {
    name: 'Helios Major',
    catalogueCode: 'HD 501292',
    spectralClass: 'G',
    spectralSubtype: 'G0V',
    temperatureK: 5940,
    massSolar: 1.07,
    radiusSolar: 1.11,
    luminositySolar: 1.38,
    ageGyr: 3.8,
    radiusKly: 41.2,
    armIndex: 1,
    angleOffset: -0.05,
    verticalAmp: 0.28,
    planetCount: 6,
    description:
      'Located far out on the flat dark-matter rotation plateau, still cruising at over 215 km/s.',
  },
  {
    name: 'Outer Rim IX',
    catalogueCode: 'ORX-009 B',
    spectralClass: 'B',
    spectralSubtype: 'B4V',
    temperatureK: 16800,
    massSolar: 5.6,
    radiusSolar: 3.9,
    luminositySolar: 1120,
    ageGyr: 0.045,
    radiusKly: 45.6,
    armIndex: 0,
    angleOffset: 0.02,
    verticalAmp: 0.34,
    planetCount: 4,
    description:
      'A frontier blue star near the galactic outskirts where dark-matter halo gravity dominates the flat rotation curve.',
  },
  {
    name: 'Sovereign Reach',
    catalogueCode: 'HLO-992 F',
    spectralClass: 'F',
    spectralSubtype: 'F6V',
    temperatureK: 6410,
    massSolar: 1.26,
    radiusSolar: 1.29,
    luminositySolar: 2.55,
    ageGyr: 2.7,
    radiusKly: 43.4,
    armIndex: 'disc',
    angleOffset: 2.95,
    verticalAmp: 0.72,
    planetCount: 5,
    description:
      'An outer-disc star soaring high above the spiral plane with a panoramic view of the galactic core.',
  },
];

const ROMAN_NUMERALS = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];

function buildSolPlanets(systemId: string): PlanetData[] {
  const specs: Array<{
    name: string;
    type: PlanetType;
    massEarth: number;
    radiusEarth: number;
    au: number;
    tempK: number;
    moons: number;
    hz: boolean;
    rings: boolean;
    tiltDeg: number;
    ecc: number;
    visualR: number;
    visualOrbit: number;
  }> = [
    { name: 'Mercury', type: 'Rocky', massEarth: 0.055, radiusEarth: 0.38, au: 0.39, tempK: 440, moons: 0, hz: false, rings: false, tiltDeg: 0.03, ecc: 0.205, visualR: 0.24, visualOrbit: 4.0 },
    { name: 'Venus', type: 'Desert', massEarth: 0.815, radiusEarth: 0.95, au: 0.72, tempK: 737, moons: 0, hz: false, rings: false, tiltDeg: 177.4, ecc: 0.007, visualR: 0.42, visualOrbit: 5.8 },
    { name: 'Earth', type: 'Ocean', massEarth: 1.0, radiusEarth: 1.0, au: 1.0, tempK: 288, moons: 1, hz: true, rings: false, tiltDeg: 23.4, ecc: 0.017, visualR: 0.45, visualOrbit: 7.9 },
    { name: 'Mars', type: 'Desert', massEarth: 0.107, radiusEarth: 0.53, au: 1.52, tempK: 210, moons: 2, hz: true, rings: false, tiltDeg: 25.2, ecc: 0.093, visualR: 0.32, visualOrbit: 10.2 },
    { name: 'Jupiter', type: 'Gas giant', massEarth: 317.8, radiusEarth: 11.2, au: 5.2, tempK: 165, moons: 95, hz: false, rings: true, tiltDeg: 3.1, ecc: 0.049, visualR: 1.15, visualOrbit: 14.5 },
    { name: 'Saturn', type: 'Gas giant', massEarth: 95.2, radiusEarth: 9.45, au: 9.58, tempK: 134, moons: 146, hz: false, rings: true, tiltDeg: 26.7, ecc: 0.056, visualR: 0.98, visualOrbit: 19.6 },
    { name: 'Uranus', type: 'Ice giant', massEarth: 14.5, radiusEarth: 4.01, au: 19.2, tempK: 76, moons: 28, hz: false, rings: true, tiltDeg: 97.8, ecc: 0.046, visualR: 0.68, visualOrbit: 24.4 },
    { name: 'Neptune', type: 'Ice giant', massEarth: 17.1, radiusEarth: 3.88, au: 30.05, tempK: 72, moons: 16, hz: false, rings: false, tiltDeg: 28.3, ecc: 0.009, visualR: 0.66, visualOrbit: 28.8 },
  ];

  return specs.map((p, idx) => {
    // Kepler's third law: T_years = sqrt(a^3 / M_star)
    const periodYears = Math.pow(p.au, 1.5);
    return {
      kind: 'planet',
      id: `${systemId}-planet-${idx}`,
      systemId,
      systemName: 'Sol',
      name: p.name,
      type: p.type,
      massEarth: p.massEarth,
      radiusEarth: p.radiusEarth,
      orbitalDistanceAU: p.au,
      orbitalPeriodYears: Number(periodYears.toFixed(2)),
      orbitalPeriodDays: Math.round(periodYears * 365.25),
      surfaceTempK: p.tempK,
      moons: p.moons,
      inHabitableZone: p.hz,
      hasRings: p.rings,
      ringTiltRad: (p.tiltDeg * Math.PI) / 180,
      axialTiltRad: (p.tiltDeg * Math.PI) / 180,
      rotationSpeed: 0.35 + (idx % 3) * 0.18,
      initialAngle: idx * 1.15 + 0.4,
      eccentricity: p.ecc,
      seed: 1000 + idx * 73,
      visualRadius: p.visualR,
      visualOrbitRadius: p.visualOrbit,
    };
  });
}

function buildProceduralPlanets(
  systemId: string,
  systemName: string,
  star: StarData,
  count: number,
  seed: number
): { planets: PlanetData[]; hzInner: number; hzOuter: number } {
  const rng = mulberry32(seed);
  // Conservative habitable zone scaling with sqrt(L)
  const sqrtL = Math.sqrt(Math.max(star.luminositySolar, 0.0005));
  const hzInner = Number((0.92 * sqrtL).toFixed(3));
  const hzOuter = Number((1.62 * sqrtL).toFixed(3));

  const planets: PlanetData[] = [];
  // Inner orbital scale adapts to stellar luminosity so temperatures span realistic regimes
  const baseAU = Math.max(0.03, Math.min(2.8, 0.32 * Math.pow(star.luminositySolar, 0.34)));
  let currentAU = baseAU * (0.75 + rng() * 0.45);

  for (let i = 0; i < count; i++) {
    if (i > 0) {
      currentAU *= 1.52 + rng() * 0.58;
    }
    const au = Number(currentAU.toFixed(currentAU < 1 ? 3 : 2));
    // Kepler's third law: T = sqrt(a^3 / M_star) = a^1.5 / sqrt(M_star)
    const periodYears = Math.pow(au, 1.5) / Math.sqrt(Math.max(star.massSolar, 0.08));
    const periodDays = Math.max(1, Math.round(periodYears * 365.25));

    // Equilibrium temperature with greenhouse factor
    const eqTemp = 278 * Math.pow(star.luminositySolar, 0.25) / Math.sqrt(Math.max(au, 0.01));
    const surfaceTempK = Math.round(Math.max(35, Math.min(2400, eqTemp * (0.92 + rng() * 0.25))));
    const inHabitableZone = au >= hzInner * 0.85 && au <= hzOuter * 1.08;

    // Assign realistic planetary type based on orbital thermal zone
    let type: PlanetType;
    if (inHabitableZone) {
      type = rng() < 0.62 ? 'Ocean' : rng() < 0.82 ? 'Rocky' : 'Desert';
    } else if (surfaceTempK > 420) {
      type = rng() < 0.55 ? 'Rocky' : rng() < 0.88 ? 'Desert' : 'Gas giant';
    } else if (surfaceTempK < 110) {
      type = rng() < 0.58 ? 'Ice giant' : 'Gas giant';
    } else {
      type = rng() < 0.52 ? 'Gas giant' : rng() < 0.78 ? 'Ice giant' : 'Rocky';
    }

    let massEarth: number;
    let radiusEarth: number;
    let moons: number;
    let hasRings = false;
    let visualRadius: number;

    switch (type) {
      case 'Rocky':
        massEarth = Number((0.15 + rng() * 2.6).toFixed(2));
        radiusEarth = Number((0.45 + Math.pow(massEarth, 0.28) * 0.55).toFixed(2));
        moons = rng() < 0.5 ? 0 : Math.floor(1 + rng() * 2);
        visualRadius = 0.28 + rng() * 0.16;
        break;
      case 'Desert':
        massEarth = Number((0.35 + rng() * 2.1).toFixed(2));
        radiusEarth = Number((0.65 + rng() * 0.65).toFixed(2));
        moons = Math.floor(rng() * 3);
        visualRadius = 0.33 + rng() * 0.16;
        break;
      case 'Ocean':
        massEarth = Number((0.8 + rng() * 2.8).toFixed(2));
        radiusEarth = Number((0.92 + rng() * 0.55).toFixed(2));
        moons = Math.floor(1 + rng() * 2);
        visualRadius = 0.42 + rng() * 0.14;
        break;
      case 'Gas giant':
        massEarth = Number((45 + rng() * 480).toFixed(1));
        radiusEarth = Number((7.5 + rng() * 5.8).toFixed(2));
        moons = Math.floor(14 + rng() * 92);
        hasRings = rng() < 0.72;
        visualRadius = 0.86 + rng() * 0.34;
        break;
      case 'Ice giant':
        massEarth = Number((10 + rng() * 26).toFixed(1));
        radiusEarth = Number((3.2 + rng() * 2.2).toFixed(2));
        moons = Math.floor(4 + rng() * 26);
        hasRings = rng() < 0.42;
        visualRadius = 0.58 + rng() * 0.2;
        break;
    }

    const visualOrbitRadius = 4.2 + i * 3.45 + (type === 'Gas giant' ? 0.55 : 0);

    planets.push({
      kind: 'planet',
      id: `${systemId}-planet-${i}`,
      systemId,
      systemName,
      name: `${systemName} ${ROMAN_NUMERALS[i] ?? i + 1}`,
      type,
      massEarth,
      radiusEarth,
      orbitalDistanceAU: au,
      orbitalPeriodYears: Number(periodYears.toFixed(periodYears < 1 ? 3 : 2)),
      orbitalPeriodDays: periodDays,
      surfaceTempK,
      moons,
      inHabitableZone,
      hasRings,
      ringTiltRad: (0.12 + rng() * 0.45) * (rng() < 0.5 ? 1 : -1),
      axialTiltRad: (0.08 + rng() * 0.52) * (rng() < 0.5 ? 1 : -1),
      rotationSpeed: 0.25 + rng() * 0.55,
      initialAngle: rng() * Math.PI * 2,
      eccentricity: Number((0.008 + rng() * 0.085).toFixed(3)),
      seed: Math.floor(rng() * 1e9),
      visualRadius,
      visualOrbitRadius,
    });
  }

  return { planets, hzInner, hzOuter };
}

/**
 * Generates the curated 40 notable star systems scattered across the galactic
 * disc, logarithmic spiral arms, central bar tips, and inner bulge.
 */
export function createNotableSystems(): NotableSystem[] {
  return NOTABLE_SEEDS.map((s, idx) => {
    const id = `notable-${idx}`;
    const meta = SPECTRAL_CLASSES[s.spectralClass];
    const r = s.radiusKly;

    let initialAngle: number;
    let barFactor = 0;
    let armAffinity = 0;
    let region: StarData['region'] = 'Thin disc';

    if (s.armIndex === 0 || s.armIndex === 1) {
      initialAngle = spiralArmAngle(r, s.armIndex, 0) + s.angleOffset;
      armAffinity = 0.85;
      region = 'Spiral arm';
    } else if (s.armIndex === 'bar') {
      initialAngle = GALAXY_CONSTANTS.BAR_PHASE_OFFSET + s.angleOffset;
      barFactor = r < 6 ? 0.65 : 0.9;
      region = r < 6 ? 'Galactic core' : 'Central bar';
    } else {
      initialAngle = s.angleOffset;
      region = r > 40 ? 'Outer halo' : 'Thin disc';
    }

    const omega = computeAngularVelocityRadPerMyr(r);
    const epicycleFreq = computeEpicyclicFreqRadPerMyr(r);
    const verticalFreq = computeVerticalFreqRadPerMyr(r);

    const orbit: StarOrbitParams = {
      radiusKly: r,
      initialAngle,
      omega,
      epicycleAmp: 0.15 + (idx % 5) * 0.07,
      epicycleFreq,
      verticalAmp: s.verticalAmp,
      verticalFreq,
      phase: idx * 1.71,
      barFactor,
      armAffinity,
    };

    const star: StarData = {
      kind: 'star',
      id,
      starIndex: -1 - idx,
      catalogueName: s.name,
      spectralClass: s.spectralClass,
      spectralSubtype: s.spectralSubtype,
      temperatureK: s.temperatureK,
      massSolar: s.massSolar,
      radiusSolar: s.radiusSolar,
      luminositySolar: s.luminositySolar,
      ageGyr: s.ageGyr,
      distanceFromCentreLy: Math.round(r * 1000),
      orbitalVelocityKms: Number(computeCircularVelocityKms(r).toFixed(1)),
      orbitalPeriodMyr: Number(computeOrbitalPeriodMyr(r).toFixed(1)),
      region,
      isNotable: true,
      notableSystemId: id,
      colourHex: meta.hex,
      orbit,
    };

    if (s.name === 'Sol') {
      return {
        id,
        name: s.name,
        catalogueCode: s.catalogueCode,
        description: s.description,
        star,
        planets: buildSolPlanets(id),
        habitableZoneInnerAU: 0.95,
        habitableZoneOuterAU: 1.67,
      };
    }

    const { planets, hzInner, hzOuter } = buildProceduralPlanets(
      id,
      s.name,
      star,
      s.planetCount,
      9001 + idx * 4999
    );

    return {
      id,
      name: s.name,
      catalogueCode: s.catalogueCode,
      description: s.description,
      star,
      planets,
      habitableZoneInnerAU: hzInner,
      habitableZoneOuterAU: hzOuter,
    };
  });
}
