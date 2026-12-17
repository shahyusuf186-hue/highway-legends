export type GamePhase =
  | 'menu'
  | 'garage'
  | 'playing'
  | 'paused'
  | 'crashing'
  | 'gameover';

export type TimeOfDay = 'golden' | 'noon' | 'dusk';

export type CarStyle = 'wedge' | 'coupe' | 'viper' | 'hyper' | 'lmp';

export interface CarSpec {
  id: string;
  name: string;
  tagline: string;
  price: number;
  style: CarStyle;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  rimColor: string;
  caliperColor: string;
  stripeColor?: string;
  /** Display stats 0-100 */
  stats: {
    speed: number;
    accel: number;
    handling: number;
    nitro: number;
  };
  /** Gameplay multipliers */
  perf: {
    topSpeedMult: number;
    accelMult: number;
    handlingMult: number;
    nitroPowerMult: number;
    nitroCapacity: number; // max fuel (100 base)
    enginePitch: number;
  };
}

export interface CalloutEvent {
  id: number;
  label: string;
  sublabel?: string;
  tone: 'gold' | 'cyan' | 'orange' | 'emerald';
}

export interface HudSnapshot {
  phase: GamePhase;
  score: number;
  distance: number; // meters
  coinsRun: number;
  speedKmh: number;
  topSpeedKmh: number;
  gear: number; // 1-6
  rpmNorm: number; // 0-1
  nitro: number; // 0-100 normalized percent
  nitroActive: boolean;
  braking: boolean;
  combo: number;
  comboTimerNorm: number; // 0-1
  nearMisses: number;
  isNewBest: boolean;
  difficulty: number; // 1-10
  callout: CalloutEvent | null;
  crashFlashId: number;
  scrapeFlashId: number;
  swipeFeedbackDir: -1 | 0 | 1;
  swipeFeedbackSeq: number;
}

export interface RunSummary {
  id: string;
  score: number;
  distance: number;
  coinsEarned: number;
  topSpeedKmh: number;
  nearMisses: number;
  bestCombo: number;
  carId: string;
  carName: string;
  isNewBest: boolean;
}

export interface HighScoreEntry {
  id: string;
  score: number;
  distance: number;
  topSpeedKmh: number;
  carId: string;
  carName: string;
  date: number;
}

export interface SaveData {
  coins: number;
  unlockedCars: string[];
  selectedCarId: string;
  highScores: HighScoreEntry[];
  bestScore: number;
  bestDistance: number;
  muted: boolean;
  timeOfDay: TimeOfDay;
}

export interface InputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  nitro: boolean;
}

export interface TouchSteerHandlers {
  begin: (clientX: number, clientY: number, timeMs: number) => void;
  move: (clientX: number, clientY: number, timeMs: number) => void;
  end: (timeMs: number, cancelled?: boolean) => void;
}

export type HudListener = (snapshot: Readonly<HudSnapshot>) => void;
