import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { evaluateStarWorldPosition } from '../physics/galacticPotential';
import { CENTRAL_BLACK_HOLE } from '../physics/stellarCatalogue';
import {
  HoverState,
  InspectableObject,
  NotableSystem,
  PlanetData,
  ProjectedLabel,
  ScaleBarInfo,
  StarData,
  VisualToggles,
} from '../types/astronomy';
import {
  GalaxySceneObjects,
  TOTAL_STAR_COUNT,
  buildGalaxyScene,
} from './galaxyBuilder';
import {
  PlanetarySystemInstance,
  SYSTEM_WORLD_SCALE,
  buildPlanetarySystem,
} from './planetarySystemBuilder';

export interface GalaxyEngineCallbacks {
  onSimTimeUpdate: (timeMyr: number) => void;
  onIntroStateChange: (playing: boolean, progress: number) => void;
  onHoverChange: (hover: HoverState | null) => void;
  onPinObject: (obj: InspectableObject | null) => void;
  onScaleBarUpdate: (scale: ScaleBarInfo) => void;
  onActiveSystemChange: (system: NotableSystem | null) => void;
  onLabelsUpdate: (labels: ProjectedLabel[]) => void;
  onWebGLContextLost?: (lost: boolean) => void;
}

interface CameraFlight {
  startPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  targetOffset: THREE.Vector3;
  targetType: 'notable' | 'planet' | 'blackhole' | 'star' | 'overview';
  notableSystem?: NotableSystem;
  planetId?: string;
  starData?: StarData;
  elapsed: number;
  duration: number;
}

const INTRO_DURATION_SEC = 30.0;
const OVERVIEW_POS = new THREE.Vector3(0, 56, 76);
const OVERVIEW_TARGET = new THREE.Vector3(0, 0, 0);

// Pre-allocated scratch vectors for zero GC inside render loop
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _proj = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _ndc = new THREE.Vector2();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class GalaxyEngine {
  private container: HTMLElement;
  private notableSystems: NotableSystem[];
  private notableMap = new Map<string, NotableSystem>();
  private callbacks: GalaxyEngineCallbacks;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private galaxy: GalaxySceneObjects;
  private pickingScene: THREE.Scene;
  private pickingTarget: THREE.WebGLRenderTarget;
  private pickingBuffer = new Uint8Array(9 * 9 * 4);

  private activeSystem: PlanetarySystemInstance | null = null;
  private activeSystemLastPos = new THREE.Vector3();
  private trackedStar: StarData | null = null;
  private trackedStarLastPos = new THREE.Vector3();
  private trackedPlanetId: string | null = null;
  private trackedPlanetLastPos = new THREE.Vector3();

  private introPosCurve: THREE.CatmullRomCurve3;
  private introTargetCurve: THREE.CatmullRomCurve3;
  private introPlaying = true;
  private introElapsed = 0;

  private flight: CameraFlight | null = null;

  private timeMyr = 0;
  private timeSpeedMyrPerSec = 1.5; // Default gentle differential motion
  private isPaused = false;
  private realTime = 0;

  private toggles: VisualToggles = {
    dust: true,
    nebulae: true,
    orbitLines: false,
    labels: true,
    bloom: true,
  };

  private raycaster = new THREE.Raycaster();
  private hoveredSystemId: string | null = null;
  private lastHoverCheck = 0;
  private lastHudEmit = 0;
  private pointerDownPos = { x: 0, y: 0 };
  private isPointerDragging = false;

  private frameId = 0;
  private lastFrameTs = 0;
  private disposed = false;

  constructor(
    container: HTMLElement,
    notableSystems: NotableSystem[],
    callbacks: GalaxyEngineCallbacks
  ) {
    this.container = container;
    this.notableSystems = notableSystems;
    this.callbacks = callbacks;
    for (const s of notableSystems) {
      this.notableMap.set(s.id, s);
    }

    this.isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.72;
    this.renderer.setClearColor(0x010205, 1);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    // Scene & procedural studio PMREM environment for planetary metallic/moon reflections
    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRenderTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.002, 1600);
    this.camera.position.set(0, 108, 22);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.enableRotate = true;
    this.controls.enableZoom = true;
    this.controls.enablePan = true;
    this.controls.minDistance = 0.012;
    this.controls.maxDistance = 195;
    this.controls.zoomSpeed = 1.15;
    this.controls.rotateSpeed = 0.72;
    this.controls.enabled = false; // Enabled once intro completes or is skipped

    this.controls.addEventListener('start', () => {
      // Cancel any scripted camera flight as soon as user takes manual control
      if (this.flight) {
        this.flight = null;
      }
      this.trackedPlanetId = null;
    });

    // Post-processing bloom pipeline (GPU)
    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.setSize(width, height);
      this.composer.setPixelRatio(pixelRatio);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.28, // delicate bloom strength for core and bright O/B clusters only
        0.35, // tight bloom radius preventing diffuse grey haze
        0.78  // high luminance threshold so regular stars never fog into white
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    }

    // Build the 320,000-star galaxy & markers
    this.galaxy = buildGalaxyScene(this.notableSystems, pixelRatio);
    this.scene.add(this.galaxy.root);

    // Dedicated GPU ID-buffer picking scene sharing star BufferGeometry
    this.pickingScene = new THREE.Scene();
    this.pickingScene.background = new THREE.Color(0x000000);
    this.pickingScene.add(this.galaxy.pickingPoints);
    this.pickingTarget = new THREE.WebGLRenderTarget(9, 9, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    });

    // 30-second cinematic flight curves:
    // Far face-on -> sweep down through spiral arm -> close core pass -> tilted overview
    this.introPosCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0, 114, 18),
        new THREE.Vector3(14, 72, 46),
        new THREE.Vector3(27, 8.5, 25),
        new THREE.Vector3(17, 2.2, 8.5),
        new THREE.Vector3(4.2, 1.8, 3.6),
        new THREE.Vector3(-6.2, 3.4, -7.8),
        new THREE.Vector3(-24, 28, -28),
        OVERVIEW_POS.clone(),
      ],
      false,
      'catmullrom',
      0.5
    );

    this.introTargetCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(10, 0, 14),
        new THREE.Vector3(14, 0, 2),
        new THREE.Vector3(3, 0, 0),
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, 0),
        OVERVIEW_TARGET.clone(),
      ],
      false,
      'catmullrom',
      0.5
    );

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.applyToggles(this.toggles);
    this.bindEvents();
    this.lastFrameTs = performance.now();
    this.tick(this.lastFrameTs);
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('dblclick', this.onDoubleClick);
    dom.addEventListener('pointerleave', this.onPointerLeave);
    dom.addEventListener('webglcontextlost', this.onContextLost);
    dom.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onWebGLContextLost?.(true);
  };

  private onContextRestored = (): void => {
    this.callbacks.onWebGLContextLost?.(false);
  };

  private onResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(pixelRatio);

    if (this.composer && this.bloomPass) {
      this.composer.setSize(width, height);
      this.composer.setPixelRatio(pixelRatio);
      this.bloomPass.resolution.set(width, height);
    }

    this.galaxy.starMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.galaxy.pickingMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.galaxy.dustMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.galaxy.nebulaMaterial.uniforms.uPixelRatio.value = pixelRatio;
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.isPointerDragging = false;
  };

  private onPointerMove = (e: PointerEvent): void => {
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (dx * dx + dy * dy > 25) {
      this.isPointerDragging = true;
    }

    const now = performance.now();
    if (now - this.lastHoverCheck < 45) return;
    this.lastHoverCheck = now;

    if (e.buttons !== 0) {
      // Clear hover tooltip while orbiting/panning
      this.hoveredSystemId = null;
      this.callbacks.onHoverChange(null);
      return;
    }

    const picked = this.pickAtClientCoords(e.clientX, e.clientY, !this.isSoftwareGl);
    if (picked) {
      this.hoveredSystemId =
        picked.kind === 'star' && picked.notableSystemId ? picked.notableSystemId : null;
      this.renderer.domElement.style.cursor = 'pointer';
      this.callbacks.onHoverChange({ object: picked, x: e.clientX, y: e.clientY });
    } else {
      this.hoveredSystemId = null;
      this.renderer.domElement.style.cursor = 'grab';
      this.callbacks.onHoverChange(null);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.isPointerDragging || e.button !== 0) return;
    const picked = this.pickAtClientCoords(e.clientX, e.clientY, true);
    if (picked) {
      this.callbacks.onPinObject(picked);
    }
  };

  private onDoubleClick = (e: MouseEvent): void => {
    const picked = this.pickAtClientCoords(e.clientX, e.clientY, true);
    if (!picked) return;
    this.callbacks.onPinObject(picked);
    this.flyToObject(picked);
  };

  private onPointerLeave = (): void => {
    this.hoveredSystemId = null;
    this.callbacks.onHoverChange(null);
  };

  /**
   * Hybrid raycast + screen-space + 9x9 GPU ID-buffer picking for planets,
   * Sagittarius A*, 40 notable stars, and all 320,000 point stars.
   */
  private pickAtClientCoords(
    clientX: number,
    clientY: number,
    allowGpuStarPick: boolean
  ): InspectableObject | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    if (localX < 0 || localY < 0 || localX > rect.width || localY > rect.height) {
      return null;
    }

    _ndc.x = (localX / rect.width) * 2 - 1;
    _ndc.y = -(localY / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(_ndc, this.camera);

    // 1. Active planetary system (planets & host star)
    if (this.activeSystem) {
      this.activeSystem.root.updateMatrixWorld(true);
      const hits = this.raycaster.intersectObjects(this.activeSystem.pickableMeshes, false);
      if (hits.length > 0) {
        // Prioritise planet hits over star hits when overlapping
        const planetHit = hits.find((h) => h.object.userData.pickType === 'planet');
        const chosen = planetHit ?? hits[0];
        const ud = chosen.object.userData;
        if (ud.pickType === 'planet') {
          const planet = this.activeSystem.system.planets.find((p) => p.id === ud.planetId);
          if (planet) return planet;
        }
        if (ud.pickType === 'system-star') {
          return this.activeSystem.system.star;
        }
      }
    }

    // 2. Supermassive Black Hole (Sagittarius A*) at galactic centre (0, 0, 0)
    const camDistCentre = this.camera.position.length();
    const smbhScaleHit = Math.max(0.28, Math.min(2.6, camDistCentre * 0.025));
    this.galaxy.smbhHitMesh.scale.setScalar(smbhScaleHit);
    const smbhHits = this.raycaster.intersectObject(this.galaxy.smbhHitMesh, false);
    if (smbhHits.length > 0 && (!this.activeSystem || camDistCentre < 12)) {
      return CENTRAL_BLACK_HOLE;
    }

    // 3. 40 Notable Star Systems (crisp screen-space radius match)
    let bestNotable: NotableSystem | null = null;
    let bestDistPxSq = 15 * 15;
    for (const marker of this.galaxy.notableMarkers) {
      if (this.activeSystem && marker.system.id === this.activeSystem.system.id) {
        continue;
      }
      _proj.copy(marker.group.position).project(this.camera);
      if (_proj.z < -1 || _proj.z > 1) continue;
      const sx = (_proj.x * 0.5 + 0.5) * rect.width;
      const sy = (-_proj.y * 0.5 + 0.5) * rect.height;
      const dSq = (sx - localX) * (sx - localX) + (sy - localY) * (sy - localY);
      if (dSq < bestDistPxSq) {
        bestDistPxSq = dSq;
        bestNotable = marker.system;
      }
    }
    if (bestNotable) {
      return bestNotable.star;
    }

    // 4. GPU ID-buffer picking for all 320,000 animated stars
    if (!allowGpuStarPick || this.activeSystem) return null;

    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const px = Math.floor(localX);
    const py = Math.floor(localY);

    this.galaxy.pickingMaterial.uniforms.uTimeMyr.value = this.timeMyr;
    this.camera.setViewOffset(w, h, px - 4, py - 4, 9, 9);

    const prevTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.pickingTarget);
    this.renderer.clear(true, true, false);
    this.renderer.render(this.pickingScene, this.camera);
    this.renderer.readRenderTargetPixels(
      this.pickingTarget,
      0,
      0,
      9,
      9,
      this.pickingBuffer
    );
    this.renderer.setRenderTarget(prevTarget);
    this.camera.clearViewOffset();

    // Find valid star ID closest to the centre (4, 4) of the 9x9 patch
    let chosenId = -1;
    let chosenMetric = Infinity;
    for (let ry = 0; ry < 9; ry++) {
      for (let rx = 0; rx < 9; rx++) {
        const idx = (ry * 9 + rx) * 4;
        const r = this.pickingBuffer[idx];
        const g = this.pickingBuffer[idx + 1];
        const b = this.pickingBuffer[idx + 2];
        const encoded = r + g * 256 + b * 65536;
        if (encoded > 0 && encoded <= TOTAL_STAR_COUNT) {
          const d2 = (rx - 4) * (rx - 4) + (ry - 4) * (ry - 4);
          if (d2 < chosenMetric) {
            chosenMetric = d2;
            chosenId = encoded - 1;
          }
        }
      }
    }

    if (chosenId >= 0) {
      return this.galaxy.starLookup.getStarData(chosenId);
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // PUBLIC CONTROLS API (CALLED BY REACT HUD)
  // -------------------------------------------------------------------------

  public setTimeSpeed(myrPerSec: number): void {
    this.timeSpeedMyrPerSec = Math.max(0, Math.min(100, myrPerSec));
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
  }

  public applyToggles(toggles: VisualToggles): void {
    this.toggles = { ...toggles };
    this.galaxy.dustPoints.visible = toggles.dust;
    this.galaxy.nebulaPoints.visible = toggles.nebulae;
    this.galaxy.notableOrbitGroup.visible = toggles.orbitLines && !this.activeSystem;
    for (const m of this.galaxy.notableMarkers) {
      m.orbitLine.visible = toggles.orbitLines && !this.activeSystem;
    }
    if (this.activeSystem) {
      this.activeSystem.setOrbitLinesVisible(toggles.orbitLines);
    }
    if (this.bloomPass) {
      this.bloomPass.enabled = toggles.bloom;
    }
  }

  public skipIntro(): void {
    if (!this.introPlaying) return;
    this.introPlaying = false;
    this.introElapsed = INTRO_DURATION_SEC;
    this.controls.enabled = true;
    this.flight = {
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      targetOffset: OVERVIEW_POS.clone(),
      targetType: 'overview',
      elapsed: 0,
      duration: 1.4,
    };
    this.callbacks.onIntroStateChange(false, 1);
  }

  public replayFlight(): void {
    this.exitPlanetarySystem();
    this.trackedStar = null;
    this.trackedPlanetId = null;
    this.flight = null;
    this.introPlaying = true;
    this.introElapsed = 0;
    this.controls.enabled = false;
    this.callbacks.onIntroStateChange(true, 0);
  }

  public resetView(): void {
    this.introPlaying = false;
    this.callbacks.onIntroStateChange(false, 1);
    this.controls.enabled = true;
    this.exitPlanetarySystem();
    this.trackedStar = null;
    this.trackedPlanetId = null;
    this.flight = {
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      targetOffset: OVERVIEW_POS.clone(),
      targetType: 'overview',
      elapsed: 0,
      duration: 1.8,
    };
  }

  public returnToGalaxy(): void {
    if (!this.activeSystem) {
      this.resetView();
      return;
    }
    const sysPos = this.activeSystem.root.position.clone();
    this.exitPlanetarySystem();
    this.trackedStar = null;
    this.trackedPlanetId = null;
    // Pull back to a gorgeous galactic vantage point overlooking the region
    const outward = sysPos.clone().normalize().multiplyScalar(14);
    const destPos = sysPos.clone().add(outward).add(new THREE.Vector3(0, 14, 14));
    this.flight = {
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      targetOffset: destPos,
      targetType: 'overview',
      elapsed: 0,
      duration: 1.6,
    };
  }

  public flyToSystemById(systemId: string): void {
    const sys = this.notableMap.get(systemId);
    if (!sys) return;
    this.callbacks.onPinObject(sys.star);
    this.flyToObject(sys.star);
  }

  public flyToBlackHole(): void {
    this.callbacks.onPinObject(CENTRAL_BLACK_HOLE);
    this.flyToObject(CENTRAL_BLACK_HOLE);
  }

  public flyToObject(obj: InspectableObject): void {
    if (this.introPlaying) {
      this.introPlaying = false;
      this.callbacks.onIntroStateChange(false, 1);
      this.controls.enabled = true;
    }

    if (obj.kind === 'blackhole') {
      this.exitPlanetarySystem();
      this.trackedStar = null;
      this.trackedPlanetId = null;
      this.flight = {
        startPos: this.camera.position.clone(),
        startTarget: this.controls.target.clone(),
        targetOffset: new THREE.Vector3(0.55, 0.24, 0.62),
        targetType: 'blackhole',
        elapsed: 0,
        duration: 2.2,
      };
      return;
    }

    if (obj.kind === 'planet') {
      const sys = this.notableMap.get(obj.systemId);
      if (!sys) return;
      this.activatePlanetarySystem(sys);
      this.trackedStar = null;
      this.trackedPlanetId = obj.id;
      const dist = Math.max(0.022, obj.visualRadius * SYSTEM_WORLD_SCALE * 5.2);
      this.flight = {
        startPos: this.camera.position.clone(),
        startTarget: this.controls.target.clone(),
        targetOffset: new THREE.Vector3(dist, dist * 0.45, dist),
        targetType: 'planet',
        notableSystem: sys,
        planetId: obj.id,
        elapsed: 0,
        duration: 1.45,
      };
      return;
    }

    // Star (either notable star system or one of the 320,000 field stars)
    if (obj.isNotable && obj.notableSystemId) {
      const sys = this.notableMap.get(obj.notableSystemId);
      if (!sys) return;
      this.activatePlanetarySystem(sys);
      this.trackedStar = null;
      this.trackedPlanetId = null;
      const maxOrbit = Math.max(...sys.planets.map((p) => p.visualOrbitRadius), 12);
      const viewDist = maxOrbit * SYSTEM_WORLD_SCALE * 1.45;
      this.flight = {
        startPos: this.camera.position.clone(),
        startTarget: this.controls.target.clone(),
        targetOffset: new THREE.Vector3(viewDist * 0.72, viewDist * 0.56, viewDist * 0.92),
        targetType: 'notable',
        notableSystem: sys,
        elapsed: 0,
        duration: 2.35,
      };
    } else {
      this.exitPlanetarySystem();
      this.trackedStar = obj;
      this.trackedPlanetId = null;
      evaluateStarWorldPosition(obj.orbit, this.timeMyr, this.trackedStarLastPos);
      this.flight = {
        startPos: this.camera.position.clone(),
        startTarget: this.controls.target.clone(),
        targetOffset: new THREE.Vector3(1.4, 0.85, 1.55),
        targetType: 'star',
        starData: obj,
        elapsed: 0,
        duration: 1.9,
      };
    }
  }

  // -------------------------------------------------------------------------
  // PLANETARY SYSTEM LIFECYCLE
  // -------------------------------------------------------------------------

  private activatePlanetarySystem(sys: NotableSystem): void {
    if (this.activeSystem && this.activeSystem.system.id === sys.id) return;
    this.exitPlanetarySystem();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const instance = buildPlanetarySystem(sys, maxAniso);
    evaluateStarWorldPosition(sys.star.orbit, this.timeMyr, this.activeSystemLastPos);
    instance.root.position.copy(this.activeSystemLastPos);
    instance.setOrbitLinesVisible(this.toggles.orbitLines);
    this.scene.add(instance.root);
    this.activeSystem = instance;

    // Hide galactic orbit rings while inside a planetary system so view stays clean
    this.galaxy.notableOrbitGroup.visible = false;
    this.callbacks.onActiveSystemChange(sys);
  }

  private exitPlanetarySystem(): void {
    if (!this.activeSystem) return;
    this.scene.remove(this.activeSystem.root);
    this.activeSystem.dispose();
    this.activeSystem = null;
    this.trackedPlanetId = null;
    this.galaxy.notableOrbitGroup.visible = this.toggles.orbitLines;
    this.callbacks.onActiveSystemChange(null);
  }

  // -------------------------------------------------------------------------
  // MAIN ANIMATION LOOP
  // -------------------------------------------------------------------------

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (nowTs: number): void => {
    if (this.disposed) return;

    const dt = Math.min(0.05, Math.max(0.001, (nowTs - this.lastFrameTs) / 1000));
    this.lastFrameTs = nowTs;
    this.realTime += dt;

    // Advance simulated galactic time (Myr)
    if (!this.isPaused) {
      // During planetary inspection, keep galactic drift very gentle so the surrounding
      // galaxy moves subtly without tearing focus, while Keplerian planets orbit briskly.
      const effectiveSpeed = this.activeSystem
        ? Math.min(this.timeSpeedMyrPerSec, 0.25)
        : this.introPlaying
          ? Math.max(0.8, Math.min(this.timeSpeedMyrPerSec, 4.0))
          : this.timeSpeedMyrPerSec;
      this.timeMyr += effectiveSpeed * dt;
    }

    // Update GPU shader uniforms
    this.galaxy.starMaterial.uniforms.uTimeMyr.value = this.timeMyr;
    this.galaxy.starMaterial.uniforms.uRealTime.value = this.realTime;
    this.galaxy.dustMaterial.uniforms.uTimeMyr.value = this.timeMyr;
    this.galaxy.nebulaMaterial.uniforms.uTimeMyr.value = this.timeMyr;
    this.galaxy.smbhDiscMaterial.uniforms.uRealTime.value = this.realTime;

    // Update all 40 notable star markers to their exact orbital positions
    const camPos = this.camera.position;
    let closestNotable: NotableSystem | null = null;
    let closestNotableDist = Infinity;

    for (const marker of this.galaxy.notableMarkers) {
      evaluateStarWorldPosition(marker.system.star.orbit, this.timeMyr, _vA);
      marker.group.position.copy(_vA);
      marker.ringMesh.quaternion.copy(this.camera.quaternion);

      const d = camPos.distanceTo(_vA);
      if (d < closestNotableDist) {
        closestNotableDist = d;
        closestNotable = marker.system;
      }

      // Scale faint ring marker smoothly with distance and keep very discreet at overview zoom
      const ringScale = Math.max(0.11, Math.min(2.1, d * 0.018));
      marker.ringMesh.scale.setScalar(ringScale);
      const isHovered = this.hoveredSystemId === marker.system.id;
      const isActive = this.activeSystem?.system.id === marker.system.id;
      const zoomReveal = THREE.MathUtils.smoothstep(95 - d, 0, 55);
      marker.ringMesh.visible = !isActive;
      marker.ringMaterial.uniforms.uHighlighted.value = isHovered ? 1.0 : 0.0;
      marker.ringMaterial.uniforms.uOpacity.value = isHovered
        ? 0.92
        : 0.16 + 0.42 * zoomReveal;
    }

    // Automatic seamless planetary system reveal when user scrolls close to a notable star
    if (!this.introPlaying && !this.flight) {
      if (!this.activeSystem && closestNotable && closestNotableDist < 1.15) {
        this.activatePlanetarySystem(closestNotable);
      } else if (this.activeSystem) {
        const distToActive = camPos.distanceTo(this.activeSystem.root.position);
        if (distToActive > 2.4) {
          this.exitPlanetarySystem();
        }
      }
    }

    // Update active planetary system & co-moving camera lock
    if (this.activeSystem) {
      evaluateStarWorldPosition(this.activeSystem.system.star.orbit, this.timeMyr, _vA);
      _delta.subVectors(_vA, this.activeSystemLastPos);
      this.activeSystemLastPos.copy(_vA);

      // Keep camera & orbit target co-moving with the orbiting host star
      if (!this.flight) {
        this.camera.position.add(_delta);
        this.controls.target.add(_delta);
      }

      const planetRate = this.isPaused
        ? 0
        : 0.45 + Math.log10(1 + this.timeSpeedMyrPerSec * 2.5) * 1.15;
      this.activeSystem.update(dt, this.realTime, _vA, planetRate);

      // If tracking a specific planet, keep controls.target co-moving with that planet
      if (this.trackedPlanetId && !this.flight) {
        const pHandle = this.activeSystem.planets.find(
          (p) => p.data.id === this.trackedPlanetId
        );
        if (pHandle) {
          pHandle.pivot.getWorldPosition(_vB);
          if (this.trackedPlanetLastPos.lengthSq() > 0) {
            _vC.subVectors(_vB, this.trackedPlanetLastPos);
            this.camera.position.add(_vC);
            this.controls.target.add(_vC);
          }
          this.trackedPlanetLastPos.copy(_vB);
        }
      }
    } else if (this.trackedStar && !this.flight) {
      evaluateStarWorldPosition(this.trackedStar.orbit, this.timeMyr, _vA);
      _delta.subVectors(_vA, this.trackedStarLastPos);
      this.trackedStarLastPos.copy(_vA);
      this.camera.position.add(_delta);
      this.controls.target.add(_delta);
    }

    // Gently dim core sprite when diving right into Sagittarius A* so accretion disc shines crisply
    const distCentre = camPos.length();
    const coreDim = THREE.MathUtils.smoothstep(distCentre, 0.9, 9.0);
    this.galaxy.coreGlowGroup.visible = coreDim > 0.02;
    this.galaxy.coreGlowGroup.scale.setScalar(0.45 + 0.55 * coreDim);

    // 30-second cinematic intro flight OR smooth scripted 'Fly to' OR OrbitControls
    if (this.introPlaying) {
      this.introElapsed += dt;
      const rawT = Math.min(1, this.introElapsed / INTRO_DURATION_SEC);
      const easedT = easeInOutCubic(rawT);

      this.introPosCurve.getPoint(easedT, _vA);
      this.introTargetCurve.getPoint(easedT, _vB);
      this.camera.position.copy(_vA);
      this.camera.lookAt(_vB);
      this.controls.target.copy(_vB);

      if (rawT >= 1) {
        this.introPlaying = false;
        this.controls.enabled = true;
        this.callbacks.onIntroStateChange(false, 1);
      }
    } else if (this.flight) {
      this.flight.elapsed += dt;
      const t = Math.min(1, this.flight.elapsed / this.flight.duration);
      const e = easeInOutCubic(t);

      // Resolve live moving destination target
      const destTarget = _vB.set(0, 0, 0);
      if (this.flight.targetType === 'notable' && this.flight.notableSystem) {
        evaluateStarWorldPosition(this.flight.notableSystem.star.orbit, this.timeMyr, destTarget);
      } else if (this.flight.targetType === 'planet' && this.activeSystem && this.flight.planetId) {
        const pHandle = this.activeSystem.planets.find((p) => p.data.id === this.flight!.planetId);
        if (pHandle) {
          pHandle.pivot.getWorldPosition(destTarget);
          this.trackedPlanetLastPos.copy(destTarget);
        }
      } else if (this.flight.targetType === 'star' && this.flight.starData) {
        evaluateStarWorldPosition(this.flight.starData.orbit, this.timeMyr, destTarget);
        this.trackedStarLastPos.copy(destTarget);
      } else if (this.flight.targetType === 'blackhole') {
        destTarget.set(0, 0, 0);
      } else {
        destTarget.copy(OVERVIEW_TARGET);
      }

      const destPos =
        this.flight.targetType === 'overview'
          ? _vC.copy(this.flight.targetOffset)
          : _vC.copy(destTarget).add(this.flight.targetOffset);

      // Gentle arc lift so camera glides gracefully over the galactic plane
      const arcLift = Math.sin(t * Math.PI) * Math.min(10, this.flight.startPos.distanceTo(destPos) * 0.14);
      this.camera.position.lerpVectors(this.flight.startPos, destPos, e);
      this.camera.position.y += arcLift * (this.flight.targetType === 'planet' ? 0.02 : 1.0);
      this.controls.target.lerpVectors(this.flight.startTarget, destTarget, e);
      this.camera.lookAt(this.controls.target);

      if (t >= 1) {
        this.flight = null;
        this.controls.update();
      }
    } else {
      this.controls.update();
    }

    // Render scene
    if (this.isSoftwareGl || !this.composer) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }

    // Emit HUD telemetry (simulated time, intro progress, scale bar, projected labels) at ~20Hz
    if (nowTs - this.lastHudEmit > 48) {
      this.lastHudEmit = nowTs;
      this.callbacks.onSimTimeUpdate(this.timeMyr);
      if (this.introPlaying) {
        this.callbacks.onIntroStateChange(
          true,
          Math.min(1, this.introElapsed / INTRO_DURATION_SEC)
        );
      }
      this.emitScaleBar();
      this.emitProjectedLabels();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private emitScaleBar(): void {
    const height = Math.max(1, this.container.clientHeight);
    const dist = Math.max(0.005, this.camera.position.distanceTo(this.controls.target));
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const worldPerPixel = (2 * dist * Math.tan(fovRad * 0.5)) / height;

    // Inside planetary system -> display Astronomical Units (AU)
    if (this.activeSystem && dist < 0.95) {
      const maxAU = Math.max(...this.activeSystem.system.planets.map((p) => p.orbitalDistanceAU), 1);
      const maxVisWorld =
        Math.max(...this.activeSystem.system.planets.map((p) => p.visualOrbitRadius), 10) *
        SYSTEM_WORLD_SCALE;
      const auPerWorld = maxAU / maxVisWorld;
      const auPerPixel = worldPerPixel * auPerWorld;

      const auSteps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
      let chosen = auSteps[auSteps.length - 1];
      for (const s of auSteps) {
        const px = s / auPerPixel;
        if (px >= 58 && px <= 155) {
          chosen = s;
          break;
        }
      }
      const pxWidth = Math.max(44, Math.min(160, Math.round(chosen / auPerPixel)));
      this.callbacks.onScaleBarUpdate({
        label: `${chosen} AU`,
        pixelWidth: pxWidth,
      });
      return;
    }

    // Galactic scale -> display light-years (1 world unit = 1,000 ly)
    const lyPerPixel = worldPerPixel * 1000;
    const lySteps = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000, 50000, 100000];
    let chosenLy = lySteps[lySteps.length - 1];
    for (const s of lySteps) {
      const px = s / lyPerPixel;
      if (px >= 58 && px <= 155) {
        chosenLy = s;
        break;
      }
    }
    const pxWidth = Math.max(44, Math.min(160, Math.round(chosenLy / lyPerPixel)));
    this.callbacks.onScaleBarUpdate({
      label: `${chosenLy.toLocaleString('en-GB')} ly`,
      pixelWidth: pxWidth,
    });
  }

  private emitProjectedLabels(): void {
    if (!this.toggles.labels) {
      this.callbacks.onLabelsUpdate([]);
      return;
    }

    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const labels: ProjectedLabel[] = [];

    if (this.activeSystem) {
      // Show planet name labels inside the planetary system
      for (const p of this.activeSystem.planets) {
        p.pivot.getWorldPosition(_proj);
        _proj.y += p.data.visualRadius * SYSTEM_WORLD_SCALE * 1.4;
        _proj.project(this.camera);
        if (_proj.z < -1 || _proj.z > 1) continue;
        const sx = (_proj.x * 0.5 + 0.5) * width;
        const sy = (-_proj.y * 0.5 + 0.5) * height;
        if (sx < 20 || sx > width - 20 || sy < 40 || sy > height - 80) continue;
        labels.push({
          id: p.data.id,
          name: p.data.name,
          spectralClass: this.activeSystem.system.star.spectralClass,
          x: sx,
          y: sy,
          visible: true,
          isActive: p.data.inHabitableZone,
          opacity: 0.92,
        });
      }
      this.callbacks.onLabelsUpdate(labels);
      return;
    }

    // Galactic view: fade out star labels smoothly when zoomed far out so full galaxy stays clean
    const camDist = this.camera.position.length();
    const baseLabelOpacity = THREE.MathUtils.clamp((76 - camDist) / (76 - 34), 0, 0.85);
    if (baseLabelOpacity <= 0.02 && !this.hoveredSystemId) {
      this.callbacks.onLabelsUpdate([]);
      return;
    }

    const placed: Array<{ x: number; y: number }> = [];
    const maxLabels = camDist > 60 ? 12 : camDist > 38 ? 22 : 36;

    const candidates = this.galaxy.notableMarkers
      .map((m) => ({
        marker: m,
        dist: this.camera.position.distanceTo(m.group.position),
      }))
      .sort((a, b) => a.dist - b.dist);

    for (const c of candidates) {
      const isHovered = this.hoveredSystemId === c.marker.system.id;
      if (labels.length >= maxLabels && !isHovered) break;
      if (baseLabelOpacity <= 0.02 && !isHovered) continue;

      _proj.copy(c.marker.group.position).project(this.camera);
      if (_proj.z < -1 || _proj.z > 1) continue;
      const sx = (_proj.x * 0.5 + 0.5) * width;
      const sy = (-_proj.y * 0.5 + 0.5) * height;
      if (sx < 36 || sx > width - 36 || sy < 68 || sy > height - 115) continue;

      if (!isHovered) {
        let overlaps = false;
        for (const pt of placed) {
          if (Math.abs(pt.x - sx) < 76 && Math.abs(pt.y - sy) < 18) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;
      }
      placed.push({ x: sx, y: sy });

      // Additional per-star proximity attenuation so nearby stars read crispest
      const proxFade = THREE.MathUtils.clamp((92 - c.dist) / 52, 0.25, 1.0);
      const opacity = isHovered ? 1.0 : Number((baseLabelOpacity * proxFade).toFixed(2));
      if (opacity < 0.04) continue;

      labels.push({
        id: c.marker.system.id,
        name: c.marker.system.name,
        spectralClass: c.marker.system.star.spectralClass,
        x: sx,
        y: sy,
        visible: true,
        isActive: isHovered,
        opacity,
      });
    }

    this.callbacks.onLabelsUpdate(labels);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('resize', this.onResize);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('dblclick', this.onDoubleClick);
    dom.removeEventListener('pointerleave', this.onPointerLeave);
    dom.removeEventListener('webglcontextlost', this.onContextLost);
    dom.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.exitPlanetarySystem();
    this.galaxy.dispose();
    this.pickingTarget.dispose();
    this.envRenderTarget?.dispose();
    this.composer?.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
