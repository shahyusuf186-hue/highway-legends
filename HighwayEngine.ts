import * as THREE from 'three';
import {
  ATMOSPHERES,
  AtmospherePalette,
  BARRIER_HEIGHT,
  BARRIER_INNER_X,
  BARRIER_WIDTH,
  BASE_CRUISE_SPEED,
  COIN_MAGNET_RADIUS,
  COIN_SCORE,
  COIN_VALUE,
  COMBO_DURATION,
  DESPAWN_Z,
  DISTANCE_FOR_MAX_DIFF,
  getCarSpec,
  KMH_PER_MS,
  LANE_CENTERS,
  LANE_COUNT,
  LANE_WIDTH,
  MAX_COMBO,
  MAX_CRUISE_SPEED,
  MIN_BRAKE_SPEED,
  NEAR_MISS_MARGIN,
  NEAR_MISS_SCORE,
  NITRO_BONUS,
  NITRO_DRAIN_PER_SEC,
  NITRO_MIN_START,
  NITRO_NEAR_MISS_GAIN,
  NITRO_PASSIVE_REGEN,
  NITRO_PICKUP_GAIN,
  PLAYER_HALF_LENGTH,
  PLAYER_HALF_WIDTH,
  PLAYER_MAX_X,
  ROAD_LENGTH,
  ROAD_TOTAL_WIDTH,
  ROAD_Z_OFFSET,
  SIDE_SCRAPE_MAX_OVERLAP,
  SPAWN_Z,
  THROTTLE_BONUS,
} from './constants';
import { SoundEngine } from './audio';
import {
  buildSkyEnvTarget,
  createBarrierTexture,
  createCliffTexture,
  createContactShadowTexture,
  createHeadlightConeTexture,
  createRoadTextures,
  createSignAtlas,
} from './textures';
import {
  CalloutEvent,
  CarSpec,
  GamePhase,
  HudListener,
  HudSnapshot,
  InputState,
  RunSummary,
  TimeOfDay,
} from './types';
import {
  applyAtlasLiveryShader,
  applyGpuPropScroll,
  buildPlayerCar,
  createTrafficEntity,
  freezeObject,
  GeometryBatch,
  PlayerCarRig,
  ScrollUniform,
  TRAFFIC_POOL_PLAN,
  TrafficEntity,
  TrafficInstancedRenderer,
  TrafficKind,
} from './vehicleBuilder';

interface CoinEntity {
  x: number;
  y: number;
  z: number;
  phase: number;
}

interface NitroEntity {
  mesh: THREE.Group;
  active: boolean;
  x: number;
  y: number;
  z: number;
  phase: number;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  age: number;
  life: number;
  sizeStart: number;
  sizeEnd: number;
  r: number;
  g: number;
  b: number;
  rot: number;
  rotSpeed: number;
}

interface SpeedLine {
  cos: number;
  sin: number;
  dist: number;
  speed: number;
  len: number;
  width: number;
  cyan: boolean;
}

export interface EngineCallbacks {
  onPhaseChange: (phase: GamePhase) => void;
  onRunFinished: (summary: RunSummary) => void;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Sin-free hash12 avoids mediump overflow/banding on Android GPUs; uSunDir is pre-normalized.
const SKY_FRAG = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uStarIntensity;
  uniform vec2 uSkyPhases;
  varying vec3 vWorldDir;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
    col = mix(col, uTop, smoothstep(0.22, 0.78, h));

    float sunDot = max(dot(dir, uSunDir), 0.0);
    float s2 = sunDot * sunDot;

    if (dir.y > 0.015 && dir.y < 0.68) {
      vec2 cuv = dir.xz / (dir.y + 0.24) * 1.45;
      cuv.x += uSkyPhases.x;
      float c = noise(cuv) * 0.6 + noise(cuv * 2.3 + 4.1) * 0.4;
      float cloudMask = smoothstep(0.56, 0.86, c) * smoothstep(0.015, 0.14, h) * (1.0 - smoothstep(0.32, 0.68, h));
      vec3 cloudCol = mix(uHorizon * 0.98 + vec3(0.08), uSunColor * 1.15, s2 * 0.75);
      col = mix(col, cloudCol, cloudMask * 0.42);
    }

    float s4 = s2 * s2;
    float s8 = s4 * s4;
    float s10 = s8 * s2;
    float s20 = s10 * s10;
    float s40 = s20 * s20;
    float s90 = s40 * s40 * s10;
    col += uSunColor * (s10 * 0.34 + s90 * 0.65);
    float disc = smoothstep(0.9982, 0.9994, sunDot);
    col = mix(col, vec3(1.0, 0.98, 0.92), disc);

    if (uStarIntensity > 0.01 && dir.y > 0.14) {
      vec2 suv = floor(dir.xz / (dir.y + 0.1) * 140.0);
      float s = hash12(suv);
      if (s > 0.994) {
        float twinkle = 0.65 + 0.35 * sin(uSkyPhases.y + s * 60.0);
        col += vec3(0.92, 0.95, 1.0) * uStarIntensity * twinkle * smoothstep(0.14, 0.42, dir.y);
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

const OCEAN_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

// Pre-wrapped [0, 2pi) phases + overflow-safe scaled fog distance + early fog exit.
const OCEAN_FRAG = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSpec;
  uniform vec3 uFogColor;
  uniform float uFogDensitySq10k;
  uniform vec3 uSunDir;
  uniform vec4 uWavePhases;
  varying vec3 vWorldPos;

  void main() {
    vec3 toCamS = (cameraPosition - vWorldPos) * 0.01;
    float distSqS = dot(toCamS, toCamS);
    float fogFactor = 1.0 - exp(-uFogDensitySq10k * distSqS);
    if (fogFactor > 0.975) {
      gl_FragColor = vec4(uFogColor, 1.0);
      return;
    }

    float wx = vWorldPos.x;
    float wz = vWorldPos.z;
    float w1 = sin(wx * 0.171 + uWavePhases.x) * cos(wz * 0.119 + uWavePhases.y);
    float w2 = sin(wx * 0.387 - wz * 0.2635 + uWavePhases.z) * 0.5;
    float wave = w1 + w2;

    float shoreDist = clamp((-22.4 - wx) * 0.0263158, 0.0, 1.0);
    vec3 base = mix(uShallow, uDeep, smoothstep(0.0, 1.0, shoreDist));
    base += wave * 0.025;

    if (shoreDist < 0.14) {
      float foamLine = sin(wx * 1.2 + wz * 0.12 + uWavePhases.w) * 0.5 + 0.5;
      float foam = (1.0 - smoothstep(0.0, 0.14, shoreDist)) * (0.5 + 0.5 * foamLine);
      base = mix(base, vec3(0.95, 0.98, 1.0), foam * 0.72);
    }

    vec3 viewDir = toCamS * inversesqrt(max(distSqS, 0.00001));
    vec3 normal = normalize(vec3(wave * 0.085, 1.0, (w2 - w1) * 0.075));
    vec3 halfVec = normalize(uSunDir + viewDir);
    float ndh = max(dot(normal, halfVec), 0.0);
    float n2 = ndh * ndh;
    float n4 = n2 * n2;
    float n8 = n4 * n4;
    float n16 = n8 * n8;
    float n40 = n16 * n16 * n8;
    float n80 = n40 * n40;
    float n160 = n80 * n80;
    vec3 col = base + uSpec * (n40 * 0.65 + n160 * 1.4);

    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }
`;

const SPEED_LINE_VERT = /* glsl */ `
  attribute vec4 aColor;
  varying vec4 vColor;
  void main() {
    vColor = aColor;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const SPEED_LINE_FRAG = /* glsl */ `
  precision mediump float;
  varying vec4 vColor;
  void main() {
    gl_FragColor = vColor;
  }
`;

const VIGNETTE_VERT = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const VIGNETTE_FRAG = /* glsl */ `
  precision mediump float;
  uniform float uAspect;
  uniform float uInvDiag;
  uniform float uOpacity;
  varying vec2 vNdc;
  void main() {
    vec2 d = vec2(vNdc.x * uAspect, vNdc.y - 0.12);
    float r = length(d) * uInvDiag;
    float v = smoothstep(0.46, 1.04, r);
    gl_FragColor = vec4(0.0, 0.72, 1.0, v * uOpacity);
  }
`;

const INV_ROAD_TILE = 36 / ROAD_LENGTH;
const INV_BARRIER_TILE = 64 / ROAD_LENGTH;
const INV_WHEEL_R = 1 / 0.36;
const INV_DIST_MAX = 1 / DISTANCE_FOR_MAX_DIFF;
const INV_COMBO_DUR = 1 / COMBO_DURATION;
const PROP_SPAN = 440;
const PROP_MIN_Z = -280;
const GLOW_PARTICLE_CAP = 160;
const SMOKE_PARTICLE_CAP = 110;
const COIN_POOL_CAP = 36;
const SPEED_LINE_COUNT = 42;
const COIN_MAGNET_DIST_SQ = COIN_MAGNET_RADIUS * COIN_MAGNET_RADIUS * 2.1;
const GEAR_THRESHOLDS = [0, 95, 155, 210, 265, 325, 440] as const;
const TWO_PI = Math.PI * 2;
const BIT_COUNT_16 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4] as const;

const SIGN_DEFS: ReadonlyArray<readonly [string, string, string]> = [
  ['1', 'SUNSET BAY', 'EXPRESSWAY · 4 KM'],
  ['1', 'PACIFIC CLIFFS', 'SCENIC COAST · 8 KM'],
  ['101', 'GOLDEN HARBOR', 'DOWNTOWN · 12 KM'],
];

const SHADOW_BOUNDS: Record<TimeOfDay, readonly [number, number, number, number]> = {
  golden: [-22, 17, 10, -10],
  dusk: [-23, 18, 8, -8],
  noon: [-25, 19, 19, -24],
};

function dampAlpha(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

function wrapMod(val: number, period: number): number {
  const m = val % period;
  return m < 0 ? m + period : m;
}

function formatMilestoneBonus(n: number): string {
  const s = String(n | 0);
  if (s.length <= 3) return s;
  return `${s.slice(0, -3)},${s.slice(-3)}`;
}

export class HighwayEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  public readonly sound: SoundEngine;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private fog: THREE.FogExp2;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private pmrem: THREE.PMREMGenerator;
  private envTargetCache = new Map<TimeOfDay, THREE.WebGLRenderTarget>();
  private currentEnvMap: THREE.Texture | null = null;
  private currentTod: TimeOfDay;
  private envMaterials: THREE.MeshStandardMaterial[] = [];
  private disposableGeos: THREE.BufferGeometry[] = [];
  private disposableMats: THREE.Material[] = [];
  private staticInsts: THREE.InstancedMesh[] = [];
  private isMobilePerf: boolean;
  private isLowEndMobile: boolean;

  // Smart DPR & dynamic resolution safeguard
  private basePixelRatio: number;
  private effectiveMaxDpr: number;
  private currentPixelRatio: number;
  private minPixelRatio: number;
  private perfWindowSum = 0;
  private perfWindowCount = 0;
  private perfSlowFrames = 0;
  private perfCooldown = 3.5;
  private pendingDprRecover = false;
  private resizeTimer: number | null = null;

  // Dynamic environment materials/textures & GPU scroll uniform
  private propScrollUniform: ScrollUniform = { value: 0 };
  private oceanPhases = new THREE.Vector4(0, 0, 0, 0);
  private skyPhases = new THREE.Vector2(0, 0);
  private skyMat!: THREE.ShaderMaterial;
  private oceanMat!: THREE.ShaderMaterial;
  private roadMap!: THREE.CanvasTexture;
  private roadRoughMap!: THREE.CanvasTexture;
  private roadMat!: THREE.MeshStandardMaterial;
  private barrierMap!: THREE.CanvasTexture;
  private signAtlas!: THREE.CanvasTexture;
  private cliffTex!: THREE.CanvasTexture;
  private lampBulbMat!: THREE.MeshBasicMaterial;
  private cliffMat!: THREE.MeshLambertMaterial;
  private mountainMat!: THREE.MeshBasicMaterial;
  private mountainFarMat!: THREE.MeshBasicMaterial;
  private shadowTex!: THREE.Texture;
  private headlightTex!: THREE.Texture;
  private trafficRenderer!: TrafficInstancedRenderer;

  // Player state & cached car rigs
  private currentSpec: CarSpec;
  private playerRigCache = new Map<string, PlayerCarRig>();
  private playerRig!: PlayerCarRig;
  private playerX = LANE_CENTERS[2] * 0.5;
  private playerVx = 0;
  private playerYaw = 0;
  private playerRoll = 0;
  private playerPitch = 0;
  private wheelSpinRad = 0;
  private playerBrakeVal = 2.1;
  private speed = 34;
  private nitro = 100;
  private nitroActive = false;
  private nitroBurstMinTimer = 0;
  private prevNitroInput = false;
  private gear = 3;
  private rpmNorm = 0.55;
  private scrapeCooldown = 0;
  private hitstopTimer = 0;
  private crashTimer = 0;
  private crashSpinVel = 0;
  private crashYaw = 0;
  private crashTilt = 0;
  private nitroParticleAccum = 0;
  private tireSmokeAccum = 0;
  private crashSmokeAccum = 0;

  // Camera & cached viewport state
  private camPos = new THREE.Vector3(3.9, 1.55, 4.7);
  private camLook = new THREE.Vector3(-0.35, 1.05, -14);
  private camFov = 54;
  private camRoll = 0;
  private shakeMag = 0;
  private garageOrbitOffset = 0;
  private viewWidth = 1280;
  private viewHeight = 720;
  private aspect = 16 / 9;
  private isPortrait = false;
  private cachedTouchMetersPerPx = LANE_WIDTH / 96;

  // Gameplay & scoring state
  private phase: GamePhase = 'menu';
  private elapsed = 0;
  private nextMilestoneKm = 1;
  private score = 0;
  private distance = 0;
  private coinsRun = 0;
  private topSpeedKmh = 0;
  private combo = 1;
  private comboTimer = 0;
  private nearMisses = 0;
  private bestCombo = 1;
  private bestScoreRef = 0;
  private beatBestAnnounced = false;
  private calloutSeq = 1;
  private latestCallout: CalloutEvent | null = null;
  private crashFlashId = 0;
  private scrapeFlashId = 0;
  private summarySent = false;

  // Flat data-only traffic pool + compact active list + per-lane buckets
  private trafficPool: TrafficEntity[] = [];
  private activeTraffic: TrafficEntity[] = [];
  private trafficByKind: Record<TrafficKind, TrafficEntity[]> = {
    sedan: [],
    coupe: [],
    suv: [],
    truck: [],
    bus: [],
  };
  private laneTraffic: TrafficEntity[][] = [[], [], [], []];
  private laneOrder = [0, 1, 2, 3];
  private candidateBuf: TrafficEntity[] = [];
  private spawnTimer = 0.9;

  // Pooled coins (single vertex-colored InstancedMesh) & nitro canisters
  private coinPool: CoinEntity[] = [];
  private activeCoinCount = 0;
  private coinInst!: THREE.InstancedMesh;
  private nitroPool: NitroEntity[] = [];
  private coinWaveTimer = 1.1;
  private nitroPickupTimer = 15;

  // Pooled compact swap-with-last InstancedMesh particles
  private glowParticles: Particle[] = [];
  private glowCount = 0;
  private smokeParticles: Particle[] = [];
  private smokeCount = 0;
  private glowMesh!: THREE.InstancedMesh;
  private smokeMesh!: THREE.InstancedMesh;

  // Pure WebGL screen-space speed lines & nitro vignette (zero 2D canvas compositor overhead!)
  private speedLines: SpeedLine[] = [];
  private speedLinesGeo!: THREE.BufferGeometry;
  private speedLinesPosAttr!: THREE.BufferAttribute;
  private speedLinesColAttr!: THREE.BufferAttribute;
  private speedLinesMesh!: THREE.Mesh;
  private vignetteMat!: THREE.ShaderMaterial;
  private vignetteMesh!: THREE.Mesh;
  private vignetteOpacity = 0;
  private fxScaleX = 1.25;
  private fxScaleY = 2.2;

  // Mutable reused HUD snapshot & direct subscriber list (zero React re-renders during play)
  private hudListeners: HudListener[] = [];
  private hudIntervalS: number;
  private hudState: HudSnapshot = {
    phase: 'menu',
    score: 0,
    distance: 0,
    coinsRun: 0,
    speedKmh: 0,
    topSpeedKmh: 0,
    gear: 1,
    rpmNorm: 0.3,
    nitro: 72,
    nitroActive: false,
    braking: false,
    combo: 1,
    comboTimerNorm: 0,
    nearMisses: 0,
    isNewBest: false,
    difficulty: 1,
    callout: null,
    crashFlashId: 0,
    scrapeFlashId: 0,
    swipeFeedbackDir: 0,
    swipeFeedbackSeq: 0,
  };
  private hudEmitAccum = 0;
  private hudDirty = false;

  // Input & zero-allocation touch swipe / drag steering state
  private input: InputState = {
    left: false,
    right: false,
    up: false,
    down: false,
    nitro: false,
  };
  private touchDragging = false;
  private touchMovedPastSlop = false;
  private touchTargetActive = false;
  private touchTargetX = LANE_CENTERS[1];
  private touchStartClientX = 0;
  private touchStartClientY = 0;
  private touchLastClientX = 0;
  private touchStartTimeMs = 0;
  private touchLastMoveTimeMs = 0;
  private touchStartPlayerX = LANE_CENTERS[1];
  private touchAnchorLaneX = LANE_CENTERS[1];
  private touchVelPx = 0;
  private touchVelAccumDx = 0;
  private touchPeakAbsDy = 0;
  private laneKick = 0;
  private lastLaneIdx = 1;
  private swipeFeedbackDir: -1 | 0 | 1 = 0;
  private swipeFeedbackSeq = 0;
  private lastSwipeCueTime = -1;

  // Loop state
  private rafId = 0;
  private lastFrameMs = 0;
  private smoothDt = 1 / 60;
  private disposed = false;

  // Reusable math
  private targetCamPos = new THREE.Vector3();
  private targetCamLook = new THREE.Vector3();
  private tmpVec = new THREE.Vector3();

  constructor(
    container: HTMLElement,
    initialCarId: string,
    initialTimeOfDay: TimeOfDay,
    initialMuted: boolean,
    initialBestScore: number,
    callbacks: EngineCallbacks
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.bestScoreRef = initialBestScore;
    this.currentSpec = getCarSpec(initialCarId);
    this.currentTod = initialTimeOfDay;

    const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
    const isAndroid = /Android/i.test(ua);
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const rawDpr = window.devicePixelRatio || 1;
    const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 6;
    const devMem =
      (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;

    this.isMobilePerf = isTouch || isAndroid || window.innerWidth < 768;
    this.isLowEndMobile =
      this.isMobilePerf && (devMem <= 3 || cores <= 4 || (isAndroid && rawDpr <= 2.0 && cores <= 6));
    this.hudIntervalS = this.isMobilePerf ? 1 / 20 : 1 / 30;
    this.sound = new SoundEngine(initialMuted, this.isMobilePerf);

    this.basePixelRatio = Math.min(
      rawDpr,
      this.isLowEndMobile ? 1.15 : this.isMobilePerf ? 1.35 : 1.75
    );
    this.minPixelRatio = this.isMobilePerf ? 0.78 : 1.0;
    this.effectiveMaxDpr = this.basePixelRatio;
    this.currentPixelRatio = this.basePixelRatio;

    this.viewWidth = Math.max(1, container.clientWidth);
    this.viewHeight = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isMobilePerf,
      alpha: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.isMobilePerf
      ? THREE.BasicShadowMap
      : THREE.PCFShadowMap;
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.style.userSelect = 'none';
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    this.scene = new THREE.Scene();
    const pal = ATMOSPHERES[initialTimeOfDay];
    this.fog = new THREE.FogExp2(pal.fogColor, pal.fogDensity);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(pal.fogColor);
    // Keep scene.environment null so matte MeshLambertMaterial scenery skips PMREM IBL lookups
    this.scene.environment = null;

    // Tight near/far ratio (0.6..640) improves depth-buffer precision on Android GPUs
    this.camera = new THREE.PerspectiveCamera(
      54,
      this.viewWidth / this.viewHeight,
      0.6,
      640
    );

    this.hemiLight = new THREE.HemisphereLight(
      pal.hemiSky,
      pal.hemiGround,
      pal.hemiIntensity * 1.18
    );
    freezeObject(this.hemiLight);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(pal.sunColor, pal.sunIntensity);
    this.sunLight.castShadow = true;
    const shadowSize = this.isMobilePerf ? 512 : 1024;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 94;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    if (!this.isMobilePerf) {
      this.sunLight.shadow.radius = 2;
    }
    this.sunLight.matrixAutoUpdate = false;
    this.sunLight.target.matrixAutoUpdate = false;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.shadowTex = createContactShadowTexture(this.isMobilePerf);
    this.headlightTex = createHeadlightConeTexture(this.isMobilePerf);
    this.currentEnvMap = this.getOrCreateEnvMap(initialTimeOfDay);

    this.buildEnvironment(pal);
    this.trafficRenderer = new TrafficInstancedRenderer(
      this.scene,
      this.shadowTex,
      this.currentEnvMap,
      this.isMobilePerf
    );
    this.buildTrafficPool();
    this.buildPlayer(this.currentSpec);
    this.buildPickupPool();
    this.buildParticles();
    this.buildScreenFx();
    this.applyAtmosphere(initialTimeOfDay);
    this.applyResize(true);

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.camera.updateMatrixWorld();

    // Pre-upload all textures and compile+link both main-pass & instanced shadow-depth shaders
    this.warmupGpu();

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
      false
    );
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.flushHud();
    if (!document.hidden) {
      this.startLoop();
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.disposableGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.disposableMats.push(m);
    return m;
  }

  private trackEnvMat<T extends THREE.MeshStandardMaterial>(m: T): T {
    m.envMap = this.currentEnvMap;
    this.disposableMats.push(m);
    this.envMaterials.push(m);
    return m;
  }

  private registerStaticInst(mesh: THREE.InstancedMesh): void {
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    freezeObject(mesh);
    this.scene.add(mesh);
    this.staticInsts.push(mesh);
  }

  private setPixelRatioSafe(dpr: number): void {
    const cur =
      typeof this.renderer.getPixelRatio === 'function'
        ? this.renderer.getPixelRatio()
        : this.currentPixelRatio;
    if (Math.abs(cur - dpr) > 0.005) {
      this.renderer.setPixelRatio(dpr);
    }
  }

  private getOrCreateEnvMap(tod: TimeOfDay): THREE.Texture {
    const cached = this.envTargetCache.get(tod);
    if (cached) return cached.texture;
    const rt = buildSkyEnvTarget(this.pmrem, ATMOSPHERES[tod]);
    this.envTargetCache.set(tod, rt);
    return rt.texture;
  }

  private buildEnvironment(pal: AtmospherePalette): void {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    // Sky dome rendered LAST among opaque meshes (renderOrder = 100) for hardware early-Z rejection
    this.skyMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthTest: true,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTop: { value: new THREE.Color(pal.skyTop) },
          uMid: { value: new THREE.Color(pal.skyMid) },
          uHorizon: { value: new THREE.Color(pal.skyHorizon) },
          uSunDir: { value: new THREE.Vector3(...pal.sunDir).normalize() },
          uSunColor: { value: new THREE.Color(pal.sunColor) },
          uStarIntensity: { value: pal.starIntensity },
          uSkyPhases: { value: this.skyPhases },
        },
      })
    );
    const skyDome = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(560, 18, 10)),
      this.skyMat
    );
    skyDome.renderOrder = 100;
    skyDome.frustumCulled = false;
    freezeObject(skyDome);
    this.scene.add(skyDome);

    // Highway asphalt deck (PBR + roughnessMap + envMap for sunlit tire-track sheen)
    const roadTextures = createRoadTextures(maxAniso, this.isMobilePerf, this.isLowEndMobile);
    this.roadMap = roadTextures.map;
    this.roadRoughMap = roadTextures.roughnessMap;
    this.roadMat = this.trackEnvMat(
      new THREE.MeshStandardMaterial({
        map: this.roadMap,
        roughnessMap: this.roadRoughMap,
        roughness: pal.roadRoughness,
        metalness: 0.14,
        color: pal.roadTint,
        envMapIntensity: 0.9,
      })
    );
    const roadMesh = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(ROAD_TOTAL_WIDTH, ROAD_LENGTH)),
      this.roadMat
    );
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, 0, ROAD_Z_OFFSET);
    roadMesh.receiveShadow = true;
    freezeObject(roadMesh);
    this.scene.add(roadMesh);

    // Raised concrete Jersey barriers (2 static draw calls total)
    this.barrierMap = createBarrierTexture(maxAniso, this.isMobilePerf);
    const barrierTopMat = this.trackMat(new THREE.MeshLambertMaterial({ color: '#c4c8cf' }));
    const barrierSideMat = this.trackMat(new THREE.MeshLambertMaterial({ map: this.barrierMap }));

    const coreBatch = new GeometryBatch();
    coreBatch.addBox(
      BARRIER_WIDTH,
      BARRIER_HEIGHT,
      ROAD_LENGTH,
      -(BARRIER_INNER_X + BARRIER_WIDTH / 2),
      BARRIER_HEIGHT / 2,
      ROAD_Z_OFFSET
    );
    coreBatch.addBox(
      BARRIER_WIDTH,
      BARRIER_HEIGHT,
      ROAD_LENGTH,
      BARRIER_INNER_X + BARRIER_WIDTH / 2,
      BARRIER_HEIGHT / 2,
      ROAD_Z_OFFSET
    );
    const barrierCore = new THREE.Mesh(this.trackGeo(coreBatch.bake(false)!), barrierTopMat);
    barrierCore.receiveShadow = false;
    freezeObject(barrierCore);
    this.scene.add(barrierCore);

    const stripeBatch = new GeometryBatch();
    const leftStrip = new THREE.PlaneGeometry(ROAD_LENGTH, BARRIER_HEIGHT);
    leftStrip.rotateY(Math.PI / 2);
    stripeBatch.add(leftStrip, -(BARRIER_INNER_X - 0.008), BARRIER_HEIGHT / 2, ROAD_Z_OFFSET);

    const rightStrip = new THREE.PlaneGeometry(ROAD_LENGTH, BARRIER_HEIGHT);
    rightStrip.rotateY(-Math.PI / 2);
    const rUv = rightStrip.attributes.uv;
    for (let i = 0; i < rUv.count; i++) {
      rUv.setX(i, 1 - rUv.getX(i));
    }
    stripeBatch.add(rightStrip, BARRIER_INNER_X - 0.008, BARRIER_HEIGHT / 2, ROAD_Z_OFFSET);

    const barrierStripes = new THREE.Mesh(this.trackGeo(stripeBatch.bake(true)!), barrierSideMat);
    barrierStripes.receiveShadow = !this.isMobilePerf;
    freezeObject(barrierStripes);
    this.scene.add(barrierStripes);

    // Coastal promenade seawalls + beach + right earth merged by material
    const staticGroundMat = this.trackMat(new THREE.MeshLambertMaterial({ vertexColors: true }));
    const groundBatch = new GeometryBatch();
    groundBatch.addColoredBox(4.8, 2.4, ROAD_LENGTH, '#9a9da3', -11.2, -0.85, ROAD_Z_OFFSET);
    groundBatch.addColoredBox(6.6, 2.4, ROAD_LENGTH, '#9a9da3', 12.1, -0.85, ROAD_Z_OFFSET);
    const beachGeo = new THREE.PlaneGeometry(18, ROAD_LENGTH).rotateX(-Math.PI / 2);
    groundBatch.addColored(beachGeo, '#dec293', -19.5, -1.3, ROAD_Z_OFFSET, 0, 0, 0.12);
    const earthGeo = new THREE.PlaneGeometry(280, 880).rotateX(-Math.PI / 2);
    groundBatch.addColored(earthGeo, '#9c7d5a', 152, -0.6, ROAD_Z_OFFSET);
    const staticGround = new THREE.Mesh(this.trackGeo(groundBatch.bake(false, true)!), staticGroundMat);
    freezeObject(staticGround);
    this.scene.add(staticGround);

    // Animated glistening coastal ocean (renderOrder = 10 for early-Z behind road/beach/seawall)
    this.oceanMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: OCEAN_VERT,
        fragmentShader: OCEAN_FRAG,
        fog: false,
        uniforms: {
          uDeep: { value: new THREE.Color(pal.oceanDeep) },
          uShallow: { value: new THREE.Color(pal.oceanShallow) },
          uSpec: { value: new THREE.Color(pal.oceanSpec) },
          uFogColor: { value: new THREE.Color(pal.fogColor) },
          uFogDensitySq10k: { value: pal.fogDensity * pal.fogDensity * 10000.0 },
          uSunDir: { value: new THREE.Vector3(...pal.sunDir).normalize() },
          uWavePhases: { value: this.oceanPhases },
        },
      })
    );
    const ocean = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(460, 880)),
      this.oceanMat
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(-244, -1.65, ROAD_Z_OFFSET);
    ocean.renderOrder = 10;
    freezeObject(ocean);
    this.scene.add(ocean);

    // Distant layered coastal mountain silhouettes (2 static draw calls)
    this.mountainMat = this.trackMat(new THREE.MeshBasicMaterial({ color: pal.mountainColor }));
    this.mountainFarMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: pal.mountainFarColor })
    );
    const mtnNearBatch = new GeometryBatch();
    const mtnFarBatch = new GeometryBatch();
    const mtnSpecs: Array<[number, number, number, number, number, boolean]> = [
      [-125, -4, -390, 95, 42, true],
      [-45, -4, -420, 75, 28, true],
      [68, -4, -405, 110, 58, true],
      [155, -4, -355, 105, 68, false],
      [115, -4, -300, 78, 46, false],
      [-185, -4, -310, 88, 34, false],
      [135, -4, 240, 110, 56, true],
      [60, -4, 310, 95, 40, true],
      [-130, -4, 280, 90, 32, true],
    ];
    for (const [mx, my, mz, mr, mh, isFar] of mtnSpecs) {
      const target = isFar ? mtnFarBatch : mtnNearBatch;
      target.add(new THREE.ConeGeometry(mr, mh, 7), mx, my + mh * 0.42, mz, 0, mx * 0.13, 0, 1.5, 1, 0.72);
    }
    const mtnNear = new THREE.Mesh(this.trackGeo(mtnNearBatch.bake(false)!), this.mountainMat);
    const mtnFar = new THREE.Mesh(this.trackGeo(mtnFarBatch.bake(false)!), this.mountainFarMat);
    freezeObject(mtnNear);
    freezeObject(mtnFar);
    this.scene.add(mtnNear);
    this.scene.add(mtnFar);

    const dummy = new THREE.Object3D();

    // 1. Coastal palm trees -> SINGLE vertex-colored GPU-scrolled InstancedMesh (1 draw, 0 uploads!)
    const palmBatch = new GeometryBatch();
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.28, 7.6, this.isMobilePerf ? 5 : 7);
    trunkGeo.translate(0, 3.8, 0);
    trunkGeo.rotateZ(0.11);
    palmBatch.addColored(trunkGeo, '#7b5b43');

    const frondEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    const frondQuat = new THREE.Quaternion();
    const frondMat4 = new THREE.Matrix4();
    const frondPos = new THREE.Vector3(-0.82, 7.45, 0);
    const unitScale = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < 7; i++) {
      const fg = new THREE.BoxGeometry(0.58, 0.08, 3.1).translate(0, 0, 1.45);
      frondEuler.set(0.36 + (i % 3) * 0.12, (i / 7) * TWO_PI + 0.3, 0, 'XYZ');
      frondQuat.setFromEuler(frondEuler);
      frondMat4.compose(frondPos, frondQuat, unitScale);
      fg.applyMatrix4(frondMat4);
      palmBatch.addColored(fg, i % 2 === 0 ? '#2f6d37' : '#3f8644');
    }
    const palmGeo = this.trackGeo(palmBatch.bake(false, true)!);
    const palmMat = this.trackMat(new THREE.MeshLambertMaterial({ vertexColors: true }));
    applyGpuPropScroll(palmMat, this.propScrollUniform, PROP_MIN_Z, PROP_SPAN);

    const palmPairs = 18;
    const palmInst = new THREE.InstancedMesh(palmGeo, palmMat, palmPairs * 2);
    const palmSpacing = PROP_SPAN / palmPairs;
    for (let i = 0; i < palmPairs; i++) {
      const zL = PROP_MIN_Z + i * palmSpacing;
      dummy.position.set(-11.2, 0.25, zL);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(0.92 + (i % 3) * 0.14);
      dummy.updateMatrix();
      palmInst.setMatrixAt(i * 2, dummy.matrix);

      const zR = zL + palmSpacing * 0.45;
      dummy.position.set(12.3, 0.25, zR);
      dummy.rotation.set(0, Math.PI, 0);
      dummy.scale.setScalar(0.95 + ((i + 1) % 3) * 0.15);
      dummy.updateMatrix();
      palmInst.setMatrixAt(i * 2 + 1, dummy.matrix);
    }
    this.registerStaticInst(palmInst);

    // 2. Highway streetlights -> 2 GPU-scrolled InstancedMeshes (pole + HDR basic bulb, 0 uploads!)
    const poleMat = this.isMobilePerf
      ? this.trackMat(new THREE.MeshLambertMaterial({ color: '#6b7482' }))
      : this.trackEnvMat(
          new THREE.MeshStandardMaterial({
            color: '#5c6470',
            metalness: 0.65,
            roughness: 0.38,
            envMapIntensity: 1.0,
          })
        );
    applyGpuPropScroll(poleMat, this.propScrollUniform, PROP_MIN_Z, PROP_SPAN);

    this.lampBulbMat = this.trackMat(new THREE.MeshBasicMaterial({ color: '#fff4d4' }));
    applyGpuPropScroll(this.lampBulbMat, this.propScrollUniform, PROP_MIN_Z, PROP_SPAN);

    const poleBatch = new GeometryBatch();
    poleBatch.add(new THREE.CylinderGeometry(0.08, 0.13, 8.2, 5).translate(0, 4.1, 0));
    poleBatch.addBox(2.6, 0.12, 0.12, 1.2, 8.1, 0, 0, 0, -0.12);
    const poleArmGeo = this.trackGeo(poleBatch.bake(false)!);
    const bulbGeo = this.trackGeo(new THREE.BoxGeometry(0.92, 0.14, 0.34).translate(2.3, 8.15, 0));

    const lampPairs = 14;
    const lampPoleInst = new THREE.InstancedMesh(poleArmGeo, poleMat, lampPairs * 2);
    const lampBulbInst = new THREE.InstancedMesh(bulbGeo, this.lampBulbMat, lampPairs * 2);
    const lampSpacing = PROP_SPAN / lampPairs;
    for (let i = 0; i < lampPairs; i++) {
      const z = PROP_MIN_Z + i * lampSpacing;
      dummy.position.set(-9.35, 0.2, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      lampPoleInst.setMatrixAt(i * 2, dummy.matrix);
      lampBulbInst.setMatrixAt(i * 2, dummy.matrix);

      dummy.position.set(9.35, 0.2, z);
      dummy.rotation.set(0, Math.PI, 0);
      dummy.updateMatrix();
      lampPoleInst.setMatrixAt(i * 2 + 1, dummy.matrix);
      lampBulbInst.setMatrixAt(i * 2 + 1, dummy.matrix);
    }
    this.registerStaticInst(lampPoleInst);
    this.registerStaticInst(lampBulbInst);

    // 3. Overhead highway gantry arches -> 2 GPU-scrolled InstancedMeshes + 1 POT sign atlas (6 -> 2 draws!)
    this.signAtlas = createSignAtlas(SIGN_DEFS, this.isMobilePerf);
    const gantryMat = this.trackEnvMat(
      new THREE.MeshStandardMaterial({
        color: '#d2d7de',
        metalness: 0.62,
        roughness: 0.35,
        envMapIntensity: 1.0,
      })
    );
    applyGpuPropScroll(gantryMat, this.propScrollUniform, PROP_MIN_Z, PROP_SPAN);

    const signMat = this.trackMat(
      new THREE.MeshLambertMaterial({
        map: this.signAtlas,
        emissiveMap: this.signAtlas,
        emissive: '#ffffff',
        emissiveIntensity: 0.28,
      })
    );
    applyAtlasLiveryShader(signMat, {
      uniform: this.propScrollUniform,
      minZ: PROP_MIN_Z,
      span: PROP_SPAN,
    });

    const frameBatch = new GeometryBatch();
    frameBatch.add(new THREE.CylinderGeometry(0.22, 0.28, 7.8, 7), -9.4, 3.9, 0);
    frameBatch.add(new THREE.CylinderGeometry(0.22, 0.28, 7.8, 7), 9.4, 3.9, 0);
    frameBatch.addBox(19.4, 0.42, 0.45, 0, 7.6, 0);
    frameBatch.addBox(8.6, 2.55, 0.22, 0, 7.65, 0.24);
    const gantryFrameGeo = this.trackGeo(frameBatch.bake(false)!);

    const signFaceGeo = this.trackGeo(new THREE.PlaneGeometry(8.6, 2.55).translate(0, 7.65, 0.356));
    const signLiveryAttr = new THREE.InstancedBufferAttribute(new Float32Array([0, 1, 2]), 1);
    signFaceGeo.setAttribute('aLivery', signLiveryAttr);

    const gantryCount = 3;
    const gantryFrameInst = new THREE.InstancedMesh(gantryFrameGeo, gantryMat, gantryCount);
    const gantrySignInst = new THREE.InstancedMesh(signFaceGeo, signMat, gantryCount);
    const gantrySpacing = PROP_SPAN / gantryCount;
    for (let i = 0; i < gantryCount; i++) {
      dummy.position.set(0, 0, PROP_MIN_Z + i * gantrySpacing + 25);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      gantryFrameInst.setMatrixAt(i, dummy.matrix);
      gantrySignInst.setMatrixAt(i, dummy.matrix);
    }
    this.registerStaticInst(gantryFrameInst);
    this.registerStaticInst(gantrySignInst);

    // 4. Stratified coastal cliffs -> 1 GPU-scrolled InstancedMesh (0 uploads!)
    this.cliffTex = createCliffTexture(this.isMobilePerf);
    this.cliffMat = this.trackMat(
      new THREE.MeshLambertMaterial({
        map: this.cliffTex,
        color: pal.cliffTint,
        flatShading: true,
      })
    );
    applyGpuPropScroll(this.cliffMat, this.propScrollUniform, PROP_MIN_Z, PROP_SPAN);

    const cliffGeo = this.trackGeo(new THREE.DodecahedronGeometry(1, 0));
    const cliffCount = 16;
    const cliffInst = new THREE.InstancedMesh(cliffGeo, this.cliffMat, cliffCount);
    const cliffSpacing = PROP_SPAN / cliffCount;
    for (let i = 0; i < cliffCount; i++) {
      const h = 11 + ((i * 7) % 13);
      const w = 13 + ((i * 5) % 9);
      const d = 19 + ((i * 11) % 12);
      dummy.position.set(25 + w * 0.48 + (i % 3) * 3.5, h * 0.34, PROP_MIN_Z + i * cliffSpacing);
      dummy.rotation.set((i % 2) * 0.14, i * 0.9, 0.08);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      cliffInst.setMatrixAt(i, dummy.matrix);
    }
    this.registerStaticInst(cliffInst);

    // 5. Coastal greenery shrubs -> 1 GPU-scrolled InstancedMesh (0 uploads!)
    const bushGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.15, 0));
    const bushMat = this.trackMat(
      new THREE.MeshLambertMaterial({ color: '#3b6e3c', flatShading: true })
    );
    applyGpuPropScroll(bushMat, this.propScrollUniform, PROP_MIN_Z, PROP_SPAN);

    const bushCount = 16;
    const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, bushCount);
    for (let i = 0; i < bushCount; i++) {
      const sc = 0.8 + (i % 4) * 0.35;
      dummy.position.set(14.5 + (i % 3) * 1.6, 0.65, PROP_MIN_Z + (i / bushCount) * PROP_SPAN);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(sc * 1.3, sc * 0.72, sc * 1.15);
      dummy.updateMatrix();
      bushInst.setMatrixAt(i, dummy.matrix);
    }
    this.registerStaticInst(bushInst);
  }

  private buildPlayer(spec: CarSpec): boolean {
    if (this.playerRig) {
      this.scene.remove(this.playerRig.group);
    }
    this.currentSpec = spec;
    let rig = this.playerRigCache.get(spec.id);
    let newlyBuilt = false;
    if (!rig) {
      rig = buildPlayerCar(
        spec,
        this.shadowTex,
        this.headlightTex,
        this.currentEnvMap,
        this.isMobilePerf,
        this.isLowEndMobile
      );
      this.playerRigCache.set(spec.id, rig);
      newlyBuilt = true;
    } else {
      for (let i = 0; i < rig.envMaterials.length; i++) {
        rig.envMaterials[i].envMap = this.currentEnvMap;
      }
    }
    this.playerRig = rig;
    const coneOpacity = ATMOSPHERES[this.currentTod].headlightCone;
    rig.headlightCones.opacity = coneOpacity;
    rig.coneMesh.visible = coneOpacity > 0.005;
    rig.group.position.set(this.playerX, 0, 0);
    rig.group.rotation.set(0, 0, 0);
    rig.bodyGroup.rotation.set(0, 0, 0);
    rig.bodyGroup.position.set(0, 0, 0);
    rig.nitroFlames.visible = false;
    rig.underglowMat.opacity = 0;
    rig.underglowMesh.visible = false;
    rig.setFrontVisible(this.phase !== 'playing');
    this.scene.add(rig.group);
    return newlyBuilt;
  }

  private buildTrafficPool(): void {
    for (const [kind, count] of TRAFFIC_POOL_PLAN) {
      const bucket = this.trafficByKind[kind];
      for (let i = 0; i < count; i++) {
        const ent = createTrafficEntity(kind, i);
        this.trafficPool.push(ent);
        bucket.push(ent);
      }
    }
  }

  private buildPickupPool(): void {
    // Gleaming metallic gold coins -> SINGLE vertex-colored InstancedMesh (1 draw, 1 upload!)
    const coinSegs = this.isMobilePerf ? 12 : 16;
    const coinBatch = new GeometryBatch();
    coinBatch.addColored(
      new THREE.CylinderGeometry(0.56, 0.56, 0.14, coinSegs).rotateX(Math.PI / 2),
      '#ffd022'
    );
    coinBatch.addColored(
      new THREE.TorusGeometry(0.46, 0.065, this.isMobilePerf ? 6 : 8, coinSegs),
      '#fff4aa'
    );
    const coreGeo = new THREE.OctahedronGeometry(0.22, 0);
    coreGeo.scale(1, 1, 0.42);
    coinBatch.addColored(coreGeo, '#fff4aa');
    const coinGeo = this.trackGeo(coinBatch.bake(false, true)!);

    const coinMat = this.trackEnvMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        emissive: '#ff9d00',
        emissiveIntensity: 0.44,
        metalness: 0.84,
        roughness: 0.18,
      })
    );

    this.coinInst = new THREE.InstancedMesh(coinGeo, coinMat, COIN_POOL_CAP);
    this.coinInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coinInst.frustumCulled = false;
    this.coinInst.count = 0;
    this.coinInst.visible = false;
    freezeObject(this.coinInst);
    this.scene.add(this.coinInst);

    for (let i = 0; i < COIN_POOL_CAP; i++) {
      this.coinPool.push({ x: 0, y: 0.92, z: 50, phase: 0 });
    }

    // Glowing cyan nitro canisters (3 pooled groups, tank + cap merged with vertex colors -> 2 draws when visible)
    const canBatch = new GeometryBatch();
    canBatch.addColored(
      new THREE.CapsuleGeometry(0.32, 0.72, 5, 10).rotateZ(0.28),
      '#00e5ff'
    );
    const capGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.22, 8);
    capGeo.rotateZ(0.28);
    capGeo.translate(-0.16, 0.58, 0);
    canBatch.addColored(capGeo, '#e2e8f0');
    const canGeo = this.trackGeo(canBatch.bake(false, true)!);

    const canMat = this.trackEnvMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        emissive: '#00a8e8',
        emissiveIntensity: 0.85,
        metalness: 0.55,
        roughness: 0.2,
      })
    );
    const ringGeo = this.trackGeo(
      new THREE.TorusGeometry(0.72, 0.055, 6, this.isMobilePerf ? 14 : 20).rotateX(Math.PI / 2.2)
    );
    const ringMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#7df9ff',
        transparent: true,
        opacity: 0.82,
      })
    );

    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(canGeo, canMat);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      freezeObject(body);
      freezeObject(ring);
      g.add(body);
      g.add(ring);
      g.visible = false;
      this.scene.add(g);
      this.nitroPool.push({ mesh: g, active: false, x: 0, y: 1.15, z: 50, phase: i });
    }
  }

  private buildParticles(): void {
    const glowGeo = this.trackGeo(new THREE.OctahedronGeometry(0.16, 0));
    const glowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.glowMesh = new THREE.InstancedMesh(glowGeo, glowMat, GLOW_PARTICLE_CAP);
    this.glowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glowMesh.frustumCulled = false;
    this.glowMesh.count = 0;
    this.glowMesh.visible = false;
    freezeObject(this.glowMesh);

    const smokeGeo = this.trackGeo(
      this.isMobilePerf ? new THREE.IcosahedronGeometry(0.28, 0) : new THREE.DodecahedronGeometry(0.28, 0)
    );
    const smokeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_PARTICLE_CAP);
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
    freezeObject(this.smokeMesh);

    const glowCols = new THREE.InstancedBufferAttribute(new Float32Array(GLOW_PARTICLE_CAP * 3), 3);
    glowCols.setUsage(THREE.DynamicDrawUsage);
    glowCols.array.fill(1);
    this.glowMesh.instanceColor = glowCols;

    const smokeCols = new THREE.InstancedBufferAttribute(new Float32Array(SMOKE_PARTICLE_CAP * 3), 3);
    smokeCols.setUsage(THREE.DynamicDrawUsage);
    smokeCols.array.fill(1);
    this.smokeMesh.instanceColor = smokeCols;

    const idMat = new THREE.Matrix4();
    for (let i = 0; i < GLOW_PARTICLE_CAP; i++) {
      this.glowParticles.push(this.emptyParticle());
      this.glowMesh.setMatrixAt(i, idMat);
    }
    for (let i = 0; i < SMOKE_PARTICLE_CAP; i++) {
      this.smokeParticles.push(this.emptyParticle());
      this.smokeMesh.setMatrixAt(i, idMat);
    }
    this.scene.add(this.glowMesh);
    this.scene.add(this.smokeMesh);
  }

  private buildScreenFx(): void {
    // 1. Pure WebGL NDC-space radial speed lines (42 tapered needle triangles = 1 draw call, zero 2D canvas!)
    const posArr = new Float32Array(SPEED_LINE_COUNT * 3 * 2);
    const colArr = new Uint8Array(SPEED_LINE_COUNT * 3 * 4);
    for (let i = 0; i < SPEED_LINE_COUNT; i++) {
      const angle = (i / SPEED_LINE_COUNT) * TWO_PI + Math.random() * 0.14;
      this.speedLines.push({
        cos: Math.cos(angle),
        sin: Math.sin(angle),
        dist: Math.random(),
        speed: 1.5 + Math.random() * 1.9,
        len: 0.12 + Math.random() * 0.22,
        width: 1.15 + Math.random() * 1.4,
        cyan: i % 3 === 0,
      });
    }

    this.speedLinesGeo = this.trackGeo(new THREE.BufferGeometry());
    this.speedLinesPosAttr = new THREE.BufferAttribute(posArr, 2);
    this.speedLinesPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.speedLinesColAttr = new THREE.BufferAttribute(colArr, 4, true);
    this.speedLinesColAttr.setUsage(THREE.DynamicDrawUsage);
    this.speedLinesGeo.setAttribute('position', this.speedLinesPosAttr);
    this.speedLinesGeo.setAttribute('aColor', this.speedLinesColAttr);
    this.speedLinesGeo.setDrawRange(0, 0);

    const speedLinesMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: SPEED_LINE_VERT,
        fragmentShader: SPEED_LINE_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      })
    );
    this.speedLinesMesh = new THREE.Mesh(this.speedLinesGeo, speedLinesMat);
    this.speedLinesMesh.frustumCulled = false;
    this.speedLinesMesh.renderOrder = 1000;
    this.speedLinesMesh.visible = false;
    freezeObject(this.speedLinesMesh);
    this.scene.add(this.speedLinesMesh);

    // 2. Single fullscreen clip-space triangle for cyan nitro edge vignette (zero 2D radial gradient!)
    const vigGeo = this.trackGeo(new THREE.BufferGeometry());
    vigGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
    this.vignetteMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: VIGNETTE_VERT,
        fragmentShader: VIGNETTE_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        fog: false,
        toneMapped: false,
        uniforms: {
          uAspect: { value: this.aspect },
          uInvDiag: { value: 1 / Math.hypot(this.aspect, 1.12) },
          uOpacity: { value: 0 },
        },
      })
    );
    this.vignetteMesh = new THREE.Mesh(vigGeo, this.vignetteMat);
    this.vignetteMesh.frustumCulled = false;
    this.vignetteMesh.renderOrder = 999;
    this.vignetteMesh.visible = false;
    freezeObject(this.vignetteMesh);
    this.scene.add(this.vignetteMesh);
  }

  private emptyParticle(): Particle {
    return {
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 0,
      age: 0,
      life: 1,
      sizeStart: 1,
      sizeEnd: 0,
      r: 1,
      g: 1,
      b: 1,
      rot: 0,
      rotSpeed: 0,
    };
  }

  private warmupGpu(): void {
    try {
      if (typeof this.renderer.initTexture === 'function') {
        this.renderer.initTexture(this.roadMap);
        this.renderer.initTexture(this.roadRoughMap);
        this.renderer.initTexture(this.barrierMap);
        this.renderer.initTexture(this.signAtlas);
        this.renderer.initTexture(this.cliffTex);
        this.renderer.initTexture(this.shadowTex);
        this.renderer.initTexture(this.headlightTex);
        if (this.currentEnvMap) this.renderer.initTexture(this.currentEnvMap);
        for (let i = 0; i < this.trafficRenderer.textures.length; i++) {
          this.renderer.initTexture(this.trafficRenderer.textures[i]);
        }
      }

      // Briefly reveal 1 instance of every pooled mesh so BOTH main-pass AND instanced shadow-depth shaders link upfront
      this.trafficRenderer.setWarmupVisible(true);
      this.coinInst.count = 1;
      this.coinInst.visible = true;
      this.glowMesh.count = 1;
      this.glowMesh.visible = true;
      this.smokeMesh.count = 1;
      this.smokeMesh.visible = true;
      this.nitroPool[0].mesh.position.set(0, -20, -18);
      this.nitroPool[0].mesh.visible = true;
      this.speedLinesGeo.setDrawRange(0, 3);
      this.speedLinesMesh.visible = true;
      this.vignetteMesh.visible = true;
      this.playerRig.nitroFlames.visible = true;
      this.playerRig.underglowMesh.visible = true;
      this.playerRig.setFrontVisible(true);

      this.renderer.compile(this.scene, this.camera);
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);

      // Restore clean hidden state & render clean opening frame
      this.trafficRenderer.setWarmupVisible(false);
      this.coinInst.count = 0;
      this.coinInst.visible = false;
      this.glowMesh.count = 0;
      this.glowMesh.visible = false;
      this.smokeMesh.count = 0;
      this.smokeMesh.visible = false;
      this.nitroPool[0].mesh.visible = false;
      this.speedLinesGeo.setDrawRange(0, 0);
      this.speedLinesMesh.visible = false;
      this.vignetteMesh.visible = false;
      this.playerRig.nitroFlames.visible = false;
      this.playerRig.underglowMesh.visible = false;
      this.playerRig.setFrontVisible(this.phase !== 'playing');

      this.renderer.render(this.scene, this.camera);
    } catch {
      // Ignore in mocked/headless environments
    }
  }

  private spawnGlow(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    gravity: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    r: number,
    g: number,
    b: number
  ): void {
    const idx = this.glowCount;
    if (idx >= GLOW_PARTICLE_CAP) return;
    const p = this.glowParticles[idx];
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.age = 0;
    p.life = life;
    p.sizeStart = sizeStart;
    p.sizeEnd = sizeEnd;
    p.r = r;
    p.g = g;
    p.b = b;
    p.rot = Math.random() * TWO_PI;
    p.rotSpeed = (Math.random() - 0.5) * 12;
    this.glowCount = idx + 1;
  }

  private spawnSmoke(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    gravity: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    r: number,
    g: number,
    b: number
  ): void {
    const idx = this.smokeCount;
    if (idx >= SMOKE_PARTICLE_CAP) return;
    const p = this.smokeParticles[idx];
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.age = 0;
    p.life = life;
    p.sizeStart = sizeStart;
    p.sizeEnd = sizeEnd;
    p.r = r;
    p.g = g;
    p.b = b;
    p.rot = Math.random() * TWO_PI;
    p.rotSpeed = (Math.random() - 0.5) * 10;
    this.smokeCount = idx + 1;
  }

  public applyAtmosphere(tod: TimeOfDay): void {
    this.currentTod = tod;
    const pal = ATMOSPHERES[tod];
    this.fog.color.set(pal.fogColor);
    this.fog.density = pal.fogDensity;
    (this.scene.background as THREE.Color).set(pal.fogColor);
    this.renderer.toneMappingExposure = pal.exposure;

    const sunVec = this.tmpVec.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]).normalize();
    this.sunLight.color.set(pal.sunColor);
    this.sunLight.intensity = pal.sunIntensity;
    this.sunLight.target.position.set(0, 0, -14);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(sunVec, 58);

    const bounds = SHADOW_BOUNDS[tod];
    const sCam = this.sunLight.shadow.camera;
    sCam.left = bounds[0];
    sCam.right = bounds[1];
    sCam.top = bounds[2];
    sCam.bottom = bounds[3];
    sCam.updateProjectionMatrix();
    this.sunLight.updateMatrix();
    this.sunLight.target.updateMatrix();
    this.sunLight.updateMatrixWorld(true);
    this.sunLight.target.updateMatrixWorld(true);

    this.hemiLight.color.set(pal.hemiSky);
    this.hemiLight.groundColor.set(pal.hemiGround);
    this.hemiLight.intensity = pal.hemiIntensity * 1.18;

    this.skyMat.uniforms.uTop.value.set(pal.skyTop);
    this.skyMat.uniforms.uMid.value.set(pal.skyMid);
    this.skyMat.uniforms.uHorizon.value.set(pal.skyHorizon);
    this.skyMat.uniforms.uSunDir.value.copy(sunVec);
    this.skyMat.uniforms.uSunColor.value.set(pal.sunColor);
    this.skyMat.uniforms.uStarIntensity.value = pal.starIntensity;

    this.oceanMat.uniforms.uDeep.value.set(pal.oceanDeep);
    this.oceanMat.uniforms.uShallow.value.set(pal.oceanShallow);
    this.oceanMat.uniforms.uSpec.value.set(pal.oceanSpec);
    this.oceanMat.uniforms.uFogColor.value.set(pal.fogColor);
    this.oceanMat.uniforms.uFogDensitySq10k.value = pal.fogDensity * pal.fogDensity * 10000.0;
    this.oceanMat.uniforms.uSunDir.value.copy(sunVec);

    this.roadMat.roughness = pal.roadRoughness;
    this.roadMat.color.set(pal.roadTint);
    const g = pal.lampGlow;
    this.lampBulbMat.color.setRGB(0.95 + g * 1.05, 0.86 + g * 0.62, 0.62 + g * 0.16);
    this.cliffMat.color.set(pal.cliffTint);
    this.mountainMat.color.set(pal.mountainColor);
    this.mountainFarMat.color.set(pal.mountainFarColor);

    const envMap = this.getOrCreateEnvMap(tod);
    if (envMap !== this.currentEnvMap) {
      this.currentEnvMap = envMap;
      for (let i = 0; i < this.envMaterials.length; i++) {
        this.envMaterials[i].envMap = envMap;
      }
      this.trafficRenderer.setEnvMap(envMap);
      this.playerRigCache.forEach((rig) => {
        for (let i = 0; i < rig.envMaterials.length; i++) {
          rig.envMaterials[i].envMap = envMap;
        }
      });
    }

    if (this.playerRig) {
      this.playerRig.headlightCones.opacity = pal.headlightCone;
      this.playerRig.coneMesh.visible = pal.headlightCone > 0.005;
    }

    if (this.phase === 'paused') {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public setCar(carId: string, rev = false): void {
    const spec = getCarSpec(carId);
    if (spec.id !== this.currentSpec.id) {
      const newlyBuilt = this.buildPlayer(spec);
      if (newlyBuilt) {
        try {
          this.renderer.compile(this.playerRig.group, this.camera, this.scene);
        } catch {
          // Ignore in mocked environments
        }
      }
    }
    if (rev) {
      this.sound.playRev(spec.perf.enginePitch);
    }
  }

  public setBestScore(score: number): void {
    this.bestScoreRef = Math.max(0, score);
  }

  public setMuted(muted: boolean): void {
    this.sound.setMuted(muted);
  }

  public setInput(partial: Partial<InputState>): void {
    if (partial.left !== undefined) {
      this.input.left = partial.left;
      if (partial.left) {
        this.touchTargetActive = false;
        this.touchDragging = false;
      }
    }
    if (partial.right !== undefined) {
      this.input.right = partial.right;
      if (partial.right) {
        this.touchTargetActive = false;
        this.touchDragging = false;
      }
    }
    if (partial.up !== undefined) this.input.up = partial.up;
    if (partial.down !== undefined) this.input.down = partial.down;
    if (partial.nitro !== undefined) this.input.nitro = partial.nitro;
  }

  public clearInputs(): void {
    this.input.left = false;
    this.input.right = false;
    this.input.up = false;
    this.input.down = false;
    this.input.nitro = false;
    this.touchDragging = false;
    this.touchMovedPastSlop = false;
    this.touchTargetActive = false;
    this.touchVelPx = 0;
    this.touchVelAccumDx = 0;
  }

  private getLaneIndex(x: number): number {
    const raw = Math.floor((x + LANE_WIDTH * 2) / LANE_WIDTH);
    return raw < 0 ? 0 : raw >= LANE_COUNT ? LANE_COUNT - 1 : raw;
  }

  private pickSwipeTargetLaneX(refX: number, dir: -1 | 1): number {
    const minStep = LANE_WIDTH * 0.35;
    if (dir > 0) {
      for (let i = 0; i < LANE_COUNT; i++) {
        if (LANE_CENTERS[i] >= refX + minStep) return LANE_CENTERS[i];
      }
      return refX > LANE_CENTERS[LANE_COUNT - 1] ? refX : LANE_CENTERS[LANE_COUNT - 1];
    }
    for (let i = LANE_COUNT - 1; i >= 0; i--) {
      if (LANE_CENTERS[i] <= refX - minStep) return LANE_CENTERS[i];
    }
    return refX < LANE_CENTERS[0] ? refX : LANE_CENTERS[0];
  }

  public beginTouchSteer(clientX: number, clientY: number, timeMs: number): void {
    this.sound.unlock();
    if (this.phase !== 'playing') return;
    this.touchDragging = true;
    this.touchMovedPastSlop = false;
    this.touchStartClientX = clientX;
    this.touchStartClientY = clientY;
    this.touchLastClientX = clientX;
    this.touchStartTimeMs = timeMs;
    this.touchLastMoveTimeMs = timeMs;
    this.touchStartPlayerX = this.playerX;
    this.touchAnchorLaneX = this.touchTargetActive ? this.touchTargetX : this.playerX;
    this.touchVelPx = 0;
    this.touchVelAccumDx = 0;
    this.touchPeakAbsDy = 0;
  }

  public moveTouchSteer(clientX: number, clientY: number, timeMs: number): void {
    if (!this.touchDragging || this.phase !== 'playing') return;
    const totalDx = clientX - this.touchStartClientX;
    const totalDy = clientY - this.touchStartClientY;
    const absTotalDx = totalDx < 0 ? -totalDx : totalDx;
    const absTotalDy = totalDy < 0 ? -totalDy : totalDy;
    if (absTotalDy > this.touchPeakAbsDy) this.touchPeakAbsDy = absTotalDy;

    let dx = clientX - this.touchLastClientX;
    this.touchLastClientX = clientX;

    if (!this.touchMovedPastSlop) {
      if (absTotalDx < 2.5) return;
      if (absTotalDy > 14 && absTotalDy > absTotalDx * 2.4) return;
      this.touchMovedPastSlop = true;
      dx = totalDx > 0 ? totalDx - 2.5 : totalDx + 2.5;
      const initDir: -1 | 1 = dx >= 0 ? 1 : -1;
      if (!this.touchTargetActive || (this.touchTargetX - this.playerX) * initDir <= 0) {
        this.touchTargetX = this.playerX;
      }
      this.touchTargetActive = true;
      this.touchLastMoveTimeMs = timeMs;
      this.touchVelAccumDx = 0;
      if (this.elapsed - this.lastSwipeCueTime > 0.14) {
        this.swipeFeedbackDir = initDir;
        this.swipeFeedbackSeq++;
        this.lastSwipeCueTime = this.elapsed;
        this.hudDirty = true;
      }
    }

    if (dx === 0) return;

    this.touchVelAccumDx += dx;
    const dtMs = timeMs - this.touchLastMoveTimeMs;
    if (dtMs >= 6 && dtMs < 180) {
      const instVel = (this.touchVelAccumDx * 1000) / dtMs;
      this.touchVelPx = this.touchVelPx === 0 ? instVel : this.touchVelPx * 0.4 + instVel * 0.6;
      this.touchVelAccumDx = 0;
      this.touchLastMoveTimeMs = timeMs;
    } else if (dtMs >= 180) {
      this.touchVelPx = 0;
      this.touchVelAccumDx = 0;
      this.touchLastMoveTimeMs = timeMs;
    }

    const nextX = this.touchTargetX + dx * this.cachedTouchMetersPerPx;
    this.touchTargetX =
      nextX < -PLAYER_MAX_X ? -PLAYER_MAX_X : nextX > PLAYER_MAX_X ? PLAYER_MAX_X : nextX;
    this.touchTargetActive = true;
    this.input.left = false;
    this.input.right = false;
  }

  public endTouchSteer(timeMs: number, cancelled = false): void {
    if (!this.touchDragging) return;
    const wasMoved = this.touchMovedPastSlop;
    this.touchDragging = false;
    this.touchMovedPastSlop = false;

    if (cancelled || !wasMoved || this.phase !== 'playing') {
      if (cancelled) this.touchTargetActive = false;
      return;
    }

    const totalDx = this.touchLastClientX - this.touchStartClientX;
    const absDx = totalDx < 0 ? -totalDx : totalDx;
    const durationMs = Math.max(16, timeMs - this.touchStartTimeMs);
    const staleMs = timeMs - this.touchLastMoveTimeMs;
    const avgVel = (totalDx * 1000) / durationMs;
    const recentVel = staleMs > 95 ? 0 : this.touchVelPx !== 0 ? this.touchVelPx : avgVel;
    const absRecentVel = recentVel < 0 ? -recentVel : recentVel;
    const dir: -1 | 1 = totalDx >= 0 ? 1 : -1;

    const isFlick =
      durationMs <= 270 &&
      absDx >= 18 &&
      absRecentVel >= 230 &&
      recentVel * dir > 0 &&
      absDx >= this.touchPeakAbsDy * 0.7;

    if (isFlick) {
      const pendingDelta = this.touchAnchorLaneX - this.touchStartPlayerX;
      const baseX = pendingDelta * dir > 0.35 ? this.touchAnchorLaneX : this.touchStartPlayerX;
      let laneX = this.pickSwipeTargetLaneX(baseX, dir);
      if (dir > 0 && this.touchTargetX > laneX + LANE_WIDTH * 0.15) {
        const aheadIdx = Math.min(
          LANE_COUNT - 1,
          Math.ceil((this.touchTargetX - LANE_CENTERS[0] - LANE_WIDTH * 0.15) / LANE_WIDTH)
        );
        laneX = LANE_CENTERS[aheadIdx];
      } else if (dir < 0 && this.touchTargetX < laneX - LANE_WIDTH * 0.15) {
        const aheadIdx = Math.max(
          0,
          Math.floor((this.touchTargetX - LANE_CENTERS[0] + LANE_WIDTH * 0.15) / LANE_WIDTH)
        );
        laneX = LANE_CENTERS[aheadIdx];
      }
      if (dir > 0 && laneX < this.touchTargetX) laneX = this.touchTargetX;
      if (dir < 0 && laneX > this.touchTargetX) laneX = this.touchTargetX;
      this.touchTargetX = Math.max(-PLAYER_MAX_X, Math.min(PLAYER_MAX_X, laneX));
      this.touchTargetActive = true;

      this.laneKick = dir;
      if (this.elapsed - this.lastSwipeCueTime > 0.1) {
        this.swipeFeedbackDir = dir;
        this.swipeFeedbackSeq++;
        this.lastSwipeCueTime = this.elapsed;
        this.hudDirty = true;
      }
    }
  }

  public rotateGarageCamera(deltaX: number): void {
    this.garageOrbitOffset -= deltaX * 0.0085;
  }

  public subscribeHud(listener: HudListener): () => void {
    this.hudListeners.push(listener);
    listener(this.hudState);
    return () => {
      const idx = this.hudListeners.indexOf(listener);
      if (idx !== -1) this.hudListeners.splice(idx, 1);
    };
  }

  public getHudSnapshot(): Readonly<HudSnapshot> {
    this.syncHudState();
    return this.hudState;
  }

  public getDebugStats() {
    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      activeTraffic: this.activeTraffic.length,
      activeCoins: this.activeCoinCount,
      glowParticles: this.glowCount,
      smokeParticles: this.smokeCount,
      pixelRatio: this.currentPixelRatio,
    };
  }

  private startLoop(): void {
    if (this.disposed || this.rafId !== 0) return;
    this.lastFrameMs = 0;
    this.smoothDt = 1 / 60;
    this.rafId = requestAnimationFrame(this.loop);
  }

  private stopLoop(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private applyPendingDprRecovery(): void {
    if (!this.pendingDprRecover) return;
    this.pendingDprRecover = false;
    if (this.currentPixelRatio < this.effectiveMaxDpr - 0.01) {
      this.currentPixelRatio = Math.min(
        this.effectiveMaxDpr,
        Math.round((this.currentPixelRatio + 0.1) * 20) / 20
      );
      this.setPixelRatioSafe(this.currentPixelRatio);
    }
  }

  public setPhase(next: GamePhase): void {
    if (this.phase === next) return;
    this.phase = next;
    if (next === 'menu' || next === 'garage') {
      this.resetEntities();
      this.playerX = next === 'garage' ? 0 : LANE_CENTERS[2] * 0.5;
      this.playerVx = 0;
      this.playerYaw = 0;
      this.playerRoll = 0;
      this.playerPitch = 0;
      this.laneKick = 0;
      this.camRoll = 0;
      this.clearInputs();
      this.crashYaw = 0;
      this.crashTilt = 0;
      this.speed = 32;
      this.nitroActive = false;
      this.playerBrakeVal = 2.1;
      this.playerRig.setBrakeIntensity(2.1);
      this.playerRig.setFrontVisible(true);
      this.playerRig.nitroFlames.visible = false;
      this.playerRig.underglowMat.opacity = 0;
      this.playerRig.underglowMesh.visible = false;
      this.clearParticles();
      this.clearScreenFx();
      if (next === 'menu') {
        this.applyPendingDprRecovery();
      } else {
        this.garageOrbitOffset = 0;
      }
      this.sound.resume();
      this.startLoop();
    } else if (next === 'paused') {
      this.clearInputs();
      this.sound.updateContinuous(false, false, 0, 0, 1, 1, false, false, false, 0, true);
      this.sound.suspend();
      this.stopLoop();
    } else if (next === 'playing') {
      this.playerRig.setFrontVisible(false);
      this.sound.resume();
      this.startLoop();
    }
    this.callbacks.onPhaseChange(next);
    this.flushHud();
  }

  public startRun(instantSnap = false): void {
    this.applyPendingDprRecovery();
    this.sound.unlock();
    this.sound.resume();
    this.sound.resetRunState(2);
    this.resetEntities();
    this.clearParticles();
    this.clearScreenFx();
    this.clearInputs();

    this.playerX = LANE_CENTERS[1];
    this.playerVx = 0;
    this.playerYaw = 0;
    this.playerRoll = 0;
    this.playerPitch = 0;
    this.laneKick = 0;
    this.lastLaneIdx = 1;
    this.camRoll = 0;
    this.touchTargetX = LANE_CENTERS[1];
    this.touchTargetActive = false;
    this.swipeFeedbackDir = 0;
    this.swipeFeedbackSeq = 0;
    this.lastSwipeCueTime = -1;
    this.crashYaw = 0;
    this.crashTilt = 0;
    this.crashTimer = 0;
    this.hitstopTimer = 0;
    this.scrapeCooldown = 0;
    this.nitroParticleAccum = 0;
    this.tireSmokeAccum = 0;
    this.crashSmokeAccum = 0;

    this.speed = BASE_CRUISE_SPEED * 0.86;
    this.gear = 2;
    this.rpmNorm = 0.72;
    this.nitro = this.currentSpec.perf.nitroCapacity * 0.72;
    this.nitroActive = false;
    this.nitroBurstMinTimer = 0;
    this.prevNitroInput = false;

    this.nextMilestoneKm = 1;
    this.score = 0;
    this.distance = 0;
    this.coinsRun = 0;
    this.topSpeedKmh = Math.round(this.speed * KMH_PER_MS);
    this.combo = 1;
    this.comboTimer = 0;
    this.nearMisses = 0;
    this.bestCombo = 1;
    this.beatBestAnnounced = this.bestScoreRef <= 0;
    this.latestCallout = null;
    this.crashFlashId = 0;
    this.scrapeFlashId = 0;
    this.hudEmitAccum = 0;
    this.hudDirty = false;
    this.summarySent = false;
    this.shakeMag = 0.08;
    this.playerBrakeVal = 2.1;
    this.playerRig.setBrakeIntensity(2.1);
    this.playerRig.setFrontVisible(false);
    this.playerRig.underglowMat.opacity = 0;
    this.playerRig.underglowMesh.visible = false;
    this.renderer.shadowMap.autoUpdate = true;

    this.perfWindowSum = 0;
    this.perfWindowCount = 0;
    this.perfSlowFrames = 0;
    this.perfCooldown = 3.5;

    this.spawnTimer = 1.05;
    this.coinWaveTimer = 2.8;
    this.nitroPickupTimer = 14;

    // Seed immediate welcoming arc of coins + 2 fair distant traffic vehicles
    this.spawnCoinLine(1, -68, 6, 7.5);
    this.spawnTrafficForced('sedan', 2, -130, 29);
    this.spawnTrafficForced('truck', 3, -185, 23);

    this.phase = 'playing';
    this.callbacks.onPhaseChange('playing');

    if (instantSnap) {
      this.camPos.set(
        this.playerX * 0.82,
        this.isPortrait ? 3.85 : 3.05,
        this.isPortrait ? 8.4 : 6.85
      );
      this.camLook.set(this.playerX * 0.55, 1.15, -24);
    }
    this.sound.playRev(this.currentSpec.perf.enginePitch);
    this.flushHud();
    this.startLoop();
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.setPhase('paused');
    } else if (this.phase === 'paused') {
      this.sound.unlock();
      this.clearInputs();
      this.setPhase('playing');
    }
  }

  private deactivateTrafficAt(activeIdx: number): void {
    const t = this.activeTraffic[activeIdx];
    t.active = false;
    const lastIdx = this.activeTraffic.length - 1;
    if (activeIdx !== lastIdx) {
      this.activeTraffic[activeIdx] = this.activeTraffic[lastIdx];
    }
    this.activeTraffic.pop();
  }

  private resetEntities(): void {
    for (let i = 0; i < this.activeTraffic.length; i++) {
      this.activeTraffic[i].active = false;
    }
    this.activeTraffic.length = 0;
    this.trafficRenderer.clear();
    this.activeCoinCount = 0;
    this.coinInst.count = 0;
    this.coinInst.visible = false;
    for (let i = 0; i < this.nitroPool.length; i++) {
      const n = this.nitroPool[i];
      n.active = false;
      n.mesh.visible = false;
    }
  }

  private clearParticles(): void {
    this.glowCount = 0;
    this.smokeCount = 0;
    this.glowMesh.count = 0;
    this.glowMesh.visible = false;
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
  }

  private clearScreenFx(): void {
    this.vignetteOpacity = 0;
    this.vignetteMat.uniforms.uOpacity.value = 0;
    this.vignetteMesh.visible = false;
    this.speedLinesGeo.setDrawRange(0, 0);
    this.speedLinesMesh.visible = false;
  }

  private pushCallout(label: string, tone: CalloutEvent['tone'], sublabel?: string): void {
    this.latestCallout = { id: ++this.calloutSeq, label, sublabel, tone };
    this.hudDirty = true;
  }

  private handleResize = (): void => {
    // Debounce burst resize events during Android Chrome address-bar hide/show or rotation
    if (this.resizeTimer !== null) {
      clearTimeout(this.resizeTimer);
    }
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      if (!this.disposed) this.applyResize(false);
    }, 100);
  };

  private handleVisibility = (): void => {
    if (document.hidden) {
      if (this.phase === 'playing') {
        this.setPhase('paused');
      } else {
        this.stopLoop();
        this.sound.suspend();
      }
    } else if (this.phase !== 'paused') {
      this.sound.resume();
      this.startLoop();
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.stopLoop();
    if (this.phase === 'playing') {
      this.setPhase('paused');
    }
  };

  private handleContextRestored = (): void => {
    if (this.disposed) return;
    // Rebuild GPU-backed PMREM targets and re-upload all CanvasTextures after Android context loss
    this.envTargetCache.forEach((rt) => rt.dispose());
    this.envTargetCache.clear();
    this.currentEnvMap = null;
    this.roadMap.needsUpdate = true;
    this.roadRoughMap.needsUpdate = true;
    this.barrierMap.needsUpdate = true;
    this.signAtlas.needsUpdate = true;
    this.cliffTex.needsUpdate = true;
    this.shadowTex.needsUpdate = true;
    this.headlightTex.needsUpdate = true;
    this.trafficRenderer.markTexturesDirty();
    this.applyAtmosphere(this.currentTod);
    this.warmupGpu();
    if (this.phase !== 'paused' && !document.hidden) {
      this.startLoop();
    }
  };

  public resize(): void {
    this.applyResize(true);
  }

  private applyResize(force: boolean): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    if (!force && Math.abs(w - this.viewWidth) < 2 && Math.abs(h - this.viewHeight) < 2) {
      return;
    }
    this.viewWidth = w;
    this.viewHeight = h;
    this.aspect = w / h;
    this.isPortrait = this.aspect < 0.85;
    const fxMaxR = Math.hypot(w * 0.5, h * 0.44) * 1.08;
    this.fxScaleX = (fxMaxR * 2) / w;
    this.fxScaleY = (fxMaxR * 2) / h;

    const refW = w < 600 ? w : 600;
    const lanePx = Math.max(60, Math.min(96, refW * 0.175));
    this.cachedTouchMetersPerPx = LANE_WIDTH / lanePx;

    // Enforce mobile total pixel budget so large Android tablets/phones stay at 60 FPS
    if (this.isMobilePerf) {
      const maxPixels = this.isLowEndMobile ? 650_000 : 950_000;
      const budgetDpr = Math.sqrt(maxPixels / (w * h));
      this.effectiveMaxDpr = Math.max(
        this.minPixelRatio,
        Math.min(this.basePixelRatio, Math.floor(budgetDpr * 20) / 20)
      );
      if (this.currentPixelRatio > this.effectiveMaxDpr) {
        this.currentPixelRatio = this.effectiveMaxDpr;
      }
    } else {
      this.effectiveMaxDpr = this.basePixelRatio;
    }

    this.setPixelRatioSafe(this.currentPixelRatio);
    this.renderer.setSize(w, h);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();

    if (this.vignetteMat) {
      this.vignetteMat.uniforms.uAspect.value = this.aspect;
      this.vignetteMat.uniforms.uInvDiag.value = 1 / Math.hypot(this.aspect, 1.12);
    }

    if (this.phase === 'paused') {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private monitorFramePacing(rawDt: number): void {
    if (this.phase !== 'playing' || this.hitstopTimer > 0) return;
    if (this.perfCooldown > 0) {
      this.perfCooldown -= rawDt;
      return;
    }
    if (rawDt > 0.09) return;
    this.perfWindowSum += rawDt;
    this.perfWindowCount++;
    if (rawDt > 0.022) this.perfSlowFrames++;
    if (this.perfWindowCount < 60) return;

    const avgMs = (this.perfWindowSum / this.perfWindowCount) * 1000;
    const slow = this.perfSlowFrames;
    this.perfWindowSum = 0;
    this.perfWindowCount = 0;
    this.perfSlowFrames = 0;

    if (avgMs > 23.0 && this.currentPixelRatio > this.minPixelRatio + 0.01) {
      this.currentPixelRatio = Math.max(
        this.minPixelRatio,
        Math.round((this.currentPixelRatio - 0.15) * 20) / 20
      );
      this.setPixelRatioSafe(this.currentPixelRatio);
      this.pendingDprRecover = false;
      this.perfCooldown = 6.0;
    } else if (this.currentPixelRatio < this.effectiveMaxDpr - 0.01) {
      if (avgMs < 12.0 && slow === 0) {
        // 90/120Hz device with ample headroom can safely recover mid-run
        this.currentPixelRatio = Math.min(
          this.effectiveMaxDpr,
          Math.round((this.currentPixelRatio + 0.15) * 20) / 20
        );
        this.setPixelRatioSafe(this.currentPixelRatio);
        this.perfCooldown = 6.0;
      } else if (avgMs < 17.4 && slow <= 2) {
        // On 60Hz devices, queue recovery between runs to avoid a mid-race backbuffer resize hitch
        this.pendingDprRecover = true;
        this.perfCooldown = 6.0;
      }
    }
  }

  private loop = (nowMs: number): void => {
    this.rafId = 0;
    if (this.disposed || this.phase === 'paused') return;

    let rawDt: number;
    if (this.lastFrameMs === 0) {
      rawDt = 1 / 60;
    } else {
      rawDt = (nowMs - this.lastFrameMs) * 0.001;
    }
    this.lastFrameMs = nowMs;

    // Guard against wake-from-sleep / duplicate timestamps so car never teleports
    if (rawDt <= 0 || rawDt > 0.25) {
      rawDt = 1 / 60;
      this.smoothDt = 1 / 60;
    }
    this.monitorFramePacing(rawDt);

    const clampedDt = rawDt > 0.05 ? 0.05 : rawDt;
    if (Math.abs(clampedDt - this.smoothDt) < 0.006) {
      this.smoothDt = this.smoothDt * 0.72 + clampedDt * 0.28;
    } else {
      this.smoothDt = clampedDt;
    }
    const dt = this.smoothDt;

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= clampedDt;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.render(this.scene, this.camera);
      if (this.hitstopTimer <= 0) {
        this.renderer.shadowMap.autoUpdate = true;
      }
    } else {
      // Sub-step physics/collision on spikes > 22ms to prevent tunneling while syncing GPU visuals ONCE
      if (dt > 0.022 && this.phase === 'playing') {
        const half = dt * 0.5;
        this.elapsed += half;
        this.stepPhysics(half);
        if (this.phase === 'playing') {
          this.elapsed += half;
          this.stepPhysics(half);
        }
      } else {
        this.elapsed += dt;
        this.stepPhysics(dt);
      }

      this.syncVisuals(dt);
      this.renderer.render(this.scene, this.camera);

      if (this.phase === 'playing') {
        this.hudEmitAccum += dt;
        if (this.hudDirty || this.hudEmitAccum >= this.hudIntervalS) {
          this.hudEmitAccum = 0;
          this.hudDirty = false;
          this.flushHud();
        }
      }
    }

    if (!this.disposed && (this.phase as GamePhase) !== 'paused') {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  /** Public deterministic step entry point for tests & benchmarks. */
  public step(dt: number): void {
    const safeDt = dt > 0.05 ? 0.05 : dt < 0.0001 ? 0.0001 : dt;
    this.elapsed += safeDt;
    this.stepPhysics(safeDt);
    this.syncVisuals(safeDt);
  }

  private stepPhysics(dt: number): void {
    const perf = this.currentSpec.perf;
    const diff = this.distance < DISTANCE_FOR_MAX_DIFF ? this.distance * INV_DIST_MAX : 1;

    if (this.phase === 'menu' || this.phase === 'garage') {
      this.speed = this.phase === 'garage' ? 24 : 33;
      const targetX = this.phase === 'garage' ? 0 : Math.sin(this.elapsed * 0.35) * 1.1;
      const dx = targetX - this.playerX;
      this.playerX += dx * dampAlpha(2.5, dt);
      const bodyA = dampAlpha(6, dt);
      this.playerRoll += (-dx * 0.025 - this.playerRoll) * bodyA;
      this.playerYaw += (-dx * 0.045 - this.playerYaw) * bodyA;
      this.playerPitch *= Math.exp(-6.3 * dt);
      this.advanceScroll(dt);
      this.wheelSpinRad = wrapMod(this.wheelSpinRad + this.speed * INV_WHEEL_R * dt, TWO_PI);
      this.sound.updateContinuous(
        false,
        true,
        0.35,
        0.3,
        3,
        perf.enginePitch,
        false,
        false,
        false,
        0
      );
      return;
    }

    if (this.phase === 'playing') {
      if (this.scrapeCooldown > 0) this.scrapeCooldown -= dt;

      if (this.combo > 1) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) {
          this.combo = 1;
          this.comboTimer = 0;
          this.hudDirty = true;
        }
      }

      const nitroPressedNow = this.input.nitro;
      const justPressedNitro = nitroPressedNow && !this.prevNitroInput;
      this.prevNitroInput = nitroPressedNow;

      if (justPressedNitro && this.nitro >= NITRO_MIN_START) {
        this.nitroBurstMinTimer = 0.4;
        if (!this.nitroActive) {
          this.sound.playNitroIgnite();
          if (this.shakeMag < 0.24) this.shakeMag = 0.24;
        }
      }
      if (this.nitroBurstMinTimer > 0) this.nitroBurstMinTimer -= dt;

      const wantsNitro =
        (nitroPressedNow && (this.nitroActive || this.nitro >= NITRO_MIN_START)) ||
        this.nitroBurstMinTimer > 0;

      const wasNitro = this.nitroActive;
      if (wantsNitro && this.nitro > 0.5 && !this.input.down) {
        if (!this.nitroActive) {
          this.sound.playNitroIgnite();
          if (this.shakeMag < 0.22) this.shakeMag = 0.22;
        }
        this.nitroActive = true;
        this.nitro -= NITRO_DRAIN_PER_SEC * dt;
        if (this.nitro <= 0.1) {
          this.nitro = 0;
          this.nitroActive = false;
          this.nitroBurstMinTimer = 0;
        }
      } else {
        this.nitroActive = false;
        const nextN = this.nitro + NITRO_PASSIVE_REGEN * dt;
        this.nitro = nextN < perf.nitroCapacity ? nextN : perf.nitroCapacity;
      }
      if (wasNitro !== this.nitroActive) this.hudDirty = true;

      const baseCruise =
        (BASE_CRUISE_SPEED + (MAX_CRUISE_SPEED - BASE_CRUISE_SPEED) * diff) * perf.topSpeedMult;
      let targetSpeed = baseCruise;
      if (this.nitroActive) {
        targetSpeed = baseCruise * NITRO_BONUS * perf.nitroPowerMult;
      } else if (this.input.down) {
        const brakeGoal = baseCruise * 0.56;
        targetSpeed = brakeGoal > MIN_BRAKE_SPEED ? brakeGoal : MIN_BRAKE_SPEED;
      } else if (this.input.up) {
        targetSpeed = baseCruise * THROTTLE_BONUS;
      }

      const accelRate = this.nitroActive
        ? 44 * perf.accelMult
        : this.input.down
          ? 42
          : targetSpeed > this.speed
            ? 14 * perf.accelMult
            : 18;
      if (this.speed < targetSpeed) {
        const ns = this.speed + accelRate * dt;
        this.speed = ns < targetSpeed ? ns : targetSpeed;
      } else {
        const ns = this.speed - accelRate * dt;
        this.speed = ns > targetSpeed ? ns : targetSpeed;
      }

      const speedKmh = this.speed * KMH_PER_MS;
      if (speedKmh > this.topSpeedKmh) this.topSpeedKmh = Math.round(speedKmh);

      // Frame-rate-independent lateral steering (keyboard + touch swipe/drag)
      const steerDir = (this.input.right ? 1 : 0) - (this.input.left ? 1 : 0);
      const maxLatSpeed = (12.8 + diff * 2.2) * perf.handlingMult;
      if (steerDir !== 0) {
        this.touchTargetActive = false;
        this.touchDragging = false;
        const targetVx = steerDir * maxLatSpeed;
        const reversing = steerDir * this.playerVx < 0;
        this.playerVx += (targetVx - this.playerVx) * dampAlpha(reversing ? 20.5 : 13.5, dt);
      } else if (this.touchTargetActive) {
        const err = this.touchTargetX - this.playerX;
        const absErr = err < 0 ? -err : err;
        if (!this.touchDragging && absErr < 0.015 && this.playerVx > -0.18 && this.playerVx < 0.18) {
          this.playerX = this.touchTargetX;
          this.playerVx = 0;
          this.touchTargetActive = false;
        } else {
          const h = perf.handlingMult;
          const touchMax = maxLatSpeed * (this.touchDragging ? 1.55 : 1.32);
          const gain = (this.touchDragging ? 14.0 : 10.5) * h;
          const resp = (this.touchDragging ? 38.0 : 28.0) * h;
          let targetVx = err * gain;
          if (targetVx > touchMax) targetVx = touchMax;
          else if (targetVx < -touchMax) targetVx = -touchMax;
          this.playerVx += (targetVx - this.playerVx) * dampAlpha(resp, dt);
        }
      } else {
        this.playerVx += -this.playerVx * dampAlpha(15.5, dt);
      }
      this.playerX += this.playerVx * dt;

      // Barrier graze check
      if (this.playerX < -PLAYER_MAX_X) {
        this.playerX = -PLAYER_MAX_X;
        if (this.playerVx < -1.8) {
          this.triggerBarrierScrape(-1);
          this.playerVx = -this.playerVx * 0.35 + 1.8;
          if (this.touchTargetX < -PLAYER_MAX_X + 0.3) this.touchTargetX = -PLAYER_MAX_X + 0.3;
          if (!this.touchDragging) this.touchTargetActive = false;
        } else if (this.playerVx < 0) {
          this.playerVx = 0;
        }
      } else if (this.playerX > PLAYER_MAX_X) {
        this.playerX = PLAYER_MAX_X;
        if (this.playerVx > 1.8) {
          this.triggerBarrierScrape(1);
          this.playerVx = -this.playerVx * 0.35 - 1.8;
          if (this.touchTargetX > PLAYER_MAX_X - 0.3) this.touchTargetX = PLAYER_MAX_X - 0.3;
          if (!this.touchDragging) this.touchTargetActive = false;
        } else if (this.playerVx > 0) {
          this.playerVx = 0;
        }
      }

      // Subtle lane-change suspension kick & edge chevron cue
      const curLane = this.getLaneIndex(this.playerX);
      if (curLane !== this.lastLaneIdx) {
        const crossDir: -1 | 1 = curLane > this.lastLaneIdx ? 1 : -1;
        this.lastLaneIdx = curLane;
        const absKick = this.laneKick < 0 ? -this.laneKick : this.laneKick;
        if (absKick < 0.45) this.laneKick = crossDir * 0.55;
        if (this.touchDragging && this.elapsed - this.lastSwipeCueTime > 0.14) {
          this.swipeFeedbackDir = crossDir;
          this.swipeFeedbackSeq++;
          this.lastSwipeCueTime = this.elapsed;
          this.hudDirty = true;
        }
      }
      if (this.laneKick !== 0) {
        this.laneKick *= Math.exp(-9.5 * dt);
        if (this.laneKick < 0.004 && this.laneKick > -0.004) this.laneKick = 0;
      }

      const rawLatNorm = this.playerVx / maxLatSpeed;
      const latNorm = rawLatNorm > 1.25 ? 1.25 : rawLatNorm < -1.25 ? -1.25 : rawLatNorm;
      const kick = this.laneKick;
      this.playerYaw += (-latNorm * 0.135 - kick * 0.048 - this.playerYaw) * dampAlpha(14, dt);
      this.playerRoll += (latNorm * 0.068 + kick * 0.032 - this.playerRoll) * dampAlpha(12.5, dt);
      const targetPitch = this.nitroActive ? 0.042 : this.input.down ? -0.048 : 0.008;
      this.playerPitch += (targetPitch - this.playerPitch) * dampAlpha(10, dt);

      const stepDist = this.speed * dt;
      this.distance += stepDist;
      this.score += stepDist * (1.2 + (this.nitroActive ? 0.65 : 0)) * this.combo;

      if (this.distance >= this.nextMilestoneKm * 1000) {
        const km = this.nextMilestoneKm++;
        const bonus = km * 500;
        this.score += bonus;
        const nextN = this.nitro + 25;
        this.nitro = nextN < perf.nitroCapacity ? nextN : perf.nitroCapacity;
        this.pushCallout(`${km} KM MILESTONE!`, 'emerald', `+${formatMilestoneBonus(bonus)} · +25% N2O`);
      }

      if (!this.beatBestAnnounced && this.score > this.bestScoreRef) {
        this.beatBestAnnounced = true;
        this.pushCallout('NEW RECORD!', 'gold', 'KEEP PUSHING');
      }

      let g = 1;
      while (g < 6 && speedKmh > GEAR_THRESHOLDS[g]) g++;
      if (g !== this.gear) {
        this.gear = g;
        this.hudDirty = true;
      }
      const low = GEAR_THRESHOLDS[g - 1] * 0.72;
      const high = GEAR_THRESHOLDS[g];
      const rpm = (speedKmh - low) / (high - low);
      this.rpmNorm = rpm < 0.24 ? 0.24 : rpm > 0.99 ? 0.99 : rpm;

      this.wheelSpinRad = wrapMod(this.wheelSpinRad + this.speed * INV_WHEEL_R * dt, TWO_PI);
      this.advanceScroll(dt);
      this.updateTrafficPhysics(dt, diff, baseCruise);
      this.updatePickupsPhysics(dt);
      this.emitDriveParticles(dt, latNorm);
      this.stepParticles(dt);

      const absLat = latNorm < 0 ? -latNorm : latNorm;
      this.sound.updateContinuous(
        true,
        false,
        this.speed * 0.0153846,
        this.rpmNorm,
        this.gear,
        perf.enginePitch,
        this.input.up || this.speed < baseCruise - 1,
        this.input.down,
        this.nitroActive,
        absLat > 1 ? 1 : absLat
      );
      return;
    }

    // crashing / gameover
    this.crashTimer += dt;
    this.speed *= Math.exp(-3.4 * dt);
    if (this.speed < 0.02) this.speed = 0;
    this.nitroActive = false;

    this.crashYaw += this.crashSpinVel * dt;
    this.crashSpinVel *= Math.exp(-2.8 * dt);
    this.playerVx *= Math.exp(-3.2 * dt);
    this.playerX += this.playerVx * dt;
    if (this.playerX < -PLAYER_MAX_X) this.playerX = -PLAYER_MAX_X;
    else if (this.playerX > PLAYER_MAX_X) this.playerX = PLAYER_MAX_X;
    this.crashTilt += (0.09 - this.crashTilt) * dampAlpha(4, dt);

    this.advanceScroll(dt);
    const active = this.activeTraffic;
    for (let i = active.length - 1; i >= 0; i--) {
      const t = active[i];
      t.z += (this.speed - t.speed) * dt;
      if (t.z > DESPAWN_Z + 12 || t.z < SPAWN_Z - 40) {
        this.deactivateTrafficAt(i);
      }
    }

    // Slightly ease crash smoke emission after 3s on Game Over screen to save mobile GPU/battery
    const smokeInterval = this.crashTimer > 3.0 ? 0.095 : 0.048;
    this.crashSmokeAccum += dt;
    while (this.crashSmokeAccum >= smokeInterval) {
      this.crashSmokeAccum -= smokeInterval;
      const shade = 0.16 + Math.random() * 0.16;
      this.spawnSmoke(
        this.playerX + (Math.random() - 0.5) * 1.1,
        0.78,
        -1.35 + (Math.random() - 0.5) * 0.7,
        (Math.random() - 0.5) * 1.4,
        2.2 + Math.random() * 1.8,
        this.speed * 0.28 + (Math.random() - 0.5) * 1.2,
        -0.4,
        1.05 + Math.random() * 0.45,
        0.55,
        2.35,
        shade,
        shade,
        shade
      );
    }

    this.stepParticles(dt);
    this.sound.updateContinuous(false, false, 0, 0, 1, 1, false, false, false, 0);

    if (this.phase === 'crashing' && this.crashTimer >= 1.15 && !this.summarySent) {
      this.summarySent = true;
      this.phase = 'gameover';
      this.callbacks.onPhaseChange('gameover');
      const finalScore = Math.floor(this.score);
      this.callbacks.onRunFinished({
        id: `${Date.now()}-${Math.floor(Math.random() * 9999)}`,
        score: finalScore,
        distance: Math.floor(this.distance),
        coinsEarned: this.coinsRun,
        topSpeedKmh: this.topSpeedKmh,
        nearMisses: this.nearMisses,
        bestCombo: this.bestCombo,
        carId: this.currentSpec.id,
        carName: this.currentSpec.name,
        isNewBest: finalScore > this.bestScoreRef && finalScore > 0,
      });
      this.flushHud();
    }
  }

  private advanceScroll(dt: number): void {
    const dz = this.speed * dt;
    // Wrap sky & ocean phase uniforms in [0, 2pi) to avoid float32 precision jitter on Android
    this.skyPhases.x = wrapMod(this.skyPhases.x + dt * 0.008, 1024);
    this.skyPhases.y = wrapMod(this.skyPhases.y + dt * 3.0, TWO_PI);

    this.oceanPhases.x = wrapMod(this.oceanPhases.x + dt * 1.6, TWO_PI);
    this.oceanPhases.y = wrapMod(this.oceanPhases.y - dz * 0.119 - dt * 1.1, TWO_PI);
    this.oceanPhases.z = wrapMod(this.oceanPhases.z + dz * 0.2635 + dt * 2.4, TWO_PI);
    this.oceanPhases.w = wrapMod(this.oceanPhases.w - dz * 0.12 - dt * 2.2, TWO_PI);

    if (dz === 0) return;

    this.propScrollUniform.value = wrapMod(this.propScrollUniform.value + dz, PROP_SPAN);

    const roadOff = (this.roadMap.offset.y + dz * INV_ROAD_TILE) % 1;
    this.roadMap.offset.y = roadOff;
    this.roadRoughMap.offset.y = roadOff;
    this.barrierMap.offset.x = (this.barrierMap.offset.x + dz * INV_BARRIER_TILE) % 1;
  }

  private syncVisuals(dt: number): void {
    const rig = this.playerRig;
    const isPlaying = this.phase === 'playing';
    const isCrash = this.phase === 'crashing' || this.phase === 'gameover';

    if (isCrash) {
      rig.group.position.set(this.playerX, 0, 0);
      rig.group.rotation.y = this.crashYaw;
      rig.bodyGroup.rotation.set(this.crashTilt, 0, 0.08);
      rig.bodyGroup.position.y = 0;
      rig.setBrakeIntensity(Math.sin(this.elapsed * 16) > 0 ? 3.2 : 0.4);
      rig.nitroFlames.visible = false;
      rig.underglowMat.opacity = 0;
      rig.underglowMesh.visible = false;
    } else {
      rig.group.position.set(this.playerX, 0, 0);
      rig.group.rotation.y = this.playerYaw;
      rig.bodyGroup.rotation.set(this.playerPitch, 0, this.playerRoll);
      const absKick = this.laneKick < 0 ? -this.laneKick : this.laneKick;
      rig.bodyGroup.position.y = isPlaying
        ? Math.sin(this.elapsed * 46) * (this.speed / 12000) - absKick * 0.022
        : 0;

      const diff = this.distance < DISTANCE_FOR_MAX_DIFF ? this.distance * INV_DIST_MAX : 1;
      const maxLat = (12.8 + diff * 2.2) * this.currentSpec.perf.handlingMult;
      const rawLat = isPlaying ? this.playerVx / maxLat : 0;
      const latNorm = rawLat > 1.25 ? 1.25 : rawLat < -1.25 ? -1.25 : rawLat;
      const rawSteer = -latNorm * 0.28 - this.laneKick * 0.08;
      const steerAngle = rawSteer > 0.38 ? 0.38 : rawSteer < -0.38 ? -0.38 : rawSteer;
      rig.syncWheels(this.wheelSpinRad, steerAngle);

      const targetBrake = isPlaying && this.input.down ? 5.2 : this.nitroActive ? 1.4 : 2.1;
      this.playerBrakeVal += (targetBrake - this.playerBrakeVal) * dampAlpha(16, dt);
      rig.setBrakeIntensity(this.playerBrakeVal);

      rig.nitroFlames.visible = this.nitroActive;
      if (this.nitroActive) {
        const flicker = 0.85 + Math.random() * 0.55;
        rig.flamePairs[0].scale.set(
          0.95 + Math.random() * 0.18,
          0.95 + Math.random() * 0.18,
          flicker
        );
        rig.flamePairs[1].scale.set(
          0.95 + Math.random() * 0.18,
          0.95 + Math.random() * 0.18,
          flicker * (0.94 + Math.random() * 0.16)
        );
        rig.underglowMat.opacity = 0.36 + Math.random() * 0.14;
        rig.underglowMesh.visible = true;
      } else if (rig.underglowMesh.visible) {
        const nextOp = rig.underglowMat.opacity * Math.exp(-10 * dt);
        if (nextOp <= 0.006) {
          rig.underglowMat.opacity = 0;
          rig.underglowMesh.visible = false;
        } else {
          rig.underglowMat.opacity = nextOp;
        }
      }
    }

    const blinkOn = (Math.floor(this.elapsed * 7) & 1) === 0;
    this.trafficRenderer.sync(this.activeTraffic, blinkOn, isPlaying);
    this.syncCoinsVisuals();
    this.syncNitroPickupsVisuals();
    this.syncParticleMesh(this.glowParticles, this.glowCount, this.glowMesh, false);
    this.syncParticleMesh(this.smokeParticles, this.smokeCount, this.smokeMesh, true);
    this.updateCamera(dt);
    this.updateScreenFx(dt);
  }

  private emitDriveParticles(dt: number, latNorm: number): void {
    const rateScale = this.isLowEndMobile ? 0.65 : this.isMobilePerf ? 0.8 : 1.0;
    if (this.nitroActive) {
      this.nitroParticleAccum += dt * 50 * rateScale;
      while (this.nitroParticleAccum >= 1) {
        this.nitroParticleAccum -= 1;
        this.spawnGlow(
          this.playerX - 0.46 + (Math.random() - 0.5) * 0.16,
          0.38 + (Math.random() - 0.5) * 0.12,
          2.55,
          (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.3) * 1.1,
          14 + Math.random() * 14,
          0,
          0.18 + Math.random() * 0.12,
          0.95,
          0.1,
          0.1,
          0.88,
          1.0
        );
        this.spawnGlow(
          this.playerX + 0.46 + (Math.random() - 0.5) * 0.16,
          0.38 + (Math.random() - 0.5) * 0.12,
          2.55,
          (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.3) * 1.1,
          14 + Math.random() * 14,
          0,
          0.18 + Math.random() * 0.12,
          0.95,
          0.1,
          0.1,
          0.88,
          1.0
        );
      }
    } else {
      this.nitroParticleAccum = 0;
    }

    if (this.input.down || latNorm > 0.92 || latNorm < -0.92) {
      this.tireSmokeAccum += dt * 28 * rateScale;
      while (this.tireSmokeAccum >= 1) {
        this.tireSmokeAccum -= 1;
        const baseVx = -this.playerVx * 0.18;
        const baseVz = this.speed * 0.45;
        this.spawnSmoke(
          this.playerX - 0.94,
          0.16,
          1.45,
          baseVx + (Math.random() - 0.5) * 0.9,
          0.45 + Math.random() * 0.6,
          baseVz,
          -0.2,
          0.32 + Math.random() * 0.18,
          0.45,
          1.25,
          0.82,
          0.84,
          0.88
        );
        this.spawnSmoke(
          this.playerX + 0.94,
          0.16,
          1.45,
          baseVx + (Math.random() - 0.5) * 0.9,
          0.45 + Math.random() * 0.6,
          baseVz,
          -0.2,
          0.32 + Math.random() * 0.18,
          0.45,
          1.25,
          0.82,
          0.84,
          0.88
        );
      }
    } else {
      this.tireSmokeAccum = 0;
    }
  }

  private triggerBarrierScrape(side: -1 | 1): void {
    if (this.scrapeCooldown > 0) return;
    this.scrapeCooldown = 0.22;
    this.speed = Math.max(MIN_BRAKE_SPEED, this.speed * 0.965);
    if (this.shakeMag < 0.2) this.shakeMag = 0.2;
    this.scrapeFlashId++;
    this.hudDirty = true;
    this.sound.playScrape();
    this.emitSparks(side * (BARRIER_INNER_X - 0.15), 0.52, -0.2, -side, 14);
  }

  private emitSparks(
    x: number,
    y: number,
    z: number,
    pushDirX: number,
    count: number
  ): void {
    const n = this.isLowEndMobile ? Math.ceil(count * 0.7) : count;
    for (let i = 0; i < n; i++) {
      this.spawnGlow(
        x,
        y + (Math.random() - 0.3) * 0.35,
        z + (Math.random() - 0.5) * 1.4,
        pushDirX * (2.5 + Math.random() * 6.5) + (Math.random() - 0.5) * 3,
        1.8 + Math.random() * 5.2,
        this.speed * 0.2 + (Math.random() - 0.5) * 9,
        16,
        0.28 + Math.random() * 0.28,
        0.85,
        0.1,
        1.0,
        0.62 + Math.random() * 0.35,
        0.12
      );
    }
  }

  private activateTraffic(slot: TrafficEntity, lane: number, z: number, speed: number): void {
    slot.active = true;
    slot.lane = lane;
    slot.targetLane = lane;
    slot.x = LANE_CENTERS[lane];
    slot.z = z;
    slot.yaw = 0;
    slot.speed = speed;
    slot.desiredSpeed = speed;
    slot.braking = false;
    slot.signalTimer = 0;
    slot.changingLane = false;
    slot.laneChangeT = 0;
    slot.whooshed = false;
    slot.nearMissed = false;
    this.activeTraffic.push(slot);
  }

  private spawnTrafficForced(
    kind: TrafficKind,
    lane: number,
    z: number,
    speed: number
  ): TrafficEntity | null {
    const bucket = this.trafficByKind[kind];
    for (let i = 0; i < bucket.length; i++) {
      const slot = bucket[i];
      if (!slot.active) {
        this.activateTraffic(slot, lane, z, speed);
        return slot;
      }
    }
    return null;
  }

  private isLaneSafeToOccupy(
    lane: number,
    z: number,
    speed: number,
    halfLen: number,
    cruiseSpeed: number,
    diff: number,
    ignore?: TrafficEntity
  ): boolean {
    const rel = cruiseSpeed - speed > 9 ? cruiseSpeed - speed : 9;
    const tCenter = -z / rel;
    const tHalf = halfLen / rel + 0.68;

    let blockedMask = 0;
    const active = this.activeTraffic;
    for (let i = 0; i < active.length; i++) {
      const other = active[i];
      if (other === ignore) continue;
      if (other.lane === lane || other.targetLane === lane) {
        const minGap = halfLen + other.halfLength + 17;
        const dz = other.z - z;
        if (dz > -minGap && dz < minGap) return false;
      }
      const oRel = cruiseSpeed - other.speed > 9 ? cruiseSpeed - other.speed : 9;
      const oCenter = -other.z / oRel;
      const oHalf = other.halfLength / oRel + 0.52;
      const dtCenter = oCenter - tCenter;
      const sumHalf = tHalf + oHalf;
      if (dtCenter > -sumHalf && dtCenter < sumHalf) {
        blockedMask |= 1 << other.targetLane;
      }
    }

    const maxOtherBlocked = diff < 0.35 ? LANE_COUNT - 2 : LANE_COUNT - 1;
    return BIT_COUNT_16[blockedMask & 15] < maxOtherBlocked;
  }

  private trySpawnTraffic(diff: number, cruiseSpeed: number): void {
    const lanes = this.laneOrder;
    for (let i = lanes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = lanes[i];
      lanes[i] = lanes[j];
      lanes[j] = tmp;
    }

    const cands = this.candidateBuf;
    for (let li = 0; li < lanes.length; li++) {
      const lane = lanes[li];
      const r = Math.random();
      let kind: TrafficKind;
      let speed: number;
      if (lane === 0) {
        kind = r < 0.38 ? 'coupe' : r < 0.78 ? 'sedan' : 'suv';
        speed = 32 + Math.random() * 8;
      } else if (lane === 1) {
        kind = r < 0.55 ? 'sedan' : r < 0.85 ? 'suv' : 'coupe';
        speed = 28 + Math.random() * 7;
      } else if (lane === 2) {
        kind = r < 0.42 ? 'sedan' : r < 0.72 ? 'suv' : r < 0.9 ? 'truck' : 'bus';
        speed = 24 + Math.random() * 7;
      } else {
        kind = r < 0.34 ? 'truck' : r < 0.6 ? 'bus' : r < 0.82 ? 'suv' : 'sedan';
        speed = 20 + Math.random() * 6.5;
      }
      const capSpeed = cruiseSpeed * 0.72;
      speed += diff * 6;
      if (speed > capSpeed) speed = capSpeed;

      cands.length = 0;
      const bucket = this.trafficByKind[kind];
      for (let i = 0; i < bucket.length; i++) {
        if (!bucket[i].active) cands.push(bucket[i]);
      }
      if (cands.length === 0) continue;
      const picked = cands[Math.floor(Math.random() * cands.length)];

      if (this.isLaneSafeToOccupy(lane, SPAWN_Z, speed, picked.halfLength, cruiseSpeed, diff)) {
        this.activateTraffic(picked, lane, SPAWN_Z, speed);
        return;
      }
    }
  }

  private updateTrafficPhysics(dt: number, diff: number, cruiseSpeed: number): void {
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.trySpawnTraffic(diff, cruiseSpeed);
      const baseInterval = 1.05 - diff * 0.56;
      const speedAdjust = BASE_CRUISE_SPEED / Math.max(BASE_CRUISE_SPEED, this.speed);
      this.spawnTimer = Math.max(
        0.32,
        baseInterval * speedAdjust * (0.78 + Math.random() * 0.44)
      );
    }

    const active = this.activeTraffic;
    const laneBuckets = this.laneTraffic;
    laneBuckets[0].length = 0;
    laneBuckets[1].length = 0;
    laneBuckets[2].length = 0;
    laneBuckets[3].length = 0;
    for (let i = 0; i < active.length; i++) {
      const t = active[i];
      laneBuckets[t.lane].push(t);
      if (t.targetLane !== t.lane) laneBuckets[t.targetLane].push(t);
    }

    const brakeFollowA = dampAlpha(4.5, dt);
    const resumeA = dampAlpha(1.4, dt);
    let playerX = this.playerX;

    for (let i = active.length - 1; i >= 0; i--) {
      const t = active[i];
      const sameLane = laneBuckets[t.lane];
      let ahead: TrafficEntity | null = null;
      let aheadGap = 1e9;
      for (let j = 0; j < sameLane.length; j++) {
        const o = sameLane[j];
        if (o === t || !o.active || o.z >= t.z) continue;
        const gap = t.z - o.z - t.halfLength - o.halfLength;
        if (gap < aheadGap) {
          aheadGap = gap;
          ahead = o;
        }
      }

      if (ahead && aheadGap < 15) {
        const goal = t.desiredSpeed < ahead.speed ? t.desiredSpeed : ahead.speed;
        t.speed += (goal - t.speed) * brakeFollowA;
        t.braking = aheadGap < 12;

        if (
          diff > 0.08 &&
          !t.changingLane &&
          t.signalTimer <= 0 &&
          t.z < -68 &&
          t.z > SPAWN_Z + 18 &&
          t.kindIdx < 3 &&
          Math.random() < dt * (0.45 + diff * 1.1)
        ) {
          const leftLane = t.lane - 1;
          const rightLane = t.lane + 1;
          if (
            leftLane >= 0 &&
            this.isLaneSafeToOccupy(leftLane, t.z, t.speed, t.halfLength, cruiseSpeed, diff, t)
          ) {
            t.targetLane = leftLane;
            t.signalTimer = 1.05;
          } else if (
            rightLane < LANE_COUNT &&
            this.isLaneSafeToOccupy(rightLane, t.z, t.speed, t.halfLength, cruiseSpeed, diff, t)
          ) {
            t.targetLane = rightLane;
            t.signalTimer = 1.05;
          }
        }
      } else {
        t.speed += (t.desiredSpeed - t.speed) * resumeA;
        t.braking = false;
      }

      if (t.signalTimer > 0) {
        t.signalTimer -= dt;
        if (t.signalTimer <= 0) {
          t.changingLane = true;
          t.laneChangeT = 0;
        }
      } else if (t.changingLane) {
        const goingLeft = t.targetLane < t.lane;
        t.laneChangeT += dt / 0.92;
        if (t.laneChangeT >= 1) {
          t.lane = t.targetLane;
          t.x = LANE_CENTERS[t.lane];
          t.changingLane = false;
          t.yaw = 0;
        } else {
          const s = t.laneChangeT;
          const eased = s * s * (3 - 2 * s);
          const fromX = LANE_CENTERS[t.lane];
          t.x = fromX + (LANE_CENTERS[t.targetLane] - fromX) * eased;
          t.yaw = (goingLeft ? 1 : -1) * 6 * s * (1 - s) * 0.085;
        }
      }

      t.z += (this.speed - t.speed) * dt;
      if (t.z > DESPAWN_Z) {
        this.deactivateTrafficAt(i);
        continue;
      }

      const dz = t.z < 0 ? -t.z : t.z;
      const sumHalfZ = PLAYER_HALF_LENGTH + t.halfLength;
      if (dz > sumHalfZ + 5.5) continue;

      const dx = playerX > t.x ? playerX - t.x : t.x - playerX;
      const sumHalfX = PLAYER_HALF_WIDTH + t.halfWidth;
      const overlapX = sumHalfX - dx;
      const overlapZ = sumHalfZ - dz;

      if (overlapX > 0 && overlapZ > 0) {
        const isSideGraze =
          overlapX < SIDE_SCRAPE_MAX_OVERLAP &&
          dz < t.halfLength + PLAYER_HALF_LENGTH * 0.45 &&
          this.scrapeCooldown <= 0;

        if (isSideGraze) {
          const push = playerX >= t.x ? 1 : -1;
          const nudgedX = this.playerX + push * (overlapX + 0.16);
          this.playerX =
            nudgedX < -PLAYER_MAX_X ? -PLAYER_MAX_X : nudgedX > PLAYER_MAX_X ? PLAYER_MAX_X : nudgedX;
          playerX = this.playerX;
          if (this.touchTargetActive) {
            if (this.touchDragging) this.touchTargetX = playerX;
            else this.touchTargetActive = false;
          }
          const absVx = this.playerVx < 0 ? -this.playerVx : this.playerVx;
          this.playerVx = push * (absVx * 0.55 > 4.5 ? absVx * 0.55 : 4.5);
          this.scrapeCooldown = 0.36;
          if (this.shakeMag < 0.28) this.shakeMag = 0.28;
          this.scrapeFlashId++;
          this.speed = Math.max(MIN_BRAKE_SPEED, this.speed * 0.94);
          this.sound.playScrape();
          this.emitSparks(this.playerX - push * PLAYER_HALF_WIDTH, 0.58, -0.2, push, 18);
          this.pushCallout('CLOSE SCRAPE!', 'orange');
        } else {
          this.triggerCrash(t);
          return;
        }
      } else if (!t.whooshed && t.z > -0.5 && t.z < 5 && this.speed - t.speed > 10) {
        const edgeGapX = dx - sumHalfX;
        if (edgeGapX < 4.5) {
          t.whooshed = true;
          const heavy = t.kindIdx >= 3;
          if (!t.nearMissed && edgeGapX <= NEAR_MISS_MARGIN && edgeGapX >= 0) {
            t.nearMissed = true;
            this.triggerNearMiss(heavy);
          } else {
            this.sound.playWhoosh(heavy, false);
          }
        }
      }
    }
  }

  private triggerNearMiss(heavy: boolean): void {
    this.nearMisses++;
    if (this.combo < MAX_COMBO) this.combo++;
    this.comboTimer = COMBO_DURATION;
    if (this.combo > this.bestCombo) this.bestCombo = this.combo;
    const bonus = (NEAR_MISS_SCORE + (heavy ? 50 : 0)) * this.combo;
    this.score += bonus;
    const nextN = this.nitro + NITRO_NEAR_MISS_GAIN;
    const cap = this.currentSpec.perf.nitroCapacity;
    this.nitro = nextN < cap ? nextN : cap;
    if (this.shakeMag < 0.11) this.shakeMag = 0.11;
    this.sound.playWhoosh(heavy, true);

    const label =
      this.combo >= 6
        ? 'LEGENDARY!'
        : this.combo >= 4
          ? 'INSANE PASS!'
          : this.combo >= 3
            ? 'SLICK WEAVE!'
            : 'NEAR MISS!';
    this.pushCallout(label, this.combo >= 4 ? 'cyan' : 'gold', `+${bonus}  ·  x${this.combo}`);
  }

  private triggerCrash(hit: TrafficEntity): void {
    this.phase = 'crashing';
    this.hitstopTimer = 0.055;
    this.crashTimer = 0;
    this.crashFlashId++;
    this.shakeMag = 0.85;
    this.nitroActive = false;
    this.playerRig.setFrontVisible(true);
    this.clearInputs();

    const side = this.playerX >= hit.x ? 1 : -1;
    this.crashSpinVel = side * (3.8 + Math.random() * 2.2);
    this.playerVx = side * 5.2;
    hit.speed += 10;

    const impactZ = -PLAYER_HALF_LENGTH + 0.2;
    this.emitSparks(this.playerX, 0.72, impactZ, side, 48);
    const embers = this.isLowEndMobile ? 16 : 24;
    for (let i = 0; i < embers; i++) {
      this.spawnGlow(
        this.playerX + (Math.random() - 0.5) * 1.4,
        0.65 + Math.random() * 0.5,
        impactZ,
        (Math.random() - 0.5) * 12,
        3 + Math.random() * 8,
        (Math.random() - 0.3) * 14,
        19,
        0.45 + Math.random() * 0.45,
        1.4,
        0.15,
        1.0,
        0.28 + Math.random() * 0.35,
        0.05
      );
    }
    const puffs = this.isLowEndMobile ? 14 : 20;
    for (let i = 0; i < puffs; i++) {
      const sh = 0.2 + Math.random() * 0.2;
      this.spawnSmoke(
        this.playerX + (Math.random() - 0.5) * 1.5,
        0.7 + Math.random() * 0.4,
        impactZ + (Math.random() - 0.5) * 0.8,
        (Math.random() - 0.5) * 6.5,
        1.5 + Math.random() * 4.5,
        (Math.random() - 0.5) * 6.5,
        0.8,
        0.65 + Math.random() * 0.55,
        0.9,
        2.8,
        sh,
        sh,
        sh
      );
    }

    this.sound.playCrash();
    this.callbacks.onPhaseChange('crashing');
    this.flushHud();
  }

  private isSpotClearOfTraffic(x: number, z: number, padZ = 9): boolean {
    const active = this.activeTraffic;
    for (let i = 0; i < active.length; i++) {
      const t = active[i];
      const dx = t.x - x;
      if (dx > -2.2 && dx < 2.2) {
        const dz = t.z - z;
        const limit = t.halfLength + padZ;
        if (dz > -limit && dz < limit) return false;
      }
    }
    return true;
  }

  private spawnCoin(x: number, z: number, phase: number): boolean {
    if (this.activeCoinCount >= COIN_POOL_CAP) return false;
    const c = this.coinPool[this.activeCoinCount++];
    c.x = x;
    c.y = 0.92;
    c.z = z;
    c.phase = phase;
    return true;
  }

  private spawnCoinLine(lane: number, startZ: number, count: number, spacing: number): void {
    const x = LANE_CENTERS[lane];
    let placed = 0;
    for (let i = 0; i < count; i++) {
      const z = startZ - i * spacing;
      if (!this.isSpotClearOfTraffic(x, z, 6.5)) continue;
      if (!this.spawnCoin(x, z, i * 0.42)) break;
      placed++;
    }
    if (placed === 0) {
      const ax = LANE_CENTERS[(lane + 1) % LANE_COUNT];
      const limit = count < 4 ? count : 4;
      for (let i = 0; i < limit; i++) {
        const z = startZ - i * spacing;
        if (!this.isSpotClearOfTraffic(ax, z, 6)) continue;
        if (!this.spawnCoin(ax, z, i * 0.42)) break;
      }
    }
  }

  private updatePickupsPhysics(dt: number): void {
    this.coinWaveTimer -= dt;
    if (this.coinWaveTimer <= 0) {
      const lane = Math.floor(Math.random() * LANE_COUNT);
      const count = 4 + Math.floor(Math.random() * 4);
      this.spawnCoinLine(lane, SPAWN_Z + 12, count, 7.6);
      this.coinWaveTimer = 2.4 + Math.random() * 1.9;
    }

    this.nitroPickupTimer -= dt;
    if (this.nitroPickupTimer <= 0) {
      let slot: NitroEntity | null = null;
      for (let i = 0; i < this.nitroPool.length; i++) {
        if (!this.nitroPool[i].active) {
          slot = this.nitroPool[i];
          break;
        }
      }
      if (slot && this.nitro < this.currentSpec.perf.nitroCapacity * 0.9) {
        const x = LANE_CENTERS[Math.floor(Math.random() * LANE_COUNT)];
        if (this.isSpotClearOfTraffic(x, SPAWN_Z + 20, 12)) {
          slot.active = true;
          slot.x = x;
          slot.y = 1.15;
          slot.z = SPAWN_Z + 20;
          this.nitroPickupTimer = 17 + Math.random() * 8;
        } else {
          this.nitroPickupTimer = 1.2;
        }
      } else {
        this.nitroPickupTimer = 6;
      }
    }

    const dzStep = this.speed * dt;
    const playerX = this.playerX;
    const pull = dampAlpha(16, dt);

    let coinCount = this.activeCoinCount;
    const coins = this.coinPool;
    let i = 0;
    while (i < coinCount) {
      const c = coins[i];
      c.z += dzStep;
      if (c.z > DESPAWN_Z) {
        coinCount--;
        coins[i] = coins[coinCount];
        coins[coinCount] = c;
        continue;
      }
      if (c.z > -8.5 && c.z < 8.5) {
        const dx = playerX - c.x;
        const dz = -c.z;
        if (dx * dx + dz * dz < COIN_MAGNET_DIST_SQ) {
          c.x += dx * pull;
          c.z += dz * pull;
        }
        const adx = playerX > c.x ? playerX - c.x : c.x - playerX;
        const adz = c.z < 0 ? -c.z : c.z;
        if (adx < 1.75 && adz < 2.65) {
          const cx = c.x;
          const cz = c.z;
          coinCount--;
          coins[i] = coins[coinCount];
          coins[coinCount] = c;
          this.coinsRun += COIN_VALUE;
          this.score += COIN_SCORE * this.combo;
          this.sound.playCoin();
          this.hudDirty = true;
          const bursts = this.isLowEndMobile ? 6 : 8;
          for (let k = 0; k < bursts; k++) {
            this.spawnGlow(
              cx,
              1.0,
              cz,
              (Math.random() - 0.5) * 6,
              2 + Math.random() * 4.5,
              (Math.random() - 0.5) * 5,
              9,
              0.34 + Math.random() * 0.2,
              0.9,
              0.08,
              1.0,
              0.86,
              0.2
            );
          }
          continue;
        }
      }
      i++;
    }
    this.activeCoinCount = coinCount;

    const nitros = this.nitroPool;
    for (let j = 0; j < nitros.length; j++) {
      const n = nitros[j];
      if (!n.active) continue;
      n.z += dzStep;
      if (n.z > DESPAWN_Z) {
        n.active = false;
        n.mesh.visible = false;
        continue;
      }
      if (n.z > -8.5 && n.z < 8.5) {
        const dx = playerX - n.x;
        const dz = -n.z;
        if (dx * dx + dz * dz < COIN_MAGNET_DIST_SQ) {
          n.x += dx * pull;
          n.z += dz * pull;
        }
        const adx = playerX > n.x ? playerX - n.x : n.x - playerX;
        const adz = n.z < 0 ? -n.z : n.z;
        if (adx < 1.75 && adz < 2.65) {
          n.active = false;
          n.mesh.visible = false;
          const cap = this.currentSpec.perf.nitroCapacity;
          const nextN = this.nitro + NITRO_PICKUP_GAIN;
          this.nitro = nextN < cap ? nextN : cap;
          this.score += 150 * this.combo;
          this.sound.playNitroPickup();
          this.pushCallout('NITRO REFILL!', 'cyan', '+40% BOOST');
          const bursts = this.isLowEndMobile ? 10 : 14;
          for (let k = 0; k < bursts; k++) {
            this.spawnGlow(
              n.x,
              1.05,
              n.z,
              (Math.random() - 0.5) * 8,
              2.5 + Math.random() * 5,
              (Math.random() - 0.5) * 7,
              4,
              0.4 + Math.random() * 0.24,
              1.15,
              0.1,
              0.05,
              0.92,
              1.0
            );
          }
        }
      }
    }
  }

  private syncCoinsVisuals(): void {
    const count = this.activeCoinCount;
    const inst = this.coinInst;
    if (count === 0) {
      if (inst.visible) {
        inst.count = 0;
        inst.visible = false;
      }
      return;
    }
    const coins = this.coinPool;
    const arr = inst.instanceMatrix.array as Float32Array;
    const spinBase = this.elapsed * 3.8;
    const bobBase = this.elapsed * 4.2;
    for (let i = 0; i < count; i++) {
      const c = coins[i];
      const angle = spinBase + c.phase;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const o = i * 16;
      arr[o] = cos;
      arr[o + 1] = 0;
      arr[o + 2] = -sin;
      arr[o + 3] = 0;
      arr[o + 4] = 0;
      arr[o + 5] = 1;
      arr[o + 6] = 0;
      arr[o + 7] = 0;
      arr[o + 8] = sin;
      arr[o + 9] = 0;
      arr[o + 10] = cos;
      arr[o + 11] = 0;
      arr[o + 12] = c.x;
      arr[o + 13] = c.y + Math.sin(bobBase + c.phase) * 0.14;
      arr[o + 14] = c.z;
      arr[o + 15] = 1;
    }
    inst.count = count;
    inst.visible = true;
    inst.instanceMatrix.clearUpdateRanges();
    inst.instanceMatrix.addUpdateRange(0, count * 16);
    inst.instanceMatrix.needsUpdate = true;
  }

  private syncNitroPickupsVisuals(): void {
    const nitros = this.nitroPool;
    const spin = this.elapsed * 2.6;
    const bob = this.elapsed * 4.2;
    for (let i = 0; i < nitros.length; i++) {
      const n = nitros[i];
      if (!n.active) {
        if (n.mesh.visible) n.mesh.visible = false;
        continue;
      }
      n.mesh.visible = true;
      n.mesh.rotation.y = spin + n.phase;
      n.mesh.position.set(n.x, n.y + Math.sin(bob + n.phase) * 0.14, n.z);
    }
  }

  private stepParticleArray(pool: Particle[], count: number, dt: number, isSmoke: boolean): number {
    let i = 0;
    while (i < count) {
      const p = pool[i];
      p.age += dt;
      if (p.age >= p.life) {
        count--;
        pool[i] = pool[count];
        pool[count] = p;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (!isSmoke && p.y < 0.08) {
        p.y = 0.08;
        p.vy = -p.vy * 0.42;
      }
      p.rot += p.rotSpeed * dt;
      i++;
    }
    return count;
  }

  private stepParticles(dt: number): void {
    if (this.glowCount > 0) {
      this.glowCount = this.stepParticleArray(this.glowParticles, this.glowCount, dt, false);
    }
    if (this.smokeCount > 0) {
      this.smokeCount = this.stepParticleArray(this.smokeParticles, this.smokeCount, dt, true);
    }
  }

  private syncParticleMesh(
    pool: Particle[],
    count: number,
    mesh: THREE.InstancedMesh,
    isSmoke: boolean
  ): void {
    if (count === 0) {
      if (mesh.visible) {
        mesh.count = 0;
        mesh.visible = false;
      }
      return;
    }
    const matArr = mesh.instanceMatrix.array as Float32Array;
    const colAttr = mesh.instanceColor!;
    const colArr = colAttr.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const p = pool[i];
      const t = p.age / p.life;
      let sc = (p.sizeStart + (p.sizeEnd - p.sizeStart) * t) * (isSmoke ? 1 - t * 0.35 : 1);
      if (sc < 0.001) sc = 0.001;

      const rx = p.rot;
      const ry = rx * 0.7;
      const cx = Math.cos(rx);
      const sx = Math.sin(rx);
      const cy = Math.cos(ry);
      const sy = Math.sin(ry);

      const mo = i * 16;
      matArr[mo] = cy * sc;
      matArr[mo + 1] = sx * sy * sc;
      matArr[mo + 2] = -cx * sy * sc;
      matArr[mo + 3] = 0;
      matArr[mo + 4] = 0;
      matArr[mo + 5] = cx * sc;
      matArr[mo + 6] = sx * sc;
      matArr[mo + 7] = 0;
      matArr[mo + 8] = sy * sc;
      matArr[mo + 9] = -sx * cy * sc;
      matArr[mo + 10] = cx * cy * sc;
      matArr[mo + 11] = 0;
      matArr[mo + 12] = p.x;
      matArr[mo + 13] = p.y;
      matArr[mo + 14] = p.z;
      matArr[mo + 15] = 1;

      const fade = 1 - t;
      const co = i * 3;
      colArr[co] = p.r * fade;
      colArr[co + 1] = p.g * fade;
      colArr[co + 2] = p.b * fade;
    }

    mesh.count = count;
    mesh.visible = true;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, count * 16);
    mesh.instanceMatrix.needsUpdate = true;
    colAttr.clearUpdateRanges();
    colAttr.addUpdateRange(0, count * 3);
    colAttr.needsUpdate = true;
  }

  private updateCamera(dt: number): void {
    const isPortrait = this.isPortrait;
    let desiredFov = isPortrait ? 68 : 56;
    let lerpRate = 7.5;
    let desiredRoll = 0;

    if (this.phase === 'menu') {
      const sway = Math.sin(this.elapsed * 0.36);
      const dist = isPortrait ? 6.6 : 5.5;
      const sideX = (isPortrait ? 2.8 : 3.45) + sway * 0.72;
      this.targetCamPos.set(
        this.playerX + sideX,
        (isPortrait ? 1.72 : 1.44) + Math.cos(this.elapsed * 0.28) * 0.1,
        dist - sway * 0.25
      );
      this.targetCamLook.set(
        this.playerX - (isPortrait ? 0.15 : 0.45),
        isPortrait ? 1.25 : 1.2,
        -16
      );
      desiredFov = isPortrait ? 58 : 49;
      lerpRate = 4.2;
    } else if (this.phase === 'garage') {
      const angle = 0.72 + this.elapsed * 0.26 + this.garageOrbitOffset;
      const radius = isPortrait ? 7.2 : 5.45;
      this.targetCamPos.set(
        Math.sin(angle) * radius,
        isPortrait ? 1.9 : 1.58,
        Math.cos(angle) * radius
      );
      this.targetCamLook.set(0, isPortrait ? 0.14 : 0.28, 0);
      desiredFov = isPortrait ? 52 : 43;
      lerpRate = 5.5;
    } else if (this.phase === 'playing') {
      const speedExtra = this.speed > BASE_CRUISE_SPEED ? (this.speed - BASE_CRUISE_SPEED) / 60 : 0;
      const baseY = isPortrait ? 3.95 : 3.0;
      const baseZ = isPortrait ? 8.55 : 6.75;
      this.targetCamPos.set(
        this.playerX * (isPortrait ? 0.72 : 0.84),
        baseY - (this.nitroActive ? 0.28 : 0) - speedExtra * 0.12,
        baseZ + (this.nitroActive ? 0.55 : 0) - (this.input.down ? 0.35 : 0)
      );
      this.targetCamLook.set(
        this.playerX * (isPortrait ? 0.45 : 0.58) + this.playerVx * 0.055,
        1.15,
        -28
      );
      const baseFov = isPortrait ? Math.min(78, 66 + (0.85 - this.aspect) * 28) : 57;
      desiredFov = baseFov + speedExtra * 9 + (this.nitroActive ? 15 : 0);
      const rawRoll = -this.playerVx * 0.0028 - this.laneKick * 0.007;
      desiredRoll = rawRoll > 0.048 ? 0.048 : rawRoll < -0.048 ? -0.048 : rawRoll;
      lerpRate = 10.5;
    } else {
      const orbit = 0.58 + Math.min(1.1, this.crashTimer * 0.32);
      const dist = isPortrait ? 8.8 : 7.0;
      this.targetCamPos.set(
        this.playerX + Math.sin(orbit) * dist,
        2.35,
        Math.cos(orbit) * dist
      );
      this.targetCamLook.set(this.playerX, 0.78, -0.4);
      desiredFov = isPortrait ? 58 : 48;
      lerpRate = 4.2;
    }

    const alpha = dampAlpha(lerpRate, dt);
    this.camPos.lerp(this.targetCamPos, alpha);
    this.camLook.lerp(this.targetCamLook, alpha);
    this.camFov += (desiredFov - this.camFov) * dampAlpha(6.5, dt);

    let sx = 0;
    let sy = 0;
    if (this.shakeMag > 0.002) {
      sx = (Math.random() - 0.5) * this.shakeMag;
      sy = (Math.random() - 0.5) * this.shakeMag * 0.75;
      this.shakeMag *= Math.exp(-9.5 * dt);
    } else {
      this.shakeMag = 0;
    }

    if (this.phase === 'playing' && this.nitroActive) {
      sx += (Math.random() - 0.5) * 0.065;
      sy += (Math.random() - 0.5) * 0.05;
    }

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    if (Math.abs(this.camera.fov - this.camFov) > 0.04) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.camLook);
    this.camRoll += (desiredRoll - this.camRoll) * dampAlpha(11, dt);
    if (this.camRoll > 0.0001 || this.camRoll < -0.0001) {
      this.camera.rotateZ(this.camRoll);
    }
  }

  private updateScreenFx(dt: number): void {
    const isPlaying = this.phase === 'playing';
    const isNitro = isPlaying && this.nitroActive;

    // Smooth nitro cyan edge vignette
    const targetVig = isNitro ? 0.24 : 0;
    this.vignetteOpacity += (targetVig - this.vignetteOpacity) * dampAlpha(10, dt);
    if (this.vignetteOpacity > 0.004) {
      this.vignetteMat.uniforms.uOpacity.value = this.vignetteOpacity;
      this.vignetteMesh.visible = true;
    } else if (this.vignetteMesh.visible) {
      this.vignetteOpacity = 0;
      this.vignetteMesh.visible = false;
    }

    if (!isPlaying) {
      if (this.speedLinesMesh.visible) {
        this.speedLinesMesh.visible = false;
        this.speedLinesGeo.setDrawRange(0, 0);
      }
      return;
    }

    const speedKmh = this.speed * KMH_PER_MS;
    const rawInt = (speedKmh - 210) / 140;
    const intensity = isNitro ? 1.0 : rawInt > 0.62 ? 0.62 : rawInt < 0 ? 0 : rawInt;
    if (intensity <= 0.02) {
      if (this.speedLinesMesh.visible) {
        this.speedLinesMesh.visible = false;
        this.speedLinesGeo.setDrawRange(0, 0);
      }
      return;
    }

    const lines = this.speedLines;
    const posArr = this.speedLinesPosAttr.array as Float32Array;
    const colArr = this.speedLinesColAttr.array as Uint8Array;
    const speedFactor = dt * (0.7 + intensity * 1.5);
    const lenFactor = 0.5 + intensity * 0.8;
    const cy = 0.12; // matches screen y = 0.44 in NDC
    const scaleX = this.fxScaleX;
    const scaleY = this.fxScaleY;
    const pxToNdcY = 2 / this.viewHeight;
    const pxToNdcX = 2 / this.viewWidth;
    const widthScale = isNitro ? 1.25 : 0.85;
    const alphaScale = isNitro ? 148 : 72;

    let drawn = 0;
    for (let i = 0; i < SPEED_LINE_COUNT; i++) {
      const l = lines[i];
      l.dist += l.speed * speedFactor;
      if (l.dist > 1.25) {
        l.dist = 0.25 + Math.random() * 0.18;
        const angle = Math.random() * TWO_PI;
        l.cos = Math.cos(angle);
        l.sin = Math.sin(angle);
      }
      const clamped = l.dist < 1 ? l.dist : 1;
      const weight = Math.sin(clamped * Math.PI) * intensity;
      if (weight <= 0.04) continue;

      const r0 = l.dist > 0.34 ? l.dist : 0.34;
      const r1 = r0 + l.len * lenFactor;

      const dx = l.cos * scaleX;
      const dy = l.sin * scaleY;
      const x0 = dx * r0;
      const y0 = cy + dy * r0;
      const x1 = dx * r1;
      const y1 = cy + dy * r1;

      const hw = l.width * widthScale;
      const nx = -l.sin * hw * pxToNdcX;
      const ny = l.cos * hw * pxToNdcY;

      const po = drawn * 6;
      posArr[po] = x0;
      posArr[po + 1] = y0;
      posArr[po + 2] = x1 + nx;
      posArr[po + 3] = y1 + ny;
      posArr[po + 4] = x1 - nx;
      posArr[po + 5] = y1 - ny;

      const useCyan = isNitro && l.cyan;
      const cr = useCyan ? 80 : 255;
      const cg = useCyan ? 232 : 248;
      const cb = useCyan ? 255 : 232;
      let ca = (weight * alphaScale) | 0;
      if (ca > 255) ca = 255;

      const co = drawn * 12;
      colArr[co] = cr;
      colArr[co + 1] = cg;
      colArr[co + 2] = cb;
      colArr[co + 3] = 0;
      colArr[co + 4] = cr;
      colArr[co + 5] = cg;
      colArr[co + 6] = cb;
      colArr[co + 7] = ca;
      colArr[co + 8] = cr;
      colArr[co + 9] = cg;
      colArr[co + 10] = cb;
      colArr[co + 11] = ca;
      drawn++;
    }

    if (drawn === 0) {
      if (this.speedLinesMesh.visible) {
        this.speedLinesMesh.visible = false;
        this.speedLinesGeo.setDrawRange(0, 0);
      }
      return;
    }

    this.speedLinesGeo.setDrawRange(0, drawn * 3);
    this.speedLinesPosAttr.clearUpdateRanges();
    this.speedLinesPosAttr.addUpdateRange(0, drawn * 6);
    this.speedLinesPosAttr.needsUpdate = true;
    this.speedLinesColAttr.clearUpdateRanges();
    this.speedLinesColAttr.addUpdateRange(0, drawn * 12);
    this.speedLinesColAttr.needsUpdate = true;
    this.speedLinesMesh.visible = true;
  }

  private syncHudState(): void {
    const cap = this.currentSpec.perf.nitroCapacity;
    const s = this.hudState;
    const diff = Math.floor(this.distance * INV_DIST_MAX * 9) + 1;
    s.phase = this.phase;
    s.score = Math.floor(this.score);
    s.distance = Math.floor(this.distance);
    s.coinsRun = this.coinsRun;
    s.speedKmh = Math.round(this.speed * KMH_PER_MS);
    s.topSpeedKmh = this.topSpeedKmh;
    s.gear = this.gear;
    s.rpmNorm = this.rpmNorm;
    s.nitro = Math.round((this.nitro / cap) * 100);
    s.nitroActive = this.nitroActive;
    s.braking = this.input.down && this.phase === 'playing';
    s.combo = this.combo;
    s.comboTimerNorm = this.combo > 1 ? Math.max(0, this.comboTimer * INV_COMBO_DUR) : 0;
    s.nearMisses = this.nearMisses;
    s.isNewBest = this.score > this.bestScoreRef && this.bestScoreRef > 0;
    s.difficulty = diff > 10 ? 10 : diff < 1 ? 1 : diff;
    s.callout = this.latestCallout;
    s.crashFlashId = this.crashFlashId;
    s.scrapeFlashId = this.scrapeFlashId;
    s.swipeFeedbackDir = this.swipeFeedbackDir;
    s.swipeFeedbackSeq = this.swipeFeedbackSeq;
  }

  private flushHud(): void {
    this.syncHudState();
    const listeners = this.hudListeners;
    for (let i = 0; i < listeners.length; i++) {
      listeners[i](this.hudState);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoop();
    if (this.resizeTimer !== null) {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.handleContextRestored
    );
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.sound.dispose();

    this.playerRigCache.forEach((rig) => rig.dispose());
    this.playerRigCache.clear();
    this.trafficRenderer?.dispose();

    this.envTargetCache.forEach((rt) => rt.dispose());
    this.envTargetCache.clear();
    this.pmrem?.dispose();

    for (let i = 0; i < this.staticInsts.length; i++) this.staticInsts[i].dispose();
    this.coinInst?.dispose();
    this.glowMesh?.dispose();
    this.smokeMesh?.dispose();

    for (let i = 0; i < this.disposableGeos.length; i++) this.disposableGeos[i].dispose();
    for (let i = 0; i < this.disposableMats.length; i++) this.disposableMats[i].dispose();
    this.roadMap?.dispose();
    this.roadRoughMap?.dispose();
    this.barrierMap?.dispose();
    this.signAtlas?.dispose();
    this.cliffTex?.dispose();
    this.shadowTex?.dispose();
    this.headlightTex?.dispose();

    this.hudListeners.length = 0;
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
