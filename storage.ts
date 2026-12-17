import {
  CAR_CATALOG,
  MAX_HIGH_SCORES,
  STORAGE_KEY,
} from './constants';
import { HighScoreEntry, SaveData, TimeOfDay } from './types';

function defaultSave(): SaveData {
  return {
    coins: 0,
    unlockedCars: [CAR_CATALOG[0].id],
    selectedCarId: CAR_CATALOG[0].id,
    highScores: [],
    bestScore: 0,
    bestDistance: 0,
    muted: false,
    timeOfDay: 'golden',
  };
}

export function loadSaveData(): SaveData {
  const base = defaultSave();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const validIds = new Set(CAR_CATALOG.map((c) => c.id));
    const unlocked = Array.isArray(parsed.unlockedCars)
      ? Array.from(
          new Set([
            CAR_CATALOG[0].id,
            ...parsed.unlockedCars.filter((id) => typeof id === 'string' && validIds.has(id)),
          ])
        )
      : base.unlockedCars;
    const selectedCarId =
      typeof parsed.selectedCarId === 'string' && unlocked.includes(parsed.selectedCarId)
        ? parsed.selectedCarId
        : CAR_CATALOG[0].id;
    const highScores: HighScoreEntry[] = Array.isArray(parsed.highScores)
      ? parsed.highScores
          .filter(
            (e): e is HighScoreEntry =>
              Boolean(e) &&
              typeof e.score === 'number' &&
              Number.isFinite(e.score) &&
              typeof e.distance === 'number'
          )
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_HIGH_SCORES)
      : [];
    const timeOfDay: TimeOfDay =
      parsed.timeOfDay === 'golden' ||
      parsed.timeOfDay === 'noon' ||
      parsed.timeOfDay === 'dusk'
        ? parsed.timeOfDay
        : 'golden';

    return {
      coins:
        typeof parsed.coins === 'number' && Number.isFinite(parsed.coins) && parsed.coins >= 0
          ? Math.floor(parsed.coins)
          : 0,
      unlockedCars: unlocked,
      selectedCarId,
      highScores,
      bestScore: Math.max(
        typeof parsed.bestScore === 'number' ? Math.floor(parsed.bestScore) : 0,
        highScores[0]?.score ?? 0
      ),
      bestDistance:
        typeof parsed.bestDistance === 'number' && Number.isFinite(parsed.bestDistance)
          ? Math.floor(parsed.bestDistance)
          : 0,
      muted: Boolean(parsed.muted),
      timeOfDay,
    };
  } catch {
    return base;
  }
}

export function persistSaveData(data: SaveData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function recordRunInSave(
  prev: SaveData,
  entry: Omit<HighScoreEntry, 'date'>,
  coinsEarned: number
): { next: SaveData; isNewBest: boolean } {
  const isNewBest = entry.score > prev.bestScore && entry.score > 0;
  const fullEntry: HighScoreEntry = { ...entry, date: Date.now() };
  const highScores =
    entry.score > 0
      ? [...prev.highScores, fullEntry]
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_HIGH_SCORES)
      : prev.highScores;

  const next: SaveData = {
    ...prev,
    coins: prev.coins + Math.max(0, Math.floor(coinsEarned)),
    highScores,
    bestScore: Math.max(prev.bestScore, entry.score),
    bestDistance: Math.max(prev.bestDistance, entry.distance),
  };
  persistSaveData(next);
  return { next, isNewBest };
}
