import * as THREE from 'three';
import { StarOrbitParams } from '../types/astronomy';

/**
 * Galactic Gravitational Potential & Real Orbital Dynamics
 * --------------------------------------------------------
 * World-space convention:
 *   1 world unit = 1,000 light-years (1 kly)
 *   Galactic plane = X-Z plane (Y is vertical height above galactic plane)
 *   Time unit = 1 million years (1 Myr)
 *
 * Potential components:
 *   1. Central Supermassive Black Hole (softened Keplerian point mass)
 *   2. Galactic Bulge (Hernquist profile): Phi_b(r) = -G M_b / (r + a_b)
 *   3. Exponential-like Stellar Disc (Miyamoto-Nagai profile):
 *        Phi_d(R, z) = -G M_d / sqrt(R^2 + (a_d + sqrt(z^2 + b_d^2))^2)
 *   4. Dark-Matter Halo (NFW profile):
 *        Phi_h(r) = -(G M_h / r) * ln(1 + r / r_s)
 *
 * Units in potential calculation:
 *   Length in kly, Velocity in km/s.
 *   G in (km/s)^2 * kly / M_solar:
 *     G_pc = 4.30091e-3 (km/s)^2 * pc / M_solar
 *     1 kly = 306.60139 pc  =>  G_kly = G_pc / 306.60139 = 1.40277e-5 (km/s)^2 * kly / M_solar
 */

export const GALAXY_CONSTANTS = {
  /** Gravitational constant in (km/s)^2 * kly / M_solar */
  G_KLY: 1.40277e-5,

  /** Conversion factor: 1 km/s = 0.00333564 kly/Myr */
  KMS_TO_KLY_PER_MYR: 0.00333564,

  /** Supermassive Black Hole (Sagittarius A* analogue) */
  SMBH_MASS_SOLAR: 4.3e6,
  SMBH_SOFTENING_KLY: 0.08,

  /** Hernquist Bulge parameters */
  BULGE_MASS_SOLAR: 1.65e10,
  BULGE_SCALE_KLY: 2.3,

  /** Miyamoto-Nagai Disc parameters */
  DISC_MASS_SOLAR: 6.4e10,
  DISC_A_KLY: 12.2,
  DISC_B_KLY: 0.95,

  /** NFW Dark-Matter Halo parameters (calibrated for ~220 km/s flat curve) */
  HALO_MASS_SOLAR: 7.4e11,
  HALO_SCALE_KLY: 54.0,

  /** Bar & Two-Arm Logarithmic Spiral Density Wave */
  GALAXY_RADIUS_KLY: 52.0,
  BAR_RADIUS_KLY: 10.5,
  SPIRAL_PITCH_DEG: 12.0,
  /** k = cot(12 deg) ≈ 4.70463 */
  SPIRAL_K: 1 / Math.tan((12.0 * Math.PI) / 180),
  /** Pattern angular speed of bar + spiral density wave in rad/Myr (~26 km/s/kpc) */
  PATTERN_SPEED_RAD_PER_MYR: 0.0255,
  /** Bar initial orientation angle in radians */
  BAR_PHASE_OFFSET: 0.42,
} as const;

/**
 * Computes radial gravitational acceleration dPhi/dR in (km/s)^2 / kly
 * at cylindrical radius R (kly) in the mid-plane z = 0.
 */
export function computeRadialForce(R: number): number {
  const r = Math.max(R, 0.05);
  const {
    G_KLY,
    SMBH_MASS_SOLAR,
    SMBH_SOFTENING_KLY,
    BULGE_MASS_SOLAR,
    BULGE_SCALE_KLY,
    DISC_MASS_SOLAR,
    DISC_A_KLY,
    DISC_B_KLY,
    HALO_MASS_SOLAR,
    HALO_SCALE_KLY,
  } = GALAXY_CONSTANTS;

  // 1. Softened SMBH: dPhi/dr = G M_bh * r / (r^2 + eps^2)^(3/2)
  const r2Eps = r * r + SMBH_SOFTENING_KLY * SMBH_SOFTENING_KLY;
  const fSmbh = (G_KLY * SMBH_MASS_SOLAR * r) / Math.pow(r2Eps, 1.5);

  // 2. Hernquist Bulge: dPhi/dr = G M_b / (r + a_b)^2
  const denomB = r + BULGE_SCALE_KLY;
  const fBulge = (G_KLY * BULGE_MASS_SOLAR) / (denomB * denomB);

  // 3. Miyamoto-Nagai Disc (z = 0): dPhi/dR = G M_d * R / (R^2 + (a_d + b_d)^2)^(3/2)
  const ab = DISC_A_KLY + DISC_B_KLY;
  const fDisc = (G_KLY * DISC_MASS_SOLAR * r) / Math.pow(r * r + ab * ab, 1.5);

  // 4. NFW Dark-Matter Halo:
  //    dPhi/dr = G M_h * [ ln(1 + r/r_s) / r^2 - 1 / (r * (r + r_s)) ]
  const fHalo =
    G_KLY *
    HALO_MASS_SOLAR *
    (Math.log(1 + r / HALO_SCALE_KLY) / (r * r) - 1 / (r * (r + HALO_SCALE_KLY)));

  return fSmbh + fBulge + fDisc + fHalo;
}

/**
 * Circular orbital velocity v(r) = sqrt(r * dPhi/dr) in km/s.
 * Produces a realistic Milky Way rotation curve: steep inner rise,
 * plateau near ~220 km/s across 15–50 kly.
 */
export function computeCircularVelocityKms(R: number): number {
  const r = Math.max(R, 0.05);
  return Math.sqrt(r * computeRadialForce(r));
}

/**
 * Circular angular velocity omega(r) = v(r) / r in radians per Myr.
 */
export function computeAngularVelocityRadPerMyr(R: number): number {
  const r = Math.max(R, 0.12);
  const vKms = computeCircularVelocityKms(r);
  const vKlyPerMyr = vKms * GALAXY_CONSTANTS.KMS_TO_KLY_PER_MYR;
  return vKlyPerMyr / r;
}

/**
 * Orbital period T(r) = 2*pi / omega(r) in millions of years (Myr).
 */
export function computeOrbitalPeriodMyr(R: number): number {
  const omega = computeAngularVelocityRadPerMyr(R);
  return (2 * Math.PI) / Math.max(omega, 1e-5);
}

/**
 * Epicyclic frequency kappa(R) = sqrt(R * d(Omega^2)/dR + 4 * Omega^2) in rad/Myr.
 * Uses central finite difference for numerical smoothness.
 */
export function computeEpicyclicFreqRadPerMyr(R: number): number {
  const r = Math.max(R, 0.25);
  const dr = Math.max(0.02, r * 0.01);
  const om = computeAngularVelocityRadPerMyr(r);
  const omPlus = computeAngularVelocityRadPerMyr(r + dr);
  const omMinus = computeAngularVelocityRadPerMyr(Math.max(0.08, r - dr));
  const dOm2dR = (omPlus * omPlus - omMinus * omMinus) / (2 * dr);
  const kappa2 = Math.max(om * om, r * dOm2dR + 4 * om * om);
  return Math.sqrt(kappa2);
}

/**
 * Vertical oscillation frequency nu(R) = sqrt(d^2 Phi / dz^2 |_{z=0}) in rad/Myr.
 */
export function computeVerticalFreqRadPerMyr(R: number): number {
  const r = Math.max(R, 0.25);
  const {
    G_KLY,
    BULGE_MASS_SOLAR,
    BULGE_SCALE_KLY,
    DISC_MASS_SOLAR,
    DISC_A_KLY,
    DISC_B_KLY,
    HALO_MASS_SOLAR,
    HALO_SCALE_KLY,
    KMS_TO_KLY_PER_MYR,
  } = GALAXY_CONSTANTS;

  // d^2Phi_d/dz^2 at z=0 = G M_d * (a_d + b_d) / (b_d * (R^2 + (a_d + b_d)^2)^(3/2))
  const ab = DISC_A_KLY + DISC_B_KLY;
  const nu2Disc =
    (G_KLY * DISC_MASS_SOLAR * ab) / (DISC_B_KLY * Math.pow(r * r + ab * ab, 1.5));

  // Spherical components: d^2Phi/dz^2 |_{z=0} = (1/r) dPhi/dr
  const denomB = r + BULGE_SCALE_KLY;
  const nu2Bulge = (G_KLY * BULGE_MASS_SOLAR) / (r * denomB * denomB);
  const nu2Halo =
    (G_KLY *
      HALO_MASS_SOLAR *
      (Math.log(1 + r / HALO_SCALE_KLY) / (r * r) - 1 / (r * (r + HALO_SCALE_KLY)))) /
    r;

  const nuKmsPerKly = Math.sqrt(Math.max(1e-4, nu2Disc + nu2Bulge + nu2Halo));
  return nuKmsPerKly * KMS_TO_KLY_PER_MYR;
}

/**
 * Exact logarithmic spiral arm angle at radius R (kly) and time t (Myr).
 * Two symmetric arms: armIndex = 0 or 1 (separated by PI).
 */
export function spiralArmAngle(R: number, armIndex: 0 | 1, timeMyr: number): number {
  const { BAR_RADIUS_KLY, SPIRAL_K, PATTERN_SPEED_RAD_PER_MYR, BAR_PHASE_OFFSET } =
    GALAXY_CONSTANTS;
  const rSafe = Math.max(R, BAR_RADIUS_KLY * 0.65);
  const logTerm = SPIRAL_K * Math.log(rSafe / BAR_RADIUS_KLY);
  // Trailing spiral: as R increases, angle winds backwards relative to counter-clockwise rotation
  return (
    BAR_PHASE_OFFSET +
    PATTERN_SPEED_RAD_PER_MYR * timeMyr +
    armIndex * Math.PI -
    logTerm
  );
}

/**
 * Exact CPU mirror of the GPU vertex shader orbital kinematics!
 * Guarantees that camera tracking, notable star markers, labels, and
 * hover/click raycasting align 100% with the GPU-rendered stars at every timeMyr.
 */
export function evaluateStarWorldPosition(
  orbit: StarOrbitParams,
  timeMyr: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const {
    BAR_RADIUS_KLY,
    SPIRAL_K,
    PATTERN_SPEED_RAD_PER_MYR,
    BAR_PHASE_OFFSET,
  } = GALAXY_CONSTANTS;

  const barAngle = BAR_PHASE_OFFSET + PATTERN_SPEED_RAD_PER_MYR * timeMyr;

  // Base guiding-centre azimuth advancing at differential angular velocity omega(r)
  let theta = orbit.initialAngle + orbit.omega * timeMyr;

  // Epicyclic radial and azimuthal oscillation (Lindblad epicycle approximation)
  const epiPhase = orbit.epicycleFreq * timeMyr + orbit.phase;
  const drEpi = orbit.epicycleAmp * Math.cos(epiPhase);
  const dThetaEpi =
    -(2.0 * orbit.omega / Math.max(orbit.epicycleFreq, 0.001)) *
    (orbit.epicycleAmp / Math.max(orbit.radiusKly, 0.35)) *
    Math.sin(epiPhase);

  let r = Math.max(0.12, orbit.radiusKly + drEpi);
  theta += dThetaEpi;

  // Spiral density wave kinematic crowding (for disc stars outside the bar)
  const discMask = Math.min(1, Math.max(0, (r - BAR_RADIUS_KLY * 0.65) / 4.0)) * (1.0 - orbit.barFactor);
  if (discMask > 0.001) {
    const spiralPhase =
      2.0 * (theta - (barAngle - SPIRAL_K * Math.log(Math.max(r, BAR_RADIUS_KLY * 0.65) / BAR_RADIUS_KLY)));
    // Density-wave phase compression crowds stars gently along the spiral potential minimum
    const waveStrength = 0.09 + 0.12 * orbit.armAffinity;
    theta -= waveStrength * Math.sin(spiralPhase) * discMask;
    r += 0.22 * Math.cos(spiralPhase) * discMask * (0.4 + 0.6 * orbit.armAffinity);
  }

  // Bar-trapped stars follow elongated x1-family orbits aligned with the rotating central bar
  let x: number;
  let z: number;
  if (orbit.barFactor > 0.001) {
    const relAngle = theta - barAngle;
    const major = r * (1.0 + 0.34 * orbit.barFactor);
    const minor = r * (1.0 - 0.50 * orbit.barFactor);
    const lx = major * Math.cos(relAngle);
    const lz = minor * Math.sin(relAngle);
    const cb = Math.cos(barAngle);
    const sb = Math.sin(barAngle);
    x = lx * cb - lz * sb;
    z = lx * sb + lz * cb;
  } else {
    x = r * Math.cos(theta);
    z = r * Math.sin(theta);
  }

  // Vertical harmonic oscillation across the galactic plane
  const y = orbit.verticalAmp * Math.sin(orbit.verticalFreq * timeMyr + orbit.phase * 1.37);

  return out.set(x, y, z);
}

/**
 * Sample rotation curve points for scientific reference / verification.
 */
export function sampleRotationCurve(): Array<{ rKly: number; vKms: number }> {
  const pts: Array<{ rKly: number; vKms: number }> = [];
  for (let r = 0.5; r <= 50; r += 2.5) {
    pts.push({ rKly: r, vKms: computeCircularVelocityKms(r) });
  }
  return pts;
}
