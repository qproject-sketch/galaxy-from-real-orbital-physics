export type SpectralClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M';

export type PlanetType =
  | 'Rocky'
  | 'Ocean'
  | 'Desert'
  | 'Gas giant'
  | 'Ice giant';

export interface SpectralClassMeta {
  code: SpectralClass;
  label: string;
  tempMinK: number;
  tempMaxK: number;
  displayTemp: string;
  hex: string;
  rgb: [number, number, number];
  massRange: [number, number];
  radiusRange: [number, number];
  luminosityRange: [number, number];
  ageRangeGyr: [number, number];
}

export interface StarOrbitParams {
  /** Guiding-centre radius in kly (1 world unit = 1,000 ly) */
  radiusKly: number;
  /** Initial orbital azimuth in radians */
  initialAngle: number;
  /** Circular angular velocity in rad/Myr */
  omega: number;
  /** Epicyclic radial amplitude in kly */
  epicycleAmp: number;
  /** Epicyclic frequency kappa in rad/Myr */
  epicycleFreq: number;
  /** Vertical oscillation amplitude in kly */
  verticalAmp: number;
  /** Vertical frequency nu in rad/Myr */
  verticalFreq: number;
  /** Epicyclic / vertical initial phase */
  phase: number;
  /** 0 = disc/arm star, 1 = bar-dominated orbit */
  barFactor: number;
  /** 0 = field star, >0 = spiral density wave arm affinity */
  armAffinity: number;
}

export interface StarData {
  kind: 'star';
  id: string;
  starIndex: number;
  catalogueName: string;
  spectralClass: SpectralClass;
  spectralSubtype: string; // e.g. G2V
  temperatureK: number;
  massSolar: number;
  radiusSolar: number;
  luminositySolar: number;
  ageGyr: number;
  distanceFromCentreLy: number;
  orbitalVelocityKms: number;
  orbitalPeriodMyr: number;
  region: 'Galactic core' | 'Central bar' | 'Spiral arm' | 'Thin disc' | 'Outer halo';
  isNotable: boolean;
  notableSystemId?: string;
  colourHex: string;
  orbit: StarOrbitParams;
}

export interface PlanetData {
  kind: 'planet';
  id: string;
  systemId: string;
  systemName: string;
  name: string;
  type: PlanetType;
  massEarth: number;
  radiusEarth: number;
  orbitalDistanceAU: number;
  orbitalPeriodDays: number;
  orbitalPeriodYears: number;
  surfaceTempK: number;
  moons: number;
  inHabitableZone: boolean;
  hasRings: boolean;
  ringTiltRad: number;
  axialTiltRad: number;
  rotationSpeed: number;
  initialAngle: number;
  eccentricity: number;
  seed: number;
  /** Visual radius in local planetary scene units */
  visualRadius: number;
  /** Visual orbit semi-major axis in local planetary scene units */
  visualOrbitRadius: number;
}

export interface NotableSystem {
  id: string;
  name: string;
  catalogueCode: string;
  description: string;
  star: StarData;
  planets: PlanetData[];
  habitableZoneInnerAU: number;
  habitableZoneOuterAU: number;
}

export interface BlackHoleData {
  kind: 'blackhole';
  id: 'sgr-a-star';
  name: string;
  catalogueName: string;
  massSolar: number;
  schwarzschildRadiusKm: number;
  schwarzschildRadiusAU: number;
  distanceFromCentreLy: number;
  description: string;
}

export type InspectableObject = StarData | PlanetData | BlackHoleData;

export interface HoverState {
  object: InspectableObject;
  x: number;
  y: number;
}

export interface ProjectedLabel {
  id: string;
  name: string;
  spectralClass: SpectralClass;
  x: number;
  y: number;
  visible: boolean;
  isActive: boolean;
  opacity: number;
}

export interface ScaleBarInfo {
  label: string;
  pixelWidth: number;
}

export interface VisualToggles {
  dust: boolean;
  nebulae: boolean;
  orbitLines: boolean;
  labels: boolean;
  bloom: boolean;
}
