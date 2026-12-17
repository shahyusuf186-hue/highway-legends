import { CarSpec, TimeOfDay } from './types';

/** Authoritative highway dimensions (meters) */
export const LANE_COUNT = 4;
export const LANE_WIDTH = 3.6;
export const ROAD_LANES_WIDTH = LANE_COUNT * LANE_WIDTH; // 14.4m
export const SHOULDER_WIDTH = 1.45;
export const ROAD_TOTAL_WIDTH = ROAD_LANES_WIDTH + SHOULDER_WIDTH * 2; // 17.3m
export const BARRIER_INNER_X = ROAD_TOTAL_WIDTH / 2 - 0.35; // 8.3m
export const BARRIER_WIDTH = 0.85;
export const BARRIER_HEIGHT = 1.05;

export const LANE_CENTERS: readonly number[] = [
  -1.5 * LANE_WIDTH, // -5.4 (fast lane, ocean side)
  -0.5 * LANE_WIDTH, // -1.8
  0.5 * LANE_WIDTH, // +1.8
  1.5 * LANE_WIDTH, // +5.4 (slow lane, cliff side)
];

/** Player lateral bounds & collision hitbox */
export const PLAYER_HALF_WIDTH = 0.88; // visual ~2.05m, forgiving inset
export const PLAYER_HALF_LENGTH = 2.05; // visual ~4.55m, forgiving inset
export const PLAYER_MAX_X = BARRIER_INNER_X - 1.18; // ~7.12m (leaves tight spark graze zone)

/** World streaming spans */
export const ROAD_LENGTH = 640;
export const ROAD_Z_OFFSET = -140;
export const SPAWN_Z = -265;
export const DESPAWN_Z = 24;

/** Speed & progression tuning (m/s, 1 m/s = 3.6 km/h) */
export const KMH_PER_MS = 3.6;
export const BASE_CRUISE_SPEED = 45; // 162 km/h
export const MAX_CRUISE_SPEED = 74; // 266 km/h
export const DISTANCE_FOR_MAX_DIFF = 5500; // meters
export const MIN_BRAKE_SPEED = 24; // 86 km/h
export const THROTTLE_BONUS = 1.15;
export const NITRO_BONUS = 1.44;
export const NITRO_DRAIN_PER_SEC = 28;
export const NITRO_PASSIVE_REGEN = 4.2;
export const NITRO_NEAR_MISS_GAIN = 15;
export const NITRO_PICKUP_GAIN = 42;
export const NITRO_MIN_START = 14;

/** Combo & scoring */
export const COMBO_DURATION = 4.2;
export const MAX_COMBO = 8;
export const COIN_VALUE = 1;
export const COIN_SCORE = 60;
export const NEAR_MISS_SCORE = 120;
export const NEAR_MISS_MARGIN = 1.38; // lateral edge-to-edge gap (m)
export const SIDE_SCRAPE_MAX_OVERLAP = 0.34;
export const COIN_MAGNET_RADIUS = 2.55;

export const STORAGE_KEY = 'highway_legends_save_v1';
export const MAX_HIGH_SCORES = 5;

export const CAR_CATALOG: CarSpec[] = [
  {
    id: 'solaris-gt',
    name: 'SOLARIS GT',
    tagline: 'Mid-Engine Coastal Icon',
    price: 0,
    style: 'wedge',
    primaryColor: '#d91e2a',
    secondaryColor: '#1b1f26',
    accentColor: '#ff4d4d',
    rimColor: '#d7dce3',
    caliperColor: '#f5b800',
    stats: { speed: 74, accel: 76, handling: 80, nitro: 72 },
    perf: {
      topSpeedMult: 1.0,
      accelMult: 1.0,
      handlingMult: 1.0,
      nitroPowerMult: 1.0,
      nitroCapacity: 100,
      enginePitch: 1.0,
    },
  },
  {
    id: 'aero-v8',
    name: 'AERO V8',
    tagline: 'Razor-Sharp Twin-Turbo Coupe',
    price: 200,
    style: 'coupe',
    primaryColor: '#1264d8',
    secondaryColor: '#151c28',
    accentColor: '#38bdf8',
    rimColor: '#e4e9f0',
    caliperColor: '#ff3b30',
    stripeColor: '#f4f7fb',
    stats: { speed: 81, accel: 82, handling: 90, nitro: 78 },
    perf: {
      topSpeedMult: 1.05,
      accelMult: 1.08,
      handlingMult: 1.12,
      nitroPowerMult: 1.04,
      nitroCapacity: 108,
      enginePitch: 0.94,
    },
  },
  {
    id: 'viper-apex',
    name: 'VIPER APEX',
    tagline: 'Track-Bred V10 Predator',
    price: 500,
    style: 'viper',
    primaryColor: '#f2650c',
    secondaryColor: '#191b20',
    accentColor: '#ffb703',
    rimColor: '#2c313a',
    caliperColor: '#ff6d00',
    stripeColor: '#1b1e24',
    stats: { speed: 88, accel: 91, handling: 85, nitro: 89 },
    perf: {
      topSpeedMult: 1.1,
      accelMult: 1.18,
      handlingMult: 1.06,
      nitroPowerMult: 1.1,
      nitroCapacity: 120,
      enginePitch: 0.86,
    },
  },
  {
    id: 'phantom-rs',
    name: 'PHANTOM RS',
    tagline: 'Stealth Carbon Hypercar',
    price: 950,
    style: 'hyper',
    primaryColor: '#303946',
    secondaryColor: '#111419',
    accentColor: '#eab308',
    rimColor: '#1e242d',
    caliperColor: '#facc15',
    stats: { speed: 94, accel: 90, handling: 93, nitro: 93 },
    perf: {
      topSpeedMult: 1.16,
      accelMult: 1.2,
      handlingMult: 1.16,
      nitroPowerMult: 1.14,
      nitroCapacity: 130,
      enginePitch: 1.12,
    },
  },
  {
    id: 'valkyrie-x',
    name: 'VALKYRIE X',
    tagline: 'Endurance Prototype Legend',
    price: 1600,
    style: 'lmp',
    primaryColor: '#eef3f9',
    secondaryColor: '#131720',
    accentColor: '#00d4ff',
    rimColor: '#d4a63c',
    caliperColor: '#00e5ff',
    stripeColor: '#d4a63c',
    stats: { speed: 100, accel: 99, handling: 98, nitro: 100 },
    perf: {
      topSpeedMult: 1.22,
      accelMult: 1.3,
      handlingMult: 1.22,
      nitroPowerMult: 1.19,
      nitroCapacity: 145,
      enginePitch: 1.24,
    },
  },
];

export interface AtmospherePalette {
  id: TimeOfDay;
  label: string;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  sunColor: string;
  sunDir: [number, number, number];
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fogColor: string;
  fogDensity: number;
  oceanDeep: string;
  oceanShallow: string;
  oceanSpec: string;
  cliffTint: string;
  mountainColor: string;
  mountainFarColor: string;
  lampGlow: number;
  headlightCone: number;
  roadRoughness: number;
  roadTint: string;
  exposure: number;
  starIntensity: number;
}

export const ATMOSPHERES: Record<TimeOfDay, AtmospherePalette> = {
  golden: {
    id: 'golden',
    label: 'Sunset',
    skyTop: '#1d4d88',
    skyMid: '#df7d61',
    skyHorizon: '#ffd28e',
    sunColor: '#ffe0a3',
    sunDir: [-0.42, 0.21, -0.88],
    sunIntensity: 2.8,
    hemiSky: '#8cc0ff',
    hemiGround: '#7a523c',
    hemiIntensity: 1.05,
    fogColor: '#f3b784',
    fogDensity: 0.0038,
    oceanDeep: '#103e5c',
    oceanShallow: '#1f7a8c',
    oceanSpec: '#ffd180',
    cliffTint: '#d89b72',
    mountainColor: '#7a5864',
    mountainFarColor: '#a87778',
    lampGlow: 0.55,
    headlightCone: 0.14,
    roadRoughness: 0.72,
    roadTint: '#ffffff',
    exposure: 1.1,
    starIntensity: 0.0,
  },
  noon: {
    id: 'noon',
    label: 'Coastal Day',
    skyTop: '#1565c0',
    skyMid: '#58b0f0',
    skyHorizon: '#d4f0ff',
    sunColor: '#fff8e7',
    sunDir: [-0.36, 0.72, -0.58],
    sunIntensity: 3.1,
    hemiSky: '#b7e2ff',
    hemiGround: '#82735f',
    hemiIntensity: 1.25,
    fogColor: '#bfe6fa',
    fogDensity: 0.003,
    oceanDeep: '#0a5275',
    oceanShallow: '#19a7b8',
    oceanSpec: '#ffffff',
    cliffTint: '#e0bd8c',
    mountainColor: '#5c7f99',
    mountainFarColor: '#8cb2cc',
    lampGlow: 0.04,
    headlightCone: 0.0,
    roadRoughness: 0.84,
    roadTint: '#f5f7fa',
    exposure: 1.05,
    starIntensity: 0.0,
  },
  dusk: {
    id: 'dusk',
    label: 'Twilight',
    skyTop: '#0b1026',
    skyMid: '#312052',
    skyHorizon: '#c95367',
    sunColor: '#ff7e79',
    sunDir: [-0.46, 0.09, -0.88],
    sunIntensity: 1.5,
    hemiSky: '#6878c8',
    hemiGround: '#242038',
    hemiIntensity: 0.82,
    fogColor: '#482d57',
    fogDensity: 0.0044,
    oceanDeep: '#091529',
    oceanShallow: '#1d3257',
    oceanSpec: '#ff8da1',
    cliffTint: '#65516d',
    mountainColor: '#271e3d',
    mountainFarColor: '#3f2a52',
    lampGlow: 1.65,
    headlightCone: 0.42,
    roadRoughness: 0.48,
    roadTint: '#cfd6e6',
    exposure: 1.18,
    starIntensity: 0.85,
  },
};

export function getCarSpec(id: string): CarSpec {
  return CAR_CATALOG.find((c) => c.id === id) ?? CAR_CATALOG[0];
}
