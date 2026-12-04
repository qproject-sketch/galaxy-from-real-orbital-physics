import { GALAXY_CONSTANTS } from '../physics/galacticPotential';

/**
 * Shared GLSL orbital kinematics block used identically by both the
 * main 320,000-star renderer and the GPU ID-buffer picking shader.
 */
const ORBITAL_KINEMATICS_GLSL = /* glsl */ `
const float BAR_RADIUS = ${GALAXY_CONSTANTS.BAR_RADIUS_KLY.toFixed(4)};
const float SPIRAL_K = ${GALAXY_CONSTANTS.SPIRAL_K.toFixed(5)};
const float PATTERN_SPEED = ${GALAXY_CONSTANTS.PATTERN_SPEED_RAD_PER_MYR.toFixed(6)};
const float BAR_PHASE = ${GALAXY_CONSTANTS.BAR_PHASE_OFFSET.toFixed(5)};

struct OrbitEval {
  vec3 worldPos;
  float waveCrest;
};

OrbitEval evaluateStarOrbit(
  vec4 orbitA, // (radiusKly, initialAngle, omega, epicycleAmp)
  vec4 orbitB, // (epicycleFreq, verticalAmp, verticalFreq, phase)
  vec2 orbitC, // (barFactor, armAffinity)
  float timeMyr
) {
  float radiusKly = orbitA.x;
  float initialAngle = orbitA.y;
  float omega = orbitA.z;
  float epicycleAmp = orbitA.w;

  float epicycleFreq = orbitB.x;
  float verticalAmp = orbitB.y;
  float verticalFreq = orbitB.z;
  float phase = orbitB.w;

  float barFactor = orbitC.x;
  float armAffinity = orbitC.y;

  float barAngle = BAR_PHASE + PATTERN_SPEED * timeMyr;

  // Differential circular rotation
  float theta = initialAngle + omega * timeMyr;

  // Epicyclic radial & azimuthal motion
  float epiPhase = epicycleFreq * timeMyr + phase;
  float drEpi = epicycleAmp * cos(epiPhase);
  float dThetaEpi = -(2.0 * omega / max(epicycleFreq, 0.001))
    * (epicycleAmp / max(radiusKly, 0.35))
    * sin(epiPhase);

  float r = max(0.12, radiusKly + drEpi);
  theta += dThetaEpi;

  // Spiral density wave phase crowding
  float discMask = clamp((r - BAR_RADIUS * 0.65) / 4.0, 0.0, 1.0) * (1.0 - barFactor);
  float waveCrest = 0.0;
  if (discMask > 0.001) {
    float rSafe = max(r, BAR_RADIUS * 0.65);
    float armAngle = barAngle - SPIRAL_K * log(rSafe / BAR_RADIUS);
    float spiralPhase = 2.0 * (theta - armAngle);
    float waveStrength = 0.11 + 0.14 * armAffinity;
    theta -= waveStrength * sin(spiralPhase) * discMask;
    r += 0.24 * cos(spiralPhase) * discMask * (0.4 + 0.6 * armAffinity);
    waveCrest = pow(0.5 + 0.5 * cos(spiralPhase), 4.0) * discMask;
  }

  float x;
  float z;
  if (barFactor > 0.001) {
    float relAngle = theta - barAngle;
    float major = r * (1.0 + 0.36 * barFactor);
    float minor = r * (1.0 - 0.54 * barFactor);
    float lx = major * cos(relAngle);
    float lz = minor * sin(relAngle);
    float cb = cos(barAngle);
    float sb = sin(barAngle);
    x = lx * cb - lz * sb;
    z = lx * sb + lz * cb;
  } else {
    x = r * cos(theta);
    z = r * sin(theta);
  }

  float y = verticalAmp * sin(verticalFreq * timeMyr + phase * 1.37);

  OrbitEval res;
  res.worldPos = vec3(x, y, z);
  res.waveCrest = waveCrest;
  return res;
}
`;

/**
 * Hubble/JWST-calibrated 320,000-star field shader:
 * - Tight distance-attenuated point sizes with strict max clamp (no hazy fog)
 * - Low per-star additive intensity so overlapping stars preserve rich colour saturation
 * - Only hot O/B arm stars and the inner core cross the bloom threshold
 */
export const STAR_FIELD_VERTEX_SHADER = /* glsl */ `
attribute vec4 aOrbitA;
attribute vec4 aOrbitB;
attribute vec2 aOrbitC;
attribute vec3 aColor;
attribute float aSize;
attribute float aLuminosity;
attribute float aTwinkle;

uniform float uTimeMyr;
uniform float uRealTime;
uniform float uPixelRatio;
uniform float uGlobalFade;

varying vec3 vColor;
varying float vAlpha;
varying float vCoreHot;

${ORBITAL_KINEMATICS_GLSL}

void main() {
  OrbitEval eval = evaluateStarOrbit(aOrbitA, aOrbitB, aOrbitC, uTimeMyr);
  vec4 mvPosition = modelViewMatrix * vec4(eval.worldPos, 1.0);
  float dist = max(-mvPosition.z, 0.08);

  // Young OB stars brighten crisply as they ride the rotating spiral density wave crest
  float obWave = aOrbitC.y * eval.waveCrest;
  vec3 tint = mix(aColor, vec3(0.42, 0.72, 1.0), obWave * 0.36);

  // Subtle stellar scintillation
  float twinkle = 0.90 + 0.10 * sin(uRealTime * (1.5 + fract(aTwinkle * 7.3) * 2.2) + aTwinkle * 62.8318);

  // Crisp distance-attenuated point size with tight maximum clamp
  float rawSize = aSize * (92.0 / (dist + 6.0)) * uPixelRatio * (1.0 + obWave * 0.25);
  gl_PointSize = clamp(rawSize, 0.95 * uPixelRatio, 10.5 * uPixelRatio);

  // Smooth distance attenuation: prevents additive white-out when viewing full galaxy
  float distGain = mix(0.68, 1.25, smoothstep(110.0, 14.0, dist));
  float nearFade = smoothstep(0.08, 0.65, dist);

  vColor = tint;
  vAlpha = clamp(aLuminosity * (1.0 + obWave * 1.15) * twinkle * distGain * nearFade * uGlobalFade, 0.0, 1.6);
  // Only bright individual stars (high aLuminosity) get a hot white centre
  vCoreHot = smoothstep(0.20, 0.65, aLuminosity);

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const STAR_FIELD_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vCoreHot;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float d2 = dot(uv, uv);
  if (d2 > 0.25) discard;

  // Tight, sharp pinpoint core + delicate short-radius halo (zero wide milky skirt)
  float core = exp(-d2 * 64.0);
  float halo = exp(-d2 * 18.0) * 0.24;
  float intensity = core + halo;

  // Preserve deep spectral colour saturation; only bright O/B stars whiten at the pinpoint centre
  vec3 finalColor = mix(vColor, vec3(1.0, 0.99, 0.98), core * 0.42 * vCoreHot);
  gl_FragColor = vec4(finalColor * intensity * vAlpha, 1.0);
}
`;

/**
 * GPU ID-Buffer picking shader for all 320,000 stars.
 * Encodes (aStarId + 1) as 24-bit RGB colour in an offscreen render target.
 */
export const STAR_PICKING_VERTEX_SHADER = /* glsl */ `
attribute vec4 aOrbitA;
attribute vec4 aOrbitB;
attribute vec2 aOrbitC;
attribute float aSize;
attribute float aStarId;

uniform float uTimeMyr;
uniform float uPixelRatio;

varying vec3 vIdColor;

${ORBITAL_KINEMATICS_GLSL}

void main() {
  OrbitEval eval = evaluateStarOrbit(aOrbitA, aOrbitB, aOrbitC, uTimeMyr);
  vec4 mvPosition = modelViewMatrix * vec4(eval.worldPos, 1.0);
  float dist = max(-mvPosition.z, 0.08);

  float id = aStarId + 1.0;
  float r = mod(id, 256.0);
  float g = mod(floor(id / 256.0), 256.0);
  float b = mod(floor(id / 65536.0), 256.0);
  vIdColor = vec3(r, g, b) / 255.0;

  float pointSize = max(aSize * (160.0 / (dist + 4.0)) * uPixelRatio, 3.5);
  gl_PointSize = clamp(pointSize, 3.0, 12.0);

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const STAR_PICKING_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vIdColor;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  if (length(uv) > 0.5) discard;
  gl_FragColor = vec4(vIdColor, 1.0);
}
`;

/**
 * Truly dark, opaque brown-black wispy interstellar dust lanes along the inner
 * concave edge of both logarithmic spiral arms and central bar.
 * Rendered with NormalBlending after the stellar field to visibly occlude starlight.
 */
export const DUST_LANE_VERTEX_SHADER = /* glsl */ `
attribute float aRadius;
attribute float aAngle;
attribute float aHeight;
attribute float aSize;
attribute float aOpacity;
attribute float aSeed;

uniform float uTimeMyr;
uniform float uPixelRatio;
uniform float uFade;

varying float vOpacity;
varying float vSeed;

const float PATTERN_SPEED = ${GALAXY_CONSTANTS.PATTERN_SPEED_RAD_PER_MYR.toFixed(6)};

void main() {
  float theta = aAngle + PATTERN_SPEED * uTimeMyr;
  vec3 pos = vec3(aRadius * cos(theta), aHeight, aRadius * sin(theta));

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float dist = max(-mvPosition.z, 0.5);

  float size = aSize * (360.0 / (dist + 6.0)) * uPixelRatio;
  gl_PointSize = clamp(size, 4.0, 130.0 * uPixelRatio);

  float nearFade = smoothstep(1.8, 9.5, dist);
  vOpacity = aOpacity * nearFade * uFade;
  vSeed = aSeed;

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const DUST_LANE_FRAGMENT_SHADER = /* glsl */ `
varying float vOpacity;
varying float vSeed;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  // Elongated wispy filament shape rather than round blobs
  float rot = vSeed * 6.28318;
  mat2 m = mat2(cos(rot), -sin(rot), sin(rot), cos(rot));
  vec2 ruv = m * uv;
  vec2 stretched = vec2(ruv.x * 1.45, ruv.y * 2.35);
  float r = length(stretched);
  if (r > 1.0) discard;

  vec2 p = ruv * 4.5 + vec2(vSeed * 17.3, vSeed * 9.1);
  float n = noise(p) * 0.55 + noise(p * 2.3 + vec2(3.1, 1.7)) * 0.30 + noise(p * 4.8) * 0.15;
  float radial = smoothstep(1.0, 0.08, r);
  float filament = smoothstep(0.18, 0.78, n);
  float alpha = clamp(radial * (0.45 + 0.55 * filament) * vOpacity, 0.0, 0.94);

  // Rich dark brown-black silhouette dust (warm obsidian-sepia tint on wispy edges)
  vec3 darkCore = vec3(0.010, 0.005, 0.003);
  vec3 warmEdge = vec3(0.048, 0.022, 0.011);
  vec3 dustColor = mix(warmEdge, darkCore, smoothstep(0.25, 0.85, radial));

  gl_FragColor = vec4(dustColor, alpha);
}
`;

/**
 * Distinct pink-crimson H-alpha HII emission nebulae knots embedded along the
 * spiral arm star-forming ridges.
 */
export const HII_NEBULA_VERTEX_SHADER = /* glsl */ `
attribute float aRadius;
attribute float aAngle;
attribute float aHeight;
attribute float aSize;
attribute vec3 aColor;
attribute float aOpacity;
attribute float aSeed;

uniform float uTimeMyr;
uniform float uPixelRatio;
uniform float uFade;

varying vec3 vColor;
varying float vOpacity;
varying float vSeed;

const float PATTERN_SPEED = ${GALAXY_CONSTANTS.PATTERN_SPEED_RAD_PER_MYR.toFixed(6)};

void main() {
  float theta = aAngle + PATTERN_SPEED * uTimeMyr;
  vec3 pos = vec3(aRadius * cos(theta), aHeight, aRadius * sin(theta));

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float dist = max(-mvPosition.z, 0.4);

  float size = aSize * (210.0 / (dist + 6.0)) * uPixelRatio;
  gl_PointSize = clamp(size, 2.5, 48.0 * uPixelRatio);

  float nearFade = smoothstep(1.2, 6.5, dist);
  vColor = aColor;
  vOpacity = aOpacity * nearFade * uFade;
  vSeed = aSeed;

  gl_Position = projectionMatrix * mvPosition;
}
`;

export const HII_NEBULA_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vOpacity;
varying float vSeed;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float r = length(uv) * 2.0;
  if (r > 1.0) discard;

  float rot = vSeed * 6.28318;
  mat2 m = mat2(cos(rot), -sin(rot), sin(rot), cos(rot));
  vec2 p = m * uv * 5.0 + vec2(vSeed * 19.3, vSeed * 5.7);

  float fbm = noise(p) * 0.6 + noise(p * 2.2) * 0.28 + noise(p * 4.5) * 0.12;
  float knot = exp(-r * r * 7.5) * (0.55 + 0.65 * fbm);
  float wisp = pow(max(0.0, 1.0 - r), 2.4) * smoothstep(0.32, 0.85, fbm) * 0.55;

  float intensity = (knot + wisp) * vOpacity;
  // Saturated H-alpha pink-crimson with subtle warm pink heart
  vec3 col = mix(vColor, vec3(1.0, 0.52, 0.72), knot * 0.35);
  gl_FragColor = vec4(col * intensity, 1.0);
}
`;

/**
 * Supermassive Black Hole (Sagittarius A*) relativistic glowing accretion disc shader.
 */
export const SMBH_DISC_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocalPos;

void main() {
  vUv = uv;
  vLocalPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const SMBH_DISC_FRAGMENT_SHADER = /* glsl */ `
uniform float uRealTime;
varying vec2 vUv;
varying vec3 vLocalPos;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(41.1, 289.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  float r = length(vLocalPos.xz);
  float t = (r - 1.35) / (4.8 - 1.35);
  if (t < 0.0 || t > 1.0) discard;

  float angle = atan(vLocalPos.z, vLocalPos.x);
  float shear = angle + uRealTime * (1.8 / (0.35 + t * 1.4)) + log(max(r, 0.1)) * 5.5;
  float rings = 0.65 + 0.35 * sin(r * 14.0 - uRealTime * 2.2);
  float turb = noise(vec2(r * 3.8, shear * 1.8)) * 0.6 + noise(vec2(r * 9.0, shear * 3.5)) * 0.4;

  float doppler = 0.72 + 0.48 * cos(angle - 0.65);

  float innerPeak = smoothstep(0.0, 0.09, t) * pow(1.0 - t, 1.55);
  float intensity = innerPeak * (0.55 + 0.85 * turb) * rings * doppler;

  vec3 hotInner = vec3(1.0, 0.94, 0.82);
  vec3 warmMid = vec3(1.0, 0.52, 0.14);
  vec3 coolOuter = vec3(0.65, 0.14, 0.04);

  vec3 col = mix(hotInner, warmMid, smoothstep(0.0, 0.35, t));
  col = mix(col, coolOuter, smoothstep(0.35, 0.95, t));

  gl_FragColor = vec4(col * intensity * 2.4, clamp(intensity * 1.4, 0.0, 0.95));
}
`;

/**
 * Animated stellar photosphere convection & limb darkening shader for close-up star systems.
 */
export const STAR_SURFACE_VERTEX_SHADER = /* glsl */ `
varying vec3 vNormal;
varying vec3 vLocalPos;
varying vec3 vViewDir;

void main() {
  vLocalPos = normalize(position);
  vNormal = normalize(normalMatrix * normal);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

export const STAR_SURFACE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uBaseColor;
uniform float uRealTime;
uniform float uSeed;

varying vec3 vNormal;
varying vec3 vLocalPos;
varying vec3 vViewDir;

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
      mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x),
      f.y
    ),
    mix(
      mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
      mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x),
      f.y
    ),
    f.z
  );
}

float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.08 + vec3(0.4, 0.7, 0.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 p = vLocalPos * 4.5 + vec3(uSeed * 3.1, uRealTime * 0.12, -uRealTime * 0.08);
  float gran = fbm(p);
  float fine = fbm(vLocalPos * 12.0 - vec3(uRealTime * 0.18, 0.0, uRealTime * 0.11));

  float pattern = gran * 0.65 + fine * 0.35;
  float sunspot = smoothstep(0.27, 0.36, gran);

  float ndotv = max(dot(normalize(vNormal), normalize(vViewDir)), 0.0);
  float limb = pow(ndotv, 0.42);
  float fresnel = pow(1.0 - ndotv, 2.8);

  vec3 hotCore = mix(uBaseColor, vec3(1.0, 0.99, 0.96), 0.58);
  vec3 coolCell = uBaseColor * 0.58;
  vec3 surface = mix(coolCell, hotCore, smoothstep(0.25, 0.82, pattern));
  surface *= (0.48 + 0.52 * sunspot);

  // Calibrated for ACES exposure ~0.72 so close-up host stars remain luminous & crisp
  vec3 finalCol = surface * (0.85 + 0.82 * limb) + uBaseColor * fresnel * 1.15;
  gl_FragColor = vec4(finalCol * 1.65, 1.0);
}
`;

/**
 * Planet shader calibrated for ACES exposure ~0.72: crisp day-night shading,
 * warm sunset terminator, ocean specular glint, and atmospheric Fresnel rim.
 */
export const PLANET_SURFACE_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const PLANET_SURFACE_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uStarWorldPos;
uniform vec3 uStarColor;
uniform vec3 uAtmosColor;
uniform float uAtmosStrength;
uniform float uOceanSpec;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vec3 albedo = texture2D(uMap, vUv).rgb;
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uStarWorldPos - vWorldPos);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float ndotl = dot(N, L);
  float dayFactor = smoothstep(-0.14, 0.22, ndotl);
  float diffuse = max(ndotl, 0.0);

  float terminator = exp(-pow((ndotl - 0.02) * 5.2, 2.0)) * uAtmosStrength;
  vec3 sunsetTint = mix(uAtmosColor, vec3(1.0, 0.45, 0.22), 0.55);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 28.0) * uOceanSpec * dayFactor;

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0) * uAtmosStrength;
  float sunlitRim = smoothstep(-0.25, 0.45, ndotl);

  vec3 nightAmbient = albedo * vec3(0.06, 0.075, 0.11);
  vec3 dayLit = albedo * uStarColor * (0.24 + 1.55 * diffuse) + uStarColor * spec * 0.65;
  vec3 col = mix(nightAmbient, dayLit, dayFactor);
  col += sunsetTint * terminator * 0.32;
  col += uAtmosColor * fresnel * sunlitRim * 0.85;

  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Outer atmospheric scattering halo shell for planets.
 */
export const PLANET_ATMOS_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const PLANET_ATMOS_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uStarWorldPos;
uniform vec3 uAtmosColor;
uniform float uIntensity;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uStarWorldPos - vWorldPos);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
  float sunSide = smoothstep(-0.35, 0.55, dot(N, L));
  float alpha = fresnel * (0.18 + 0.82 * sunSide) * uIntensity;

  gl_FragColor = vec4(uAtmosColor * alpha * 1.65, alpha);
}
`;

/**
 * Faint crisp ring marker shader for the 40 notable selectable star systems.
 */
export const MARKER_RING_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const MARKER_RING_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uHighlighted;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float ringWidth = mix(0.055, 0.085, uHighlighted);
  float ring = exp(-pow((r - 0.80) / ringWidth, 2.0));
  float innerTick = exp(-pow((r - 0.44) / 0.035, 2.0)) * 0.25 * uHighlighted;
  float core = exp(-r * r * 34.0) * 0.45;

  float alpha = clamp((ring * 0.78 + innerTick + core) * uOpacity, 0.0, 1.0);
  vec3 col = mix(uColor, vec3(1.0), core * 0.55 + uHighlighted * 0.28);
  gl_FragColor = vec4(col, alpha);
}
`;
