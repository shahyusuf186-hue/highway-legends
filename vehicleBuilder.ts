import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CarSpec } from './types';
import {
  createBusSideAtlas,
  createTruckRearTexture,
  createTruckSideAtlas,
} from './textures';

export interface ScrollUniform {
  value: number;
}

export interface PlayerCarRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  nitroFlames: THREE.Group;
  flamePairs: [THREE.Group, THREE.Group];
  headlightCones: THREE.MeshBasicMaterial;
  coneMesh: THREE.Mesh;
  underglowMat: THREE.MeshBasicMaterial;
  underglowMesh: THREE.Mesh;
  frontOnlyMeshes: THREE.Mesh[];
  envMaterials: THREE.MeshStandardMaterial[];
  syncWheels: (spinRad: number, steerRad: number) => void;
  setBrakeIntensity: (intensity: number) => void;
  setFrontVisible: (visible: boolean) => void;
  dispose: () => void;
}

export type TrafficKind = 'sedan' | 'coupe' | 'suv' | 'truck' | 'bus';
export const TRAFFIC_KIND_INDEX: Record<TrafficKind, number> = {
  sedan: 0,
  coupe: 1,
  suv: 2,
  truck: 3,
  bus: 4,
};

export interface TrafficEntity {
  kind: TrafficKind;
  kindIdx: number;
  variantIndex: number;
  livery: number;
  isTaxi: boolean;
  colorR: number;
  colorG: number;
  colorB: number;
  accentR: number;
  accentG: number;
  accentB: number;
  halfWidth: number;
  halfLength: number;
  shadowWidth: number;
  shadowLength: number;
  active: boolean;
  lane: number;
  targetLane: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  desiredSpeed: number;
  braking: boolean;
  signalTimer: number;
  changingLane: boolean;
  laneChangeT: number;
  whooshed: boolean;
  nearMissed: boolean;
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _tmpCol = new THREE.Color();

/** Freeze a static child Object3D so Three.js skips redundant Matrix4.compose() every frame. */
export function freezeObject(obj: THREE.Object3D): void {
  obj.updateMatrix();
  obj.matrixAutoUpdate = false;
}

/** Paint a uniform linear RGB `color` attribute onto a BufferGeometry (sRGB hex converted via THREE.Color). */
export function applyVertexColor(geo: THREE.BufferGeometry, colorHex: string): THREE.BufferGeometry {
  _tmpCol.set(colorHex);
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  const r = _tmpCol.r;
  const g = _tmpCol.g;
  const b = _tmpCol.b;
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    arr[o] = r;
    arr[o + 1] = g;
    arr[o + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * Normalize (non-indexed, matched attributes) and merge BufferGeometries into one draw call.
 * Disposes all input geometries when `disposeInputs` is true.
 */
export function mergePartGeometries(
  inputs: THREE.BufferGeometry[],
  includeUv = false,
  disposeInputs = true,
  includeColor = false
): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = new Array(inputs.length);
  for (let i = 0; i < inputs.length; i++) {
    const src = inputs[i];
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    const vCount = g.attributes.position.count;
    if (includeUv && !g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vCount * 2), 2));
    }
    if (includeColor && !g.attributes.color) {
      const cols = new Float32Array(vCount * 3);
      cols.fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }
    for (const key in g.attributes) {
      if (
        key !== 'position' &&
        key !== 'normal' &&
        !(includeUv && key === 'uv') &&
        !(includeColor && key === 'color')
      ) {
        g.deleteAttribute(key);
      }
    }
    g.morphAttributes = {};
    normalized[i] = g;
    if (disposeInputs) {
      src.dispose();
    }
  }
  const merged = mergeGeometries(normalized, false);
  for (let i = 0; i < normalized.length; i++) {
    normalized[i].dispose();
  }
  if (!merged) {
    throw new Error('mergePartGeometries: failed to merge compatible geometries.');
  }
  merged.computeBoundingSphere();
  return merged;
}

/** Utility that accumulates transformed geometries and bakes them into a single merged buffer. */
export class GeometryBatch {
  private parts: THREE.BufferGeometry[] = [];
  private hasColor = false;

  public add(
    geo: THREE.BufferGeometry,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    cloneSource = false
  ): this {
    const g = cloneSource ? geo.clone() : geo;
    if (
      px !== 0 ||
      py !== 0 ||
      pz !== 0 ||
      rx !== 0 ||
      ry !== 0 ||
      rz !== 0 ||
      sx !== 1 ||
      sy !== 1 ||
      sz !== 1
    ) {
      _pos.set(px, py, pz);
      _euler.set(rx, ry, rz);
      _quat.setFromEuler(_euler);
      _scale.set(sx, sy, sz);
      _mat4.compose(_pos, _quat, _scale);
      g.applyMatrix4(_mat4);
    }
    this.parts.push(g);
    return this;
  }

  public addColored(
    geo: THREE.BufferGeometry,
    colorHex: string,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    cloneSource = false
  ): this {
    this.hasColor = true;
    const g = cloneSource ? geo.clone() : geo;
    applyVertexColor(g, colorHex);
    return this.add(g, px, py, pz, rx, ry, rz, sx, sy, sz, false);
  }

  public addBox(
    w: number,
    h: number,
    d: number,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0
  ): this {
    return this.add(new THREE.BoxGeometry(w, h, d), px, py, pz, rx, ry, rz);
  }

  public addColoredBox(
    w: number,
    h: number,
    d: number,
    colorHex: string,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0
  ): this {
    return this.addColored(new THREE.BoxGeometry(w, h, d), colorHex, px, py, pz, rx, ry, rz);
  }

  public bake(includeUv = false, includeColor = this.hasColor): THREE.BufferGeometry | null {
    if (this.parts.length === 0) return null;
    const result = mergePartGeometries(this.parts, includeUv, true, includeColor);
    this.parts.length = 0;
    this.hasColor = false;
    return result;
  }
}

/**
 * Scroll an InstancedMesh along +Z entirely in the vertex shader with modulo wrapping.
 * Eliminates all per-frame `gl.bufferSubData` calls & Mali/Adreno buffer ghosting for static scenery.
 */
export function applyGpuPropScroll(
  mat: THREE.Material,
  scrollUniform: ScrollUniform,
  minZ: number,
  span: number
): void {
  const minStr = minZ.toFixed(1);
  const spanStr = span.toFixed(1);
  mat.customProgramCacheKey = () => `hl-scroll-${minStr}-${spanStr}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPropScroll = scrollUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uPropScroll;')
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mat4 hlInst = instanceMatrix;
  hlInst[3][2] = mod( hlInst[3][2] + uPropScroll - (${minStr}), ${spanStr} ) + (${minStr});
  mvPosition = hlInst * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  vec4 worldPosition = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    worldPosition = hlInst * worldPosition;
  #endif
  worldPosition = modelMatrix * worldPosition;
#endif`
      );
  };
}

/**
 * Select row `aLivery` (0..3) from a 4-row vertical power-of-two texture atlas per instance.
 * Optionally combines with GPU Z-scrolling (used for overhead gantry signs).
 */
export function applyAtlasLiveryShader(
  mat: THREE.Material,
  scrollConfig?: { uniform: ScrollUniform; minZ: number; span: number }
): void {
  const key = scrollConfig
    ? `hl-atlas-scroll-${scrollConfig.minZ.toFixed(1)}-${scrollConfig.span.toFixed(1)}`
    : 'hl-atlas';
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    let commonDecl = 'attribute float aLivery;';
    if (scrollConfig) {
      shader.uniforms.uPropScroll = scrollConfig.uniform;
      commonDecl += '\nuniform float uPropScroll;';
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${commonDecl}`)
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv.y = (0.015 + vMapUv.y * 0.97) * 0.25 + (0.75 - aLivery * 0.25);
#endif
#ifdef USE_EMISSIVEMAP
  vEmissiveMapUv.y = (0.015 + vEmissiveMapUv.y * 0.97) * 0.25 + (0.75 - aLivery * 0.25);
#endif`
      );

    if (scrollConfig) {
      const minStr = scrollConfig.minZ.toFixed(1);
      const spanStr = scrollConfig.span.toFixed(1);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <project_vertex>',
          `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mat4 hlInst = instanceMatrix;
  hlInst[3][2] = mod( hlInst[3][2] + uPropScroll - (${minStr}), ${spanStr} ) + (${minStr});
  mvPosition = hlInst * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  vec4 worldPosition = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    worldPosition = hlInst * worldPosition;
  #endif
  worldPosition = modelMatrix * worldPosition;
#endif`
        );
    }
  };
}

function makeExtrudedProfile(
  points: Array<[number, number]>,
  width: number,
  bevelSize = 0.08,
  bevelThickness = 0.09,
  bevelSegments = 3
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const innerW = Math.max(0.1, width - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: true,
    bevelSegments,
    steps: 1,
    bevelSize,
    bevelThickness,
  });
  geo.translate(0, 0, -innerW / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Write T(px,py,pz) * Ry(yaw) * Rx(pitch) * S(sx,sy,sz) directly into a column-major Float32Array. */
export function writeYXZMatrix(
  arr: Float32Array,
  offset: number,
  px: number,
  py: number,
  pz: number,
  yaw: number,
  pitch: number,
  sx: number,
  sy: number,
  sz: number
): void {
  const cy = Math.cos(yaw);
  const syaw = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sp = Math.sin(pitch);

  arr[offset] = cy * sx;
  arr[offset + 1] = 0;
  arr[offset + 2] = -syaw * sx;
  arr[offset + 3] = 0;

  arr[offset + 4] = syaw * sp * sy;
  arr[offset + 5] = cx * sy;
  arr[offset + 6] = cy * sp * sy;
  arr[offset + 7] = 0;

  arr[offset + 8] = syaw * cx * sz;
  arr[offset + 9] = -sp * sz;
  arr[offset + 10] = cy * cx * sz;
  arr[offset + 11] = 0;

  arr[offset + 12] = px;
  arr[offset + 13] = py;
  arr[offset + 14] = pz;
  arr[offset + 15] = 1;
}

const WHEEL_REF_R = 0.36;
const WHEEL_REF_W = 0.32;
const WHEEL_SPECS = [
  { x: -0.98, y: 0.35, z: -1.42, sx: 0.3 / WHEEL_REF_W, sy: 0.35 / WHEEL_REF_R, front: true, right: false },
  { x: 0.98, y: 0.35, z: -1.42, sx: 0.3 / WHEEL_REF_W, sy: 0.35 / WHEEL_REF_R, front: true, right: true },
  { x: -1.0, y: 0.38, z: 1.4, sx: 0.36 / WHEEL_REF_W, sy: 0.38 / WHEEL_REF_R, front: false, right: false },
  { x: 1.0, y: 0.38, z: 1.4, sx: 0.36 / WHEEL_REF_W, sy: 0.38 / WHEEL_REF_R, front: false, right: true },
] as const;

export function buildPlayerCar(
  spec: CarSpec,
  shadowTex: THREE.Texture,
  headlightTex: THREE.Texture,
  envMap: THREE.Texture | null,
  isMobile = false,
  isLowEndMobile = false
): PlayerCarRig {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableInsts: THREE.InstancedMesh[] = [];
  const envMaterials: THREE.MeshStandardMaterial[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackEnvMat = <T extends THREE.MeshStandardMaterial>(m: T): T => {
    m.envMap = envMap;
    disposableMats.push(m);
    envMaterials.push(m);
    return m;
  };

  // Preserve clearcoat MeshPhysicalMaterial on desktop & standard mobile; crisp metallic Standard on low-end
  const paintMat = trackEnvMat(
    isLowEndMobile
      ? new THREE.MeshStandardMaterial({
          color: spec.primaryColor,
          metalness: spec.style === 'hyper' ? 0.65 : 0.52,
          roughness: spec.style === 'hyper' ? 0.24 : 0.14,
          envMapIntensity: 1.55,
        })
      : new THREE.MeshPhysicalMaterial({
          color: spec.primaryColor,
          metalness: spec.style === 'hyper' ? 0.62 : 0.48,
          roughness: spec.style === 'hyper' ? 0.32 : 0.2,
          clearcoat: spec.style === 'hyper' ? 0.55 : 1.0,
          clearcoatRoughness: 0.06,
          reflectivity: 1.0,
          envMapIntensity: 1.35,
        })
  );

  const carbonMat = trackEnvMat(
    new THREE.MeshStandardMaterial({
      color: spec.secondaryColor,
      metalness: 0.35,
      roughness: 0.42,
      envMapIntensity: 0.9,
    })
  );

  // Smooth dark tinted glass looks identical with MeshStandardMaterial (avoids second clearcoat shader)
  const glassMat = trackEnvMat(
    new THREE.MeshStandardMaterial({
      color: '#0e1726',
      metalness: 0.25,
      roughness: 0.05,
      envMapIntensity: 1.9,
    })
  );

  const rimMat = trackEnvMat(
    new THREE.MeshStandardMaterial({
      color: spec.rimColor,
      metalness: 0.88,
      roughness: 0.18,
      envMapIntensity: 1.2,
    })
  );

  const tireMat = trackMat(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
    })
  );

  const caliperMat = trackMat(
    new THREE.MeshLambertMaterial({
      color: spec.caliperColor,
    })
  );

  const accentMat = trackEnvMat(
    new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: spec.accentColor,
      emissiveIntensity: 0.35,
      metalness: 0.35,
      roughness: 0.28,
    })
  );

  const chromeMat = trackEnvMat(
    new THREE.MeshStandardMaterial({
      color: '#dce2ea',
      metalness: 0.94,
      roughness: 0.12,
      envMapIntensity: 1.35,
    })
  );

  // Emissive LED lenses use MeshBasicMaterial (HDR linear color -> ACES tone-mapped, zero PBR cost)
  const hlColor = new THREE.Color('#fff6de').multiplyScalar(2.4);
  const headlightMat = trackMat(new THREE.MeshBasicMaterial({ color: hlColor }));

  const brakeBase = new THREE.Color('#ff1624');
  const brR = brakeBase.r;
  const brG = brakeBase.g;
  const brB = brakeBase.b;
  const brakeMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(brR * 2.1, brG * 2.1, brB * 2.1),
    })
  );

  const paintBatch = new GeometryBatch();
  const carbonBatch = new GeometryBatch();
  const stripeBatch = new GeometryBatch();
  const hlBatch = new GeometryBatch();
  const brakeBatch = new GeometryBatch();
  const chromeBatch = new GeometryBatch();

  const isViper = spec.style === 'viper';
  const isLmp = spec.style === 'lmp';
  const isHyper = spec.style === 'hyper';
  const isCoupe = spec.style === 'coupe';
  const bodyBevel = isLowEndMobile ? 2 : 3;

  const bodyProfile: Array<[number, number]> = isLmp
    ? [
        [-2.36, 0.24],
        [-2.22, 0.44],
        [-1.62, 0.62],
        [-0.9, 0.68],
        [0.45, 0.72],
        [1.55, 0.78],
        [2.26, 0.74],
        [2.32, 0.32],
        [1.95, 0.22],
        [-2.05, 0.2],
      ]
    : isViper
      ? [
          [-2.35, 0.26],
          [-2.24, 0.5],
          [-1.55, 0.69],
          [-0.4, 0.76],
          [0.95, 0.78],
          [1.85, 0.82],
          [2.22, 0.74],
          [2.28, 0.34],
          [1.92, 0.23],
          [-2.05, 0.22],
        ]
      : isCoupe
        ? [
            [-2.28, 0.26],
            [-2.18, 0.54],
            [-1.48, 0.74],
            [-0.5, 0.78],
            [0.95, 0.82],
            [1.9, 0.84],
            [2.22, 0.76],
            [2.26, 0.36],
            [1.9, 0.24],
            [-1.98, 0.22],
          ]
        : [
            [-2.32, 0.24],
            [-2.18, 0.48],
            [-1.5, 0.67],
            [-0.65, 0.73],
            [0.85, 0.79],
            [1.85, 0.82],
            [2.25, 0.75],
            [2.28, 0.34],
            [1.9, 0.22],
            [-2.0, 0.2],
          ];

  paintBatch.add(makeExtrudedProfile(bodyProfile, 1.88, 0.06, 0.1, bodyBevel));

  const haunchProfile: Array<[number, number]> = [
    [-2.08, 0.28],
    [-1.75, 0.68],
    [-1.08, 0.72],
    [-0.5, 0.62],
    [0.55, 0.64],
    [1.18, 0.84],
    [1.92, 0.83],
    [2.16, 0.58],
    [2.05, 0.28],
  ];
  const haunchGeo = makeExtrudedProfile(haunchProfile, 0.3, 0.04, 0.06, 2);
  paintBatch.add(haunchGeo, -0.92, 0, 0, 0, 0, 0, 1, 1, 1, true);
  paintBatch.add(haunchGeo, 0.92, 0, 0, 0, 0, 0, 1, 1, 1, false);

  carbonBatch.addBox(2.14, 0.11, 3.1, 0, 0.21, 0.02);
  carbonBatch.addBox(0.12, 0.28, 0.92, -1.02, 0.54, 0.45);
  carbonBatch.addBox(0.12, 0.28, 0.92, 1.02, 0.54, 0.45);

  const cabinProfile: Array<[number, number]> = isViper
    ? [
        [-0.78, 0.72],
        [-0.08, 1.15],
        [0.88, 1.14],
        [1.68, 0.79],
      ]
    : isLmp
      ? [
          [-1.18, 0.66],
          [-0.45, 1.11],
          [0.48, 1.09],
          [1.45, 0.74],
        ]
      : isCoupe
        ? [
            [-1.12, 0.74],
            [-0.42, 1.2],
            [0.65, 1.19],
            [1.65, 0.8],
          ]
        : [
            [-1.24, 0.69],
            [-0.48, 1.14],
            [0.52, 1.13],
            [1.56, 0.78],
          ];

  const cabinWidth = isLmp ? 1.22 : 1.44;
  const cabin = new THREE.Mesh(
    trackGeo(makeExtrudedProfile(cabinProfile, cabinWidth, 0.05, 0.14, bodyBevel)),
    glassMat
  );
  cabin.castShadow = true;
  freezeObject(cabin);
  bodyGroup.add(cabin);

  const roofY = isCoupe ? 1.25 : isLmp ? 1.16 : isViper ? 1.2 : 1.19;
  const roofTarget = isCoupe || isViper ? paintBatch : carbonBatch;
  roofTarget.addBox(cabinWidth - 0.2, 0.055, isViper ? 0.92 : 0.94, 0, roofY, isViper ? 0.4 : 0.04);

  if (spec.stripeColor) {
    for (const sx of [-0.16, 0.16]) {
      stripeBatch.addBox(
        0.18,
        0.018,
        1.02,
        sx,
        isCoupe ? 0.79 : isLmp ? 0.72 : 0.77,
        isViper ? -1.28 : -1.42,
        isLmp ? -0.18 : -0.15,
        0,
        0
      );
      stripeBatch.addBox(0.16, 0.014, isViper ? 0.88 : 0.9, sx, roofY + 0.032, isViper ? 0.4 : 0.04);
      stripeBatch.addBox(
        0.18,
        0.018,
        0.56,
        sx,
        isCoupe ? 0.905 : isLmp ? 0.845 : 0.885,
        1.82
      );
    }
  }

  if (isHyper || isLmp) {
    carbonBatch.addBox(0.32, 0.12, 0.58, 0, roofY + 0.075, 0.16);
    if (isLmp) {
      carbonBatch.addBox(0.055, 0.36, 1.38, 0, 1.11, 1.38);
    }
  }

  if (!isViper && !isCoupe) {
    for (let i = 0; i < 4; i++) {
      carbonBatch.addBox(
        0.88 - i * 0.06,
        0.032,
        0.09,
        0,
        1.07 - i * 0.068,
        0.92 + i * 0.21,
        0.22,
        0,
        0
      );
    }
  }

  carbonBatch.addBox(2.14, 0.06, 0.44, 0, 0.2, -2.35);
  carbonBatch.addBox(1.5, 0.19, 0.16, 0, 0.34, -2.37);

  const frontAccent = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.94, 0.026, 0.045)),
    accentMat
  );
  frontAccent.position.set(0, 0.22, -2.56);
  freezeObject(frontAccent);
  bodyGroup.add(frontAccent);

  for (const sx of [-0.72, 0.72]) {
    hlBatch.addBox(
      0.48,
      0.08,
      0.28,
      sx,
      isCoupe ? 0.65 : isLmp ? 0.56 : 0.6,
      -2.14,
      -0.28,
      sx < 0 ? 0.26 : -0.26,
      0
    );
  }

  carbonBatch.addBox(0.24, 0.09, 0.18, -0.96, 0.9, -0.58, 0, 0.2, 0);
  carbonBatch.addBox(0.24, 0.09, 0.18, 0.96, 0.9, -0.58, 0, -0.2, 0);
  carbonBatch.addBox(1.94, 0.36, 0.14, 0, 0.59, 2.31);

  if (isLmp || isCoupe) {
    brakeBatch.addBox(1.9, 0.082, 0.085, 0, 0.67, 2.37);
  } else {
    brakeBatch.addBox(0.6, 0.1, 0.09, -0.62, 0.67, 2.37);
    brakeBatch.addBox(0.6, 0.1, 0.09, 0.62, 0.67, 2.37);
    if (isHyper) {
      brakeBatch.addBox(0.7, 0.045, 0.08, 0, 0.67, 2.36);
    }
  }

  carbonBatch.addBox(2.0, 0.23, 0.28, 0, 0.29, 2.29);
  for (const sx of [-0.72, -0.36, 0, 0.36, 0.72]) {
    carbonBatch.addBox(0.042, 0.21, 0.34, sx, 0.28, 2.32);
  }

  const exhaustXs: [number, number] = isHyper || isLmp ? [-0.28, 0.28] : [-0.56, 0.56];
  const exhaustY = isHyper ? 0.49 : 0.34;
  for (let i = 0; i < 2; i++) {
    const pipeGeo = new THREE.CylinderGeometry(0.072, 0.082, 0.24, isMobile ? 8 : 12);
    pipeGeo.rotateX(Math.PI / 2);
    chromeBatch.add(pipeGeo, exhaustXs[i], exhaustY, 2.35);
  }

  if (isCoupe) {
    carbonBatch.addBox(1.94, 0.1, 0.26, 0, 0.92, 2.15, 0.28, 0, 0);
  } else {
    const wingY = isLmp ? 1.24 : isViper ? 1.18 : isHyper ? 1.15 : 1.06;
    const wingW = isLmp ? 2.14 : isViper ? 2.08 : 1.98;
    const wingZ = isLmp ? 2.16 : 2.1;
    carbonBatch.addBox(wingW, 0.055, isLmp ? 0.38 : 0.3, 0, wingY, wingZ, 0.12, 0, 0);

    const plateTarget = spec.style === 'wedge' ? paintBatch : carbonBatch;
    plateTarget.addBox(0.05, 0.22, 0.42, -wingW / 2, wingY - 0.04, wingZ + 0.02);
    plateTarget.addBox(0.05, 0.22, 0.42, wingW / 2, wingY - 0.04, wingZ + 0.02);

    const strutH = wingY - 0.8;
    carbonBatch.addBox(0.06, strutH, 0.18, -0.52, 0.8 + strutH / 2, wingZ - 0.02);
    carbonBatch.addBox(0.06, strutH, 0.18, 0.52, 0.8 + strutH / 2, wingZ - 0.02);
  }

  const addMerged = (
    batch: GeometryBatch,
    mat: THREE.Material,
    castShadow = false
  ): THREE.Mesh | null => {
    const geo = batch.bake(false);
    if (!geo) return null;
    trackGeo(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    freezeObject(mesh);
    bodyGroup.add(mesh);
    return mesh;
  };

  addMerged(paintBatch, paintMat, true);
  addMerged(carbonBatch, carbonMat, true);
  if (spec.stripeColor) {
    const stripeMat = trackEnvMat(
      new THREE.MeshStandardMaterial({
        color: spec.stripeColor,
        roughness: 0.24,
        metalness: 0.2,
      })
    );
    addMerged(stripeBatch, stripeMat, false);
  }
  const hlMesh = addMerged(hlBatch, headlightMat, false)!;
  addMerged(brakeBatch, brakeMat, false);
  addMerged(chromeBatch, chromeMat, false);

  const frontOnlyMeshes: THREE.Mesh[] = [frontAccent, hlMesh];

  // 4 detailed spinning/steering wheels collapsed from 16 draws -> 3 InstancedMeshes!
  const tireSegs = isMobile ? 16 : 20;
  const tireBatch = new GeometryBatch();
  const tireCyl = new THREE.CylinderGeometry(WHEEL_REF_R, WHEEL_REF_R, WHEEL_REF_W, tireSegs);
  tireCyl.rotateZ(Math.PI / 2);
  tireBatch.addColored(tireCyl, '#191b1f');
  const hubCyl = new THREE.CylinderGeometry(
    WHEEL_REF_R * 0.68,
    WHEEL_REF_R * 0.68,
    WHEEL_REF_W + 0.015,
    isMobile ? 12 : 16
  );
  hubCyl.rotateZ(Math.PI / 2);
  tireBatch.addColored(hubCyl, spec.secondaryColor);
  const wheelTireGeo = trackGeo(tireBatch.bake(false, true)!);

  const rimBatch = new GeometryBatch();
  const lipGeo = new THREE.TorusGeometry(
    WHEEL_REF_R * 0.67,
    WHEEL_REF_R * 0.055,
    isMobile ? 6 : 8,
    isMobile ? 14 : 18
  );
  lipGeo.rotateY(Math.PI / 2);
  rimBatch.add(lipGeo, -WHEEL_REF_W * 0.46, 0, 0);
  for (let i = 0; i < 5; i++) {
    rimBatch.addBox(
      0.035,
      WHEEL_REF_R * 1.24,
      WHEEL_REF_R * 0.14,
      -WHEEL_REF_W * 0.44,
      0,
      0,
      (i / 5) * Math.PI,
      0,
      0
    );
  }
  const capGeo = new THREE.CylinderGeometry(WHEEL_REF_R * 0.17, WHEEL_REF_R * 0.17, 0.05, 8);
  capGeo.rotateZ(Math.PI / 2);
  rimBatch.add(capGeo, -WHEEL_REF_W * 0.46, 0, 0);
  const wheelRimGeo = trackGeo(rimBatch.bake(false)!);

  const caliperGeo = trackGeo(
    new THREE.BoxGeometry(0.08, WHEEL_REF_R * 0.44, WHEEL_REF_R * 0.28)
  );
  caliperGeo.translate(-WHEEL_REF_W * 0.34, WHEEL_REF_R * 0.16, WHEEL_REF_R * 0.26);

  // Share a single instanceMatrix attribute between the 4 tires and 4 alloy rims (1 GPU upload!)
  const sharedSpinMatrix = new THREE.InstancedBufferAttribute(new Float32Array(4 * 16), 16);
  sharedSpinMatrix.setUsage(THREE.DynamicDrawUsage);
  const wheelTireInst = new THREE.InstancedMesh(wheelTireGeo, tireMat, 4);
  const wheelRimInst = new THREE.InstancedMesh(wheelRimGeo, rimMat, 4);
  wheelTireInst.instanceMatrix = sharedSpinMatrix;
  wheelRimInst.instanceMatrix = sharedSpinMatrix;

  const wheelCaliperInst = new THREE.InstancedMesh(caliperGeo, caliperMat, 4);
  wheelCaliperInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  for (const inst of [wheelTireInst, wheelRimInst, wheelCaliperInst]) {
    inst.frustumCulled = false;
    freezeObject(inst);
    group.add(inst);
    disposableInsts.push(inst);
  }

  const spinArr = sharedSpinMatrix.array as Float32Array;
  const calArr = wheelCaliperInst.instanceMatrix.array as Float32Array;
  let lastSteerRad = 999;

  // Initialize static rear calipers once
  for (let i = 0; i < 4; i++) {
    const ws = WHEEL_SPECS[i];
    const baseYaw = ws.right ? Math.PI : 0;
    writeYXZMatrix(calArr, i * 16, ws.x, ws.y, ws.z, baseYaw, 0, ws.sx, ws.sy, ws.sy);
    writeYXZMatrix(spinArr, i * 16, ws.x, ws.y, ws.z, baseYaw, 0, ws.sx, ws.sy, ws.sy);
  }
  sharedSpinMatrix.needsUpdate = true;
  wheelCaliperInst.instanceMatrix.needsUpdate = true;

  const syncWheels = (spinRad: number, steerRad: number) => {
    const steerChanged = Math.abs(steerRad - lastSteerRad) > 0.001;
    if (steerChanged) lastSteerRad = steerRad;
    for (let i = 0; i < 4; i++) {
      const ws = WHEEL_SPECS[i];
      const yaw = (ws.right ? Math.PI : 0) + (ws.front ? steerRad : 0);
      const pitch = ws.right ? spinRad : -spinRad;
      writeYXZMatrix(spinArr, i * 16, ws.x, ws.y, ws.z, yaw, pitch, ws.sx, ws.sy, ws.sy);
      if (steerChanged && ws.front) {
        writeYXZMatrix(calArr, i * 16, ws.x, ws.y, ws.z, yaw, 0, ws.sx, ws.sy, ws.sy);
      }
    }
    sharedSpinMatrix.needsUpdate = true;
    if (steerChanged) {
      wheelCaliperInst.instanceMatrix.clearUpdateRanges();
      wheelCaliperInst.instanceMatrix.addUpdateRange(0, 32);
      wheelCaliperInst.instanceMatrix.needsUpdate = true;
    }
  };

  // Animated twin nitro flame cones
  const nitroFlames = new THREE.Group();
  const outerFlameGeo = trackGeo(new THREE.ConeGeometry(0.14, 1.75, isMobile ? 8 : 10, 1, true));
  outerFlameGeo.rotateX(Math.PI / 2);
  outerFlameGeo.translate(0, 0, 0.88);
  const innerFlameGeo = trackGeo(new THREE.ConeGeometry(0.08, 1.05, isMobile ? 6 : 8));
  innerFlameGeo.rotateX(Math.PI / 2);
  innerFlameGeo.translate(0, 0, 0.52);

  const outerFlameMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#00d8ff',
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const innerFlameMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );

  const pairs: THREE.Group[] = [];
  for (let i = 0; i < 2; i++) {
    const pair = new THREE.Group();
    pair.position.set(exhaustXs[i], exhaustY, 2.41);
    const om = new THREE.Mesh(outerFlameGeo, outerFlameMat);
    const im = new THREE.Mesh(innerFlameGeo, innerFlameMat);
    freezeObject(om);
    freezeObject(im);
    pair.add(om);
    pair.add(im);
    nitroFlames.add(pair);
    pairs.push(pair);
  }
  nitroFlames.visible = false;
  freezeObject(nitroFlames);
  bodyGroup.add(nitroFlames);

  const underglowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#00d4ff',
      map: shadowTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const underglowMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(3.1, 5.4)),
    underglowMat
  );
  underglowMesh.rotation.x = -Math.PI / 2;
  underglowMesh.position.set(0, 0.032, 0.25);
  underglowMesh.visible = false;
  freezeObject(underglowMesh);
  group.add(underglowMesh);

  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    })
  );
  const shadow = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.75, 5.45)), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.025, 0);
  freezeObject(shadow);
  group.add(shadow);

  const headlightCones = trackMat(
    new THREE.MeshBasicMaterial({
      map: headlightTex,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const coneMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(6.8, 19)),
    headlightCones
  );
  coneMesh.rotation.x = -Math.PI / 2;
  coneMesh.position.set(0, 0.035, -11.4);
  freezeObject(coneMesh);
  group.add(coneMesh);

  let lastBrakeVal = 2.1;
  let lastFrontVis = true;

  return {
    group,
    bodyGroup,
    nitroFlames,
    flamePairs: [pairs[0], pairs[1]],
    headlightCones,
    coneMesh,
    underglowMat,
    underglowMesh,
    frontOnlyMeshes,
    envMaterials,
    syncWheels,
    setBrakeIntensity: (intensity: number) => {
      if (Math.abs(intensity - lastBrakeVal) < 0.008) return;
      lastBrakeVal = intensity;
      brakeMat.color.setRGB(brR * intensity, brG * intensity, brB * intensity);
    },
    setFrontVisible: (visible: boolean) => {
      if (visible === lastFrontVis) return;
      lastFrontVis = visible;
      frontAccent.visible = visible;
      hlMesh.visible = visible;
    },
    dispose: () => {
      for (let i = 0; i < disposableInsts.length; i++) disposableInsts[i].dispose();
      for (let i = 0; i < disposableGeos.length; i++) disposableGeos[i].dispose();
      for (let i = 0; i < disposableMats.length; i++) disposableMats[i].dispose();
    },
  };
}

// ============================================================================
// INSTANCED TRAFFIC RENDERER (all 27 traffic vehicles batched by kind)
// ============================================================================

const SEDAN_COLORS = [
  '#e5e8ec',
  '#b8c0cc',
  '#2f3d52',
  '#4e6b62',
  '#7c2936',
  '#c9b79c',
  '#3c424d',
  '#3e6ea3',
  '#e2b007', // classic taxi gold!
  '#9aa4b2',
] as const;

const SUV_COLORS = [
  '#f0f2f5',
  '#343c47',
  '#24435e',
  '#4f5e4d',
  '#7e4b3a',
  '#aeb6c2',
  '#8c2d38',
] as const;

const COUPE_COLORS = ['#f4c430', '#169c9d', '#d1d8e0', '#b8324a', '#2b59c3'] as const;

const TRUCK_LIVERIES: ReadonlyArray<readonly [string, string, string]> = [
  ['#f4f6f8', '#e65100', '#e65100'],
  ['#edf0f4', '#1565c0', '#1e40af'],
  ['#f2f4f7', '#0f766e', '#115e59'],
  ['#eef1f5', '#c62828', '#b91c1c'],
];

const BUS_LIVERIES: ReadonlyArray<readonly [string, string]> = [
  ['#f3f6fa', '#0284c7'],
  ['#f5f7fa', '#e11d48'],
  ['#f4f6f8', '#059669'],
  ['#f8f4e8', '#d97706'],
];

export const TRAFFIC_POOL_PLAN: ReadonlyArray<readonly [TrafficKind, number]> = [
  ['sedan', 10],
  ['coupe', 4],
  ['suv', 6],
  ['truck', 4],
  ['bus', 3],
];

const BRAKE_IDLE_COL = new THREE.Color('#e61924').multiplyScalar(1.05);
const BRAKE_LIT_COL = new THREE.Color('#ff1a24').multiplyScalar(3.2);
const BLINKER_COL = new THREE.Color('#ff9d00').multiplyScalar(3.6);
const HEADLIGHT_COL = new THREE.Color('#fff2c2').multiplyScalar(1.85);
const MARKER_COL = new THREE.Color('#ff9500').multiplyScalar(1.7);

function writeTrafficMatrix(arr: Float32Array, offset: number, x: number, z: number, yaw: number): void {
  if (yaw === 0) {
    arr[offset] = 1;
    arr[offset + 1] = 0;
    arr[offset + 2] = 0;
    arr[offset + 3] = 0;
    arr[offset + 4] = 0;
    arr[offset + 5] = 1;
    arr[offset + 6] = 0;
    arr[offset + 7] = 0;
    arr[offset + 8] = 0;
    arr[offset + 9] = 0;
    arr[offset + 10] = 1;
    arr[offset + 11] = 0;
  } else {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    arr[offset] = c;
    arr[offset + 1] = 0;
    arr[offset + 2] = -s;
    arr[offset + 3] = 0;
    arr[offset + 4] = 0;
    arr[offset + 5] = 1;
    arr[offset + 6] = 0;
    arr[offset + 7] = 0;
    arr[offset + 8] = s;
    arr[offset + 9] = 0;
    arr[offset + 10] = c;
    arr[offset + 11] = 0;
  }
  arr[offset + 12] = x;
  arr[offset + 13] = 0;
  arr[offset + 14] = z;
  arr[offset + 15] = 1;
}

function addWheelPairToTrimBatch(
  trimBatch: GeometryBatch,
  halfTrack: number,
  y: number,
  z: number,
  heavy: boolean,
  isMobile: boolean
): void {
  const tr = heavy ? 0.49 : 0.36;
  const tw = heavy ? 0.32 : 0.26;
  const hr = heavy ? 0.28 : 0.21;
  const hw = heavy ? 0.34 : 0.28;
  const tSegs = isMobile ? 10 : 12;
  const hSegs = isMobile ? 8 : 10;
  for (const sx of [-halfTrack, halfTrack]) {
    const tGeo = new THREE.CylinderGeometry(tr, tr, tw, tSegs);
    tGeo.rotateZ(Math.PI / 2);
    trimBatch.addColored(tGeo, '#1b1d22', sx, y, z);
    const hGeo = new THREE.CylinderGeometry(hr, hr, hw, hSegs);
    hGeo.rotateZ(Math.PI / 2);
    trimBatch.addColored(hGeo, '#c6cdd6', sx, y, z);
  }
}

export function createTrafficEntity(kind: TrafficKind, variantIndex: number): TrafficEntity {
  let colorHex = '#e5e8ec';
  let accentHex = '#ffffff';
  let livery = 0;
  let isTaxi = false;
  let halfWidth = 0.87;
  let halfLength = 2.0475;
  let visualLength = 4.55;

  if (kind === 'sedan') {
    const idx = variantIndex % SEDAN_COLORS.length;
    colorHex = SEDAN_COLORS[idx];
    isTaxi = idx === 8;
    visualLength = 4.55;
    halfWidth = 0.87;
    halfLength = visualLength * 0.45;
  } else if (kind === 'coupe') {
    colorHex = COUPE_COLORS[variantIndex % COUPE_COLORS.length];
    visualLength = 4.4;
    halfWidth = 0.87;
    halfLength = visualLength * 0.45;
  } else if (kind === 'suv') {
    colorHex = SUV_COLORS[variantIndex % SUV_COLORS.length];
    visualLength = 4.9;
    halfWidth = 0.95;
    halfLength = visualLength * 0.45;
  } else if (kind === 'truck') {
    livery = variantIndex % TRUCK_LIVERIES.length;
    colorHex = TRUCK_LIVERIES[livery][2];
    visualLength = 8.4;
    halfWidth = 1.15;
    halfLength = 3.92;
  } else {
    livery = variantIndex % BUS_LIVERIES.length;
    colorHex = BUS_LIVERIES[livery][0];
    accentHex = BUS_LIVERIES[livery][1];
    visualLength = 10.6;
    halfWidth = 1.18;
    halfLength = 5.02;
  }

  _tmpCol.set(colorHex);
  const colorR = _tmpCol.r;
  const colorG = _tmpCol.g;
  const colorB = _tmpCol.b;
  _tmpCol.set(accentHex);

  return {
    kind,
    kindIdx: TRAFFIC_KIND_INDEX[kind],
    variantIndex,
    livery,
    isTaxi,
    colorR,
    colorG,
    colorB,
    accentR: _tmpCol.r,
    accentG: _tmpCol.g,
    accentB: _tmpCol.b,
    halfWidth,
    halfLength,
    shadowWidth: halfWidth * 2.85,
    shadowLength: visualLength + 0.9,
    active: false,
    lane: 0,
    targetLane: 0,
    x: 0,
    z: 74,
    yaw: 0,
    speed: 25,
    desiredSpeed: 25,
    braking: false,
    signalTimer: 0,
    changingLane: false,
    laneChangeT: 0,
    whooshed: false,
    nearMissed: false,
  };
}

interface KindBatch {
  sharedMatrix: THREE.InstancedBufferAttribute;
  syncedMeshes: THREE.InstancedMesh[];
  primaryColorAttr: THREE.InstancedBufferAttribute;
  accentColorAttr: THREE.InstancedBufferAttribute | null;
  liveryAttr: THREE.InstancedBufferAttribute | null;
  brakeColorAttr: THREE.InstancedBufferAttribute;
  headlightInst: THREE.InstancedMesh;
  leftBlinkerInst: THREE.InstancedMesh;
  rightBlinkerInst: THREE.InstancedMesh;
  sparseGlassInst: THREE.InstancedMesh | null; // truck front-only windshield (hidden while ahead)
  count: number;
  hlCount: number;
  lbCount: number;
  rbCount: number;
  sgCount: number;
  prevCount: number;
  prevHlCount: number;
  prevLbCount: number;
  prevRbCount: number;
  prevSgCount: number;
}

export class TrafficInstancedRenderer {
  public readonly batches: KindBatch[] = [];
  public readonly shadowInst: THREE.InstancedMesh;
  public readonly taxiSignMesh: THREE.Mesh;
  public readonly textures: THREE.CanvasTexture[] = [];
  public readonly envMaterials: THREE.MeshStandardMaterial[] = [];

  private readonly allInsts: THREE.InstancedMesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private prevShadowCount = 0;

  constructor(
    scene: THREE.Scene,
    shadowTex: THREE.Texture,
    envMap: THREE.Texture | null,
    isMobile: boolean
  ) {
    const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const regMat = <T extends THREE.Material>(m: T): T => {
      this.materials.push(m);
      return m;
    };
    const regEnv = <T extends THREE.MeshStandardMaterial>(m: T): T => {
      m.envMap = envMap;
      this.materials.push(m);
      this.envMaterials.push(m);
      return m;
    };

    const busSideAtlas = createBusSideAtlas(BUS_LIVERIES, isMobile);
    const truckSideAtlas = createTruckSideAtlas(TRUCK_LIVERIES, isMobile);
    const truckRearTex = createTruckRearTexture('#eff2f6', isMobile);
    this.textures.push(busSideAtlas, truckSideAtlas, truckRearTex);

    const trimMat = regMat(new THREE.MeshLambertMaterial({ vertexColors: true }));
    const glassMat = regEnv(
      new THREE.MeshStandardMaterial({
        color: '#131d2c',
        metalness: 0.35,
        roughness: 0.12,
        envMapIntensity: 1.45,
      })
    );
    const brakeMat = regMat(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    const headlightMat = regMat(new THREE.MeshBasicMaterial({ color: HEADLIGHT_COL }));
    const blinkerMat = regMat(new THREE.MeshBasicMaterial({ color: BLINKER_COL }));
    const markerMat = regMat(new THREE.MeshBasicMaterial({ color: MARKER_COL }));

    const sedanPaintMat = regEnv(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        metalness: 0.38,
        roughness: 0.2,
        envMapIntensity: 1.35,
      })
    );
    const coupePaintMat = regEnv(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        metalness: 0.42,
        roughness: 0.18,
        envMapIntensity: 1.4,
      })
    );
    const suvPaintMat = regEnv(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        metalness: 0.34,
        roughness: 0.22,
        envMapIntensity: 1.3,
      })
    );
    const truckBoxWhiteMat = regMat(new THREE.MeshLambertMaterial({ color: '#eef1f5' }));
    const truckRearMat = regMat(new THREE.MeshLambertMaterial({ map: truckRearTex }));
    const truckCabMat = regEnv(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        metalness: 0.3,
        roughness: 0.28,
        envMapIntensity: 1.15,
      })
    );
    const truckSideMat = regMat(new THREE.MeshLambertMaterial({ map: truckSideAtlas }));
    applyAtlasLiveryShader(truckSideMat);

    const busBodyMat = regMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    const busStripeMat = regMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    const busSideMat = regEnv(
      new THREE.MeshStandardMaterial({
        map: busSideAtlas,
        roughness: 0.28,
        metalness: 0.15,
        envMapIntensity: 0.85,
      })
    );
    applyAtlasLiveryShader(busSideMat);

    const shadowMat = regMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.86,
        depthWrite: false,
      })
    );

    const makeInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      cap: number,
      sharedMat?: THREE.InstancedBufferAttribute,
      castShadow = false,
      withColor = false
    ): THREE.InstancedMesh => {
      const inst = new THREE.InstancedMesh(geo, mat, cap);
      if (sharedMat) {
        inst.instanceMatrix = sharedMat;
      } else {
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      }
      if (withColor) {
        const colAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        colAttr.setUsage(THREE.DynamicDrawUsage);
        colAttr.array.fill(1);
        inst.instanceColor = colAttr;
      }
      inst.castShadow = castShadow;
      inst.frustumCulled = false;
      inst.count = 0;
      inst.visible = false;
      freezeObject(inst);
      scene.add(inst);
      this.allInsts.push(inst);
      return inst;
    };

    const makeBatchHeader = (
      cap: number,
      hlGeo: THREE.BufferGeometry,
      lbGeo: THREE.BufferGeometry,
      rbGeo: THREE.BufferGeometry
    ) => {
      const sharedMatrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
      sharedMatrix.setUsage(THREE.DynamicDrawUsage);
      // Seed slot 0 with identity for upfront warmup render
      writeTrafficMatrix(sharedMatrix.array as Float32Array, 0, 0, -200, 0);
      const headlightInst = makeInst(hlGeo, headlightMat, cap);
      const leftBlinkerInst = makeInst(lbGeo, blinkerMat, cap);
      const rightBlinkerInst = makeInst(rbGeo, blinkerMat, cap);
      return { sharedMatrix, headlightInst, leftBlinkerInst, rightBlinkerInst };
    };

    const bevelSegs = isMobile ? 1 : 2;
    const darkHex = '#1d2128';

    // Helper for sedan & coupe
    const buildCarBatch = (isCoupe: boolean, cap: number, paintMat: THREE.Material): KindBatch => {
      const len = isCoupe ? 4.4 : 4.55;
      const paint = new GeometryBatch();
      paint.add(
        makeExtrudedProfile(
          [
            [-len / 2, 0.3],
            [-len / 2 + 0.1, 0.72],
            [-len / 2 + 0.95, 0.86],
            [len / 2 - 0.55, 0.9],
            [len / 2 - 0.05, 0.82],
            [len / 2, 0.34],
            [len / 2 - 0.3, 0.26],
            [-len / 2 + 0.3, 0.26],
          ],
          1.88,
          0.04,
          0.07,
          bevelSegs
        )
      );
      paint.addBox(1.42, 0.06, isCoupe ? 0.92 : 1.24, 0, isCoupe ? 1.355 : 1.495, 0.18);

      const glassGeo = regGeo(
        makeExtrudedProfile(
          isCoupe
            ? [
                [-0.95, 0.82],
                [-0.25, 1.3],
                [0.68, 1.29],
                [1.62, 0.86],
              ]
            : [
                [-1.08, 0.82],
                [-0.45, 1.44],
                [0.78, 1.44],
                [1.55, 0.86],
              ],
          1.56,
          0.03,
          0.09,
          bevelSegs
        )
      );

      const trim = new GeometryBatch();
      trim.addColoredBox(1.9, 0.22, 0.16, darkHex, 0, 0.36, len / 2 + 0.05);
      trim.addColoredBox(1.88, 0.22, 0.16, darkHex, 0, 0.36, -len / 2 - 0.05);
      trim.addColoredBox(0.15, 0.14, 0.11, darkHex, -0.88, 0.72, len / 2 + 0.055);
      trim.addColoredBox(0.15, 0.14, 0.11, darkHex, 0.88, 0.72, len / 2 + 0.055);
      addWheelPairToTrimBatch(trim, 0.9, 0.36, -1.36, false, isMobile);
      addWheelPairToTrimBatch(trim, 0.9, 0.36, 1.36, false, isMobile);

      const brake = new GeometryBatch();
      brake.addBox(0.44, 0.14, 0.09, -0.64, 0.72, len / 2 + 0.055);
      brake.addBox(0.44, 0.14, 0.09, 0.64, 0.72, len / 2 + 0.055);

      const hl = new GeometryBatch();
      hl.addBox(0.4, 0.13, 0.09, -0.64, 0.66, -len / 2 - 0.045);
      hl.addBox(0.4, 0.13, 0.09, 0.64, 0.66, -len / 2 - 0.045);

      const lb = regGeo(new THREE.BoxGeometry(0.16, 0.15, 0.12).translate(-0.88, 0.72, len / 2 + 0.06));
      const rb = regGeo(new THREE.BoxGeometry(0.16, 0.15, 0.12).translate(0.88, 0.72, len / 2 + 0.06));

      const paintGeo = regGeo(paint.bake(false)!);
      const trimGeo = regGeo(trim.bake(false, true)!);
      const brakeGeo = regGeo(brake.bake(false)!);
      const hlGeo = regGeo(hl.bake(false)!);

      const hdr = makeBatchHeader(cap, hlGeo, lb, rb);
      const paintInst = makeInst(paintGeo, paintMat, cap, hdr.sharedMatrix, true, true);
      const glassInst = makeInst(glassGeo, glassMat, cap, hdr.sharedMatrix, false, false);
      const trimInst = makeInst(trimGeo, trimMat, cap, hdr.sharedMatrix, false, false);
      const brakeInst = makeInst(brakeGeo, brakeMat, cap, hdr.sharedMatrix, false, true);

      return {
        sharedMatrix: hdr.sharedMatrix,
        syncedMeshes: [paintInst, glassInst, trimInst, brakeInst],
        primaryColorAttr: paintInst.instanceColor!,
        accentColorAttr: null,
        liveryAttr: null,
        brakeColorAttr: brakeInst.instanceColor!,
        headlightInst: hdr.headlightInst,
        leftBlinkerInst: hdr.leftBlinkerInst,
        rightBlinkerInst: hdr.rightBlinkerInst,
        sparseGlassInst: null,
        count: 0,
        hlCount: 0,
        lbCount: 0,
        rbCount: 0,
        sgCount: 0,
        prevCount: 0,
        prevHlCount: 0,
        prevLbCount: 0,
        prevRbCount: 0,
        prevSgCount: 0,
      };
    };

    // 0: sedan (10), 1: coupe (4)
    this.batches.push(buildCarBatch(false, 10, sedanPaintMat));
    this.batches.push(buildCarBatch(true, 4, coupePaintMat));

    // 2: suv (6)
    {
      const cap = 6;
      const len = 4.9;
      const paint = new GeometryBatch();
      paint.addBox(2.04, 0.72, len, 0, 0.68, 0);
      paint.addBox(1.84, 0.1, 3.22, 0, 1.82, 0.58);
      const glassGeo = regGeo(new THREE.BoxGeometry(1.88, 0.78, 3.32).translate(0, 1.4, 0.56));
      const trim = new GeometryBatch();
      trim.addColoredBox(0.06, 0.07, 2.5, darkHex, -0.74, 1.9, 0.65);
      trim.addColoredBox(0.06, 0.07, 2.5, darkHex, 0.74, 1.9, 0.65);
      trim.addColoredBox(2.06, 0.28, 0.16, darkHex, 0, 0.4, len / 2 + 0.02);
      trim.addColoredBox(0.15, 0.18, 0.1, darkHex, -0.96, 0.88, len / 2 + 0.03);
      trim.addColoredBox(0.15, 0.18, 0.1, darkHex, 0.96, 0.88, len / 2 + 0.03);
      addWheelPairToTrimBatch(trim, 0.98, 0.4, -1.52, false, isMobile);
      addWheelPairToTrimBatch(trim, 0.98, 0.4, 1.52, false, isMobile);
      const brake = new GeometryBatch();
      brake.addBox(0.42, 0.2, 0.08, -0.72, 0.88, len / 2 + 0.03);
      brake.addBox(0.42, 0.2, 0.08, 0.72, 0.88, len / 2 + 0.03);
      const hl = new GeometryBatch();
      hl.addBox(0.4, 0.16, 0.08, -0.72, 0.78, -len / 2 - 0.02);
      hl.addBox(0.4, 0.16, 0.08, 0.72, 0.78, -len / 2 - 0.02);
      const lb = regGeo(new THREE.BoxGeometry(0.16, 0.19, 0.11).translate(-0.96, 0.88, len / 2 + 0.035));
      const rb = regGeo(new THREE.BoxGeometry(0.16, 0.19, 0.11).translate(0.96, 0.88, len / 2 + 0.035));

      const hdr = makeBatchHeader(cap, regGeo(hl.bake(false)!), lb, rb);
      const paintInst = makeInst(regGeo(paint.bake(false)!), suvPaintMat, cap, hdr.sharedMatrix, true, true);
      const glassInst = makeInst(glassGeo, glassMat, cap, hdr.sharedMatrix, false, false);
      const trimInst = makeInst(regGeo(trim.bake(false, true)!), trimMat, cap, hdr.sharedMatrix, false, false);
      const brakeInst = makeInst(regGeo(brake.bake(false)!), brakeMat, cap, hdr.sharedMatrix, false, true);

      this.batches.push({
        sharedMatrix: hdr.sharedMatrix,
        syncedMeshes: [paintInst, glassInst, trimInst, brakeInst],
        primaryColorAttr: paintInst.instanceColor!,
        accentColorAttr: null,
        liveryAttr: null,
        brakeColorAttr: brakeInst.instanceColor!,
        headlightInst: hdr.headlightInst,
        leftBlinkerInst: hdr.leftBlinkerInst,
        rightBlinkerInst: hdr.rightBlinkerInst,
        sparseGlassInst: null,
        count: 0,
        hlCount: 0,
        lbCount: 0,
        rbCount: 0,
        sgCount: 0,
        prevCount: 0,
        prevHlCount: 0,
        prevLbCount: 0,
        prevRbCount: 0,
        prevSgCount: 0,
      });
    }

    // 3: truck (4)
    {
      const cap = 4;
      const cargoBoxGeo = regGeo(new THREE.BoxGeometry(2.44, 2.55, 5.9).translate(0, 1.98, 1.15));
      const sides = new GeometryBatch();
      sides.add(new THREE.PlaneGeometry(5.9, 2.55).rotateY(Math.PI / 2), 1.225, 1.98, 1.15);
      sides.add(new THREE.PlaneGeometry(5.9, 2.55).rotateY(-Math.PI / 2), -1.225, 1.98, 1.15);
      const cargoSidesGeo = regGeo(sides.bake(true)!);
      const liveryAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
      liveryAttr.setUsage(THREE.DynamicDrawUsage);
      cargoSidesGeo.setAttribute('aLivery', liveryAttr);

      const cargoRearGeo = regGeo(new THREE.PlaneGeometry(2.44, 2.55).translate(0, 1.98, 4.105));
      const cab = new GeometryBatch();
      cab.addBox(2.26, 2.08, 2.15, 0, 1.62, -2.98);
      cab.addBox(2.04, 0.46, 1.15, 0, 2.86, -2.55, 0.28, 0, 0);
      const glassGeo = regGeo(new THREE.BoxGeometry(2.06, 0.85, 0.1).translate(0, 2.05, -4.04));

      const trim = new GeometryBatch();
      trim.addColoredBox(2.15, 0.38, 7.6, darkHex, 0, 0.58, 0.2);
      trim.addColoredBox(2.44, 0.24, 0.18, darkHex, 0, 0.56, 4.12);
      addWheelPairToTrimBatch(trim, 1.12, 0.49, -2.75, true, isMobile);
      addWheelPairToTrimBatch(trim, 1.12, 0.49, 2.35, true, isMobile);

      const brake = new GeometryBatch();
      for (const sx of [-1.05, -0.35, 0, 0.35, 1.05]) {
        brake.addBox(0.14, 0.1, 0.08, sx, 3.16, 4.12);
      }
      brake.addBox(0.42, 0.16, 0.1, -0.88, 0.62, 4.18);
      brake.addBox(0.42, 0.16, 0.1, 0.88, 0.62, 4.18);

      const hl = new GeometryBatch();
      hl.addBox(0.38, 0.16, 0.1, -0.88, 0.9, -4.06);
      hl.addBox(0.38, 0.16, 0.1, 0.88, 0.9, -4.06);
      const lb = regGeo(new THREE.BoxGeometry(0.19, 0.19, 0.13).translate(-1.16, 0.64, 4.18));
      const rb = regGeo(new THREE.BoxGeometry(0.19, 0.19, 0.13).translate(1.16, 0.64, 4.18));

      const hdr = makeBatchHeader(cap, regGeo(hl.bake(false)!), lb, rb);
      const cargoBoxInst = makeInst(cargoBoxGeo, truckBoxWhiteMat, cap, hdr.sharedMatrix, true, false);
      const cargoSidesInst = makeInst(cargoSidesGeo, truckSideMat, cap, hdr.sharedMatrix, false, false);
      const cargoRearInst = makeInst(cargoRearGeo, truckRearMat, cap, hdr.sharedMatrix, false, false);
      const cabInst = makeInst(regGeo(cab.bake(false)!), truckCabMat, cap, hdr.sharedMatrix, true, true);
      const trimInst = makeInst(regGeo(trim.bake(false, true)!), trimMat, cap, hdr.sharedMatrix, false, false);
      const brakeInst = makeInst(regGeo(brake.bake(false)!), brakeMat, cap, hdr.sharedMatrix, false, true);
      const sparseGlassInst = makeInst(glassGeo, glassMat, cap);

      this.batches.push({
        sharedMatrix: hdr.sharedMatrix,
        syncedMeshes: [cargoBoxInst, cargoSidesInst, cargoRearInst, cabInst, trimInst, brakeInst],
        primaryColorAttr: cabInst.instanceColor!,
        accentColorAttr: null,
        liveryAttr,
        brakeColorAttr: brakeInst.instanceColor!,
        headlightInst: hdr.headlightInst,
        leftBlinkerInst: hdr.leftBlinkerInst,
        rightBlinkerInst: hdr.rightBlinkerInst,
        sparseGlassInst,
        count: 0,
        hlCount: 0,
        lbCount: 0,
        rbCount: 0,
        sgCount: 0,
        prevCount: 0,
        prevHlCount: 0,
        prevLbCount: 0,
        prevRbCount: 0,
        prevSgCount: 0,
      });
    }

    // 4: bus (3)
    {
      const cap = 3;
      const len = 10.6;
      const body = new GeometryBatch();
      body.addBox(2.5, 2.68, len, 0, 1.84, 0);
      body.addBox(1.56, 0.26, 1.85, 0, 3.28, -1.8);
      body.addBox(1.56, 0.26, 1.85, 0, 3.28, 1.2);

      const sides = new GeometryBatch();
      sides.add(new THREE.PlaneGeometry(len, 2.68).rotateY(Math.PI / 2), 1.255, 1.84, 0);
      sides.add(new THREE.PlaneGeometry(len, 2.68).rotateY(-Math.PI / 2), -1.255, 1.84, 0);
      const sidesGeo = regGeo(sides.bake(true)!);
      const liveryAttr = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
      liveryAttr.setUsage(THREE.DynamicDrawUsage);
      sidesGeo.setAttribute('aLivery', liveryAttr);

      const stripeGeo = regGeo(new THREE.BoxGeometry(2.48, 0.42, 0.08).translate(0, 1.72, len / 2 + 0.02));
      const glass = new GeometryBatch();
      glass.addBox(2.3, 1.25, 0.08, 0, 2.25, -len / 2 - 0.02);
      glass.addBox(2.16, 0.86, 0.08, 0, 2.48, len / 2 + 0.02);

      const trim = new GeometryBatch();
      addWheelPairToTrimBatch(trim, 1.14, 0.49, -3.55, true, isMobile);
      addWheelPairToTrimBatch(trim, 1.14, 0.49, 2.25, true, isMobile);
      addWheelPairToTrimBatch(trim, 1.14, 0.49, 3.55, true, isMobile);

      const brake = new GeometryBatch();
      brake.addBox(0.24, 0.62, 0.1, -1.02, 1.1, len / 2 + 0.03);
      brake.addBox(0.24, 0.62, 0.1, 1.02, 1.1, len / 2 + 0.03);
      brake.addBox(0.18, 0.1, 0.08, -1.05, 3.06, len / 2 + 0.03);
      brake.addBox(0.18, 0.1, 0.08, 0, 3.06, len / 2 + 0.03);
      brake.addBox(0.18, 0.1, 0.08, 1.05, 3.06, len / 2 + 0.03);

      const hl = new GeometryBatch();
      hl.addBox(0.38, 0.18, 0.1, -0.867, 0.92, -len / 2 - 0.02);
      hl.addBox(0.38, 0.18, 0.1, 0.867, 0.92, -len / 2 - 0.02);
      const lb = regGeo(new THREE.BoxGeometry(0.21, 0.23, 0.13).translate(-1.18, 1.48, len / 2 + 0.04));
      const rb = regGeo(new THREE.BoxGeometry(0.21, 0.23, 0.13).translate(1.18, 1.48, len / 2 + 0.04));

      const hdr = makeBatchHeader(cap, regGeo(hl.bake(false)!), lb, rb);
      const bodyInst = makeInst(regGeo(body.bake(false)!), busBodyMat, cap, hdr.sharedMatrix, true, true);
      const sidesInst = makeInst(sidesGeo, busSideMat, cap, hdr.sharedMatrix, false, false);
      const stripeInst = makeInst(stripeGeo, busStripeMat, cap, hdr.sharedMatrix, false, true);
      const glassInst = makeInst(regGeo(glass.bake(false)!), glassMat, cap, hdr.sharedMatrix, false, false);
      const trimInst = makeInst(regGeo(trim.bake(false, true)!), trimMat, cap, hdr.sharedMatrix, false, false);
      const brakeInst = makeInst(regGeo(brake.bake(false)!), brakeMat, cap, hdr.sharedMatrix, false, true);

      this.batches.push({
        sharedMatrix: hdr.sharedMatrix,
        syncedMeshes: [bodyInst, sidesInst, stripeInst, glassInst, trimInst, brakeInst],
        primaryColorAttr: bodyInst.instanceColor!,
        accentColorAttr: stripeInst.instanceColor!,
        liveryAttr,
        brakeColorAttr: brakeInst.instanceColor!,
        headlightInst: hdr.headlightInst,
        leftBlinkerInst: hdr.leftBlinkerInst,
        rightBlinkerInst: hdr.rightBlinkerInst,
        sparseGlassInst: null,
        count: 0,
        hlCount: 0,
        lbCount: 0,
        rbCount: 0,
        sgCount: 0,
        prevCount: 0,
        prevHlCount: 0,
        prevLbCount: 0,
        prevRbCount: 0,
        prevSgCount: 0,
      });
    }

    // Single taxi topper mesh (shown only when the yellow taxi sedan is active)
    const taxiGeo = regGeo(new THREE.BoxGeometry(0.56, 0.15, 0.24).translate(0, 1.59, 0.02));
    this.taxiSignMesh = new THREE.Mesh(taxiGeo, markerMat);
    this.taxiSignMesh.visible = false;
    scene.add(this.taxiSignMesh);

    // Single InstancedMesh for ALL 27 traffic contact shadows
    const unitShadowGeo = regGeo(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    this.shadowInst = makeInst(unitShadowGeo, shadowMat, 27);
  }

  public sync(active: readonly TrafficEntity[], blinkOn: boolean, isPlaying: boolean): void {
    const batches = this.batches;
    for (let k = 0; k < 5; k++) {
      const b = batches[k];
      b.count = 0;
      b.hlCount = 0;
      b.lbCount = 0;
      b.rbCount = 0;
      b.sgCount = 0;
    }

    const total = active.length;
    const shArr = this.shadowInst.instanceMatrix.array as Float32Array;
    const idleR = BRAKE_IDLE_COL.r;
    const idleG = BRAKE_IDLE_COL.g;
    const idleB = BRAKE_IDLE_COL.b;
    const litR = BRAKE_LIT_COL.r;
    const litG = BRAKE_LIT_COL.g;
    const litB = BRAKE_LIT_COL.b;
    let taxiShown = false;

    for (let i = 0; i < total; i++) {
      const t = active[i];
      const b = batches[t.kindIdx];
      const idx = b.count++;

      const matArr = b.sharedMatrix.array as Float32Array;
      writeTrafficMatrix(matArr, idx * 16, t.x, t.z, t.yaw);

      const pCol = b.primaryColorAttr.array as Float32Array;
      const co = idx * 3;
      pCol[co] = t.colorR;
      pCol[co + 1] = t.colorG;
      pCol[co + 2] = t.colorB;

      if (b.accentColorAttr) {
        const aCol = b.accentColorAttr.array as Float32Array;
        aCol[co] = t.accentR;
        aCol[co + 1] = t.accentG;
        aCol[co + 2] = t.accentB;
      }
      if (b.liveryAttr) {
        (b.liveryAttr.array as Float32Array)[idx] = t.livery;
      }

      const bCol = b.brakeColorAttr.array as Float32Array;
      if (t.braking) {
        bCol[co] = litR;
        bCol[co + 1] = litG;
        bCol[co + 2] = litB;
      } else {
        bCol[co] = idleR;
        bCol[co + 1] = idleG;
        bCol[co + 2] = idleB;
      }

      // Sparse overlays: only written & drawn when actually visible/flashing
      if (!isPlaying || t.z > -4) {
        const hIdx = b.hlCount++;
        writeTrafficMatrix(b.headlightInst.instanceMatrix.array as Float32Array, hIdx * 16, t.x, t.z, t.yaw);
      }
      if (b.sparseGlassInst && (!isPlaying || t.z > -2)) {
        const sIdx = b.sgCount++;
        writeTrafficMatrix(b.sparseGlassInst.instanceMatrix.array as Float32Array, sIdx * 16, t.x, t.z, t.yaw);
      }
      if (blinkOn && (t.signalTimer > 0 || t.changingLane)) {
        if (t.targetLane < t.lane) {
          const lIdx = b.lbCount++;
          writeTrafficMatrix(b.leftBlinkerInst.instanceMatrix.array as Float32Array, lIdx * 16, t.x, t.z, t.yaw);
        } else if (t.targetLane > t.lane) {
          const rIdx = b.rbCount++;
          writeTrafficMatrix(b.rightBlinkerInst.instanceMatrix.array as Float32Array, rIdx * 16, t.x, t.z, t.yaw);
        }
      }

      if (t.isTaxi) {
        taxiShown = true;
        this.taxiSignMesh.visible = true;
        this.taxiSignMesh.position.set(t.x, 0, t.z);
        this.taxiSignMesh.rotation.y = t.yaw;
      }

      // Contact shadow
      const so = i * 16;
      const sx = t.shadowWidth;
      const sz = t.shadowLength;
      if (t.yaw !== 0) {
        const c = Math.cos(t.yaw);
        const s = Math.sin(t.yaw);
        shArr[so] = c * sx;
        shArr[so + 1] = 0;
        shArr[so + 2] = -s * sx;
        shArr[so + 3] = 0;
        shArr[so + 4] = 0;
        shArr[so + 5] = 1;
        shArr[so + 6] = 0;
        shArr[so + 7] = 0;
        shArr[so + 8] = s * sz;
        shArr[so + 9] = 0;
        shArr[so + 10] = c * sz;
        shArr[so + 11] = 0;
      } else {
        shArr[so] = sx;
        shArr[so + 1] = 0;
        shArr[so + 2] = 0;
        shArr[so + 3] = 0;
        shArr[so + 4] = 0;
        shArr[so + 5] = 1;
        shArr[so + 6] = 0;
        shArr[so + 7] = 0;
        shArr[so + 8] = 0;
        shArr[so + 9] = 0;
        shArr[so + 10] = sz;
        shArr[so + 11] = 0;
      }
      shArr[so + 12] = t.x;
      shArr[so + 13] = 0.022;
      shArr[so + 14] = t.z;
      shArr[so + 15] = 1;
    }

    if (!taxiShown && this.taxiSignMesh.visible) {
      this.taxiSignMesh.visible = false;
    }

    for (let k = 0; k < 5; k++) {
      const b = batches[k];
      const c = b.count;
      if (c > 0 || b.prevCount > 0) {
        const vis = c > 0;
        const synced = b.syncedMeshes;
        for (let m = 0; m < synced.length; m++) {
          synced[m].count = c;
          synced[m].visible = vis;
        }
        if (vis) {
          b.sharedMatrix.clearUpdateRanges();
          b.sharedMatrix.addUpdateRange(0, c * 16);
          b.sharedMatrix.needsUpdate = true;
          b.primaryColorAttr.clearUpdateRanges();
          b.primaryColorAttr.addUpdateRange(0, c * 3);
          b.primaryColorAttr.needsUpdate = true;
          b.brakeColorAttr.clearUpdateRanges();
          b.brakeColorAttr.addUpdateRange(0, c * 3);
          b.brakeColorAttr.needsUpdate = true;
          if (b.accentColorAttr) {
            b.accentColorAttr.clearUpdateRanges();
            b.accentColorAttr.addUpdateRange(0, c * 3);
            b.accentColorAttr.needsUpdate = true;
          }
          if (b.liveryAttr) {
            b.liveryAttr.clearUpdateRanges();
            b.liveryAttr.addUpdateRange(0, c);
            b.liveryAttr.needsUpdate = true;
          }
        }
        b.prevCount = c;
      }

      if (b.hlCount > 0 || b.prevHlCount > 0) {
        b.headlightInst.count = b.hlCount;
        b.headlightInst.visible = b.hlCount > 0;
        if (b.hlCount > 0) {
          b.headlightInst.instanceMatrix.clearUpdateRanges();
          b.headlightInst.instanceMatrix.addUpdateRange(0, b.hlCount * 16);
          b.headlightInst.instanceMatrix.needsUpdate = true;
        }
        b.prevHlCount = b.hlCount;
      }
      if (b.lbCount > 0 || b.prevLbCount > 0) {
        b.leftBlinkerInst.count = b.lbCount;
        b.leftBlinkerInst.visible = b.lbCount > 0;
        if (b.lbCount > 0) {
          b.leftBlinkerInst.instanceMatrix.clearUpdateRanges();
          b.leftBlinkerInst.instanceMatrix.addUpdateRange(0, b.lbCount * 16);
          b.leftBlinkerInst.instanceMatrix.needsUpdate = true;
        }
        b.prevLbCount = b.lbCount;
      }
      if (b.rbCount > 0 || b.prevRbCount > 0) {
        b.rightBlinkerInst.count = b.rbCount;
        b.rightBlinkerInst.visible = b.rbCount > 0;
        if (b.rbCount > 0) {
          b.rightBlinkerInst.instanceMatrix.clearUpdateRanges();
          b.rightBlinkerInst.instanceMatrix.addUpdateRange(0, b.rbCount * 16);
          b.rightBlinkerInst.instanceMatrix.needsUpdate = true;
        }
        b.prevRbCount = b.rbCount;
      }
      if (b.sparseGlassInst && (b.sgCount > 0 || b.prevSgCount > 0)) {
        b.sparseGlassInst.count = b.sgCount;
        b.sparseGlassInst.visible = b.sgCount > 0;
        if (b.sgCount > 0) {
          b.sparseGlassInst.instanceMatrix.clearUpdateRanges();
          b.sparseGlassInst.instanceMatrix.addUpdateRange(0, b.sgCount * 16);
          b.sparseGlassInst.instanceMatrix.needsUpdate = true;
        }
        b.prevSgCount = b.sgCount;
      }
    }

    if (total > 0 || this.prevShadowCount > 0) {
      this.shadowInst.count = total;
      this.shadowInst.visible = total > 0;
      if (total > 0) {
        this.shadowInst.instanceMatrix.clearUpdateRanges();
        this.shadowInst.instanceMatrix.addUpdateRange(0, total * 16);
        this.shadowInst.instanceMatrix.needsUpdate = true;
      }
      this.prevShadowCount = total;
    }
  }

  public clear(): void {
    for (let i = 0; i < this.allInsts.length; i++) {
      this.allInsts[i].count = 0;
      this.allInsts[i].visible = false;
    }
    this.taxiSignMesh.visible = false;
    for (let k = 0; k < 5; k++) {
      const b = this.batches[k];
      b.prevCount = 0;
      b.prevHlCount = 0;
      b.prevLbCount = 0;
      b.prevRbCount = 0;
      b.prevSgCount = 0;
    }
    this.prevShadowCount = 0;
  }

  /** Enable 1 instance of every traffic mesh (including shadow casters) so warmup links all shaders. */
  public setWarmupVisible(enabled: boolean): void {
    for (let i = 0; i < this.allInsts.length; i++) {
      const inst = this.allInsts[i];
      if (enabled) {
        writeTrafficMatrix(inst.instanceMatrix.array as Float32Array, 0, 0, -18, 0);
        inst.instanceMatrix.needsUpdate = true;
        inst.count = 1;
        inst.visible = true;
      } else {
        inst.count = 0;
        inst.visible = false;
      }
    }
    this.taxiSignMesh.position.set(0, 0, -18);
    this.taxiSignMesh.visible = enabled;
  }

  public setEnvMap(envMap: THREE.Texture | null): void {
    for (let i = 0; i < this.envMaterials.length; i++) {
      this.envMaterials[i].envMap = envMap;
    }
  }

  public markTexturesDirty(): void {
    for (let i = 0; i < this.textures.length; i++) {
      this.textures[i].needsUpdate = true;
    }
  }

  public dispose(): void {
    for (let i = 0; i < this.allInsts.length; i++) this.allInsts[i].dispose();
    for (let i = 0; i < this.geometries.length; i++) this.geometries[i].dispose();
    for (let i = 0; i < this.materials.length; i++) this.materials[i].dispose();
    for (let i = 0; i < this.textures.length; i++) this.textures[i].dispose();
  }
}
