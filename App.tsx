import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GameOverOverlay } from './components/GameOverOverlay';
import { GarageOverlay } from './components/GarageOverlay';
import { HUD } from './components/HUD';
import { LeaderboardModal } from './components/LeaderboardModal';
import { PauseOverlay } from './components/PauseOverlay';
import { StartMenu } from './components/StartMenu';
import { CAR_CATALOG, getCarSpec } from './game/constants';
import { HighwayEngine } from './game/HighwayEngine';
import { loadSaveData, persistSaveData, recordRunInSave } from './game/storage';
import {
  GamePhase,
  HudListener,
  InputState,
  RunSummary,
  SaveData,
  TimeOfDay,
  TouchSteerHandlers,
} from './game/types';

const NOOP = () => {};
const KEY_LEFT_ON: Partial<InputState> = { left: true };
const KEY_LEFT_OFF: Partial<InputState> = { left: false };
const KEY_RIGHT_ON: Partial<InputState> = { right: true };
const KEY_RIGHT_OFF: Partial<InputState> = { right: false };
const KEY_UP_ON: Partial<InputState> = { up: true };
const KEY_UP_OFF: Partial<InputState> = { up: false };
const KEY_DOWN_ON: Partial<InputState> = { down: true };
const KEY_DOWN_OFF: Partial<InputState> = { down: false };
const KEY_NITRO_ON: Partial<InputState> = { nitro: true };
const KEY_NITRO_OFF: Partial<InputState> = { nitro: false };

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches
  );
}

export function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<HighwayEngine | null>(null);

  const [save, setSave] = useState<SaveData>(() => loadSaveData());
  const saveRef = useRef(save);
  saveRef.current = save;

  const [phase, setPhase] = useState<GamePhase>('menu');
  const phaseRef = useRef<GamePhase>('menu');
  phaseRef.current = phase;

  // Captured once on pause transition so App never re-renders on live HUD updates
  const [pausedStats, setPausedStats] = useState({ score: 0, distance: 0 });
  const [viewedCarId, setViewedCarId] = useState<string>(() => save.selectedCarId);
  const viewedCarIdRef = useRef(viewedCarId);
  viewedCarIdRef.current = viewedCarId;

  const [lastSummary, setLastSummary] = useState<RunSummary | null>(null);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const showLeaderboardRef = useRef(showLeaderboard);
  showLeaderboardRef.current = showLeaderboard;

  const [showTouchControls, setShowTouchControls] = useState<boolean>(() =>
    detectTouchDevice()
  );
  const [webglError, setWebglError] = useState<string | null>(null);

  // Initialize decoupled Three.js game engine once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    try {
      const initial = saveRef.current;
      const engine = new HighwayEngine(
        container,
        initial.selectedCarId,
        initial.timeOfDay,
        initial.muted,
        initial.bestScore,
        {
          onPhaseChange: (nextPhase) => {
            if (nextPhase === 'paused') {
              const snap = engine.getHudSnapshot();
              setPausedStats({ score: snap.score, distance: snap.distance });
            }
            setPhase(nextPhase);
          },
          onRunFinished: (summary) => {
            const { next, isNewBest } = recordRunInSave(
              saveRef.current,
              {
                id: summary.id,
                score: summary.score,
                distance: summary.distance,
                topSpeedKmh: summary.topSpeedKmh,
                carId: summary.carId,
                carName: summary.carName,
              },
              summary.coinsEarned
            );
            setSave(next);
            engine.setBestScore(next.bestScore);
            setLastSummary({ ...summary, isNewBest });
          },
        }
      );
      engineRef.current = engine;
      return () => {
        engine.dispose();
        engineRef.current = null;
      };
    } catch (err) {
      setWebglError(
        err instanceof Error ? err.message : 'Unable to initialize 3D WebGL renderer.'
      );
      return undefined;
    }
  }, []);

  // Auto-enable touch pads if a real touch occurs on a hybrid device
  useEffect(() => {
    const onFirstTouch = () => {
      setShowTouchControls(true);
      engineRef.current?.sound.unlock();
    };
    const onFirstPointer = () => {
      engineRef.current?.sound.unlock();
    };
    window.addEventListener('touchstart', onFirstTouch, { once: true, passive: true });
    window.addEventListener('pointerdown', onFirstPointer, { once: true, passive: true });
    return () => {
      window.removeEventListener('touchstart', onFirstTouch);
      window.removeEventListener('pointerdown', onFirstPointer);
    };
  }, []);

  const subscribeHud = useCallback((listener: HudListener) => {
    const eng = engineRef.current;
    return eng ? eng.subscribeHud(listener) : NOOP;
  }, []);

  const updateSave = useCallback((updater: (prev: SaveData) => SaveData) => {
    setSave((prev) => {
      const next = updater(prev);
      persistSaveData(next);
      return next;
    });
  }, []);

  const handlePlay = useCallback((instantSnap = false) => {
    const eng = engineRef.current;
    if (!eng) return;
    setShowLeaderboard(false);
    setLastSummary(null);
    eng.setCar(saveRef.current.selectedCarId, false);
    eng.startRun(instantSnap);
  }, []);

  const handlePlaySmooth = useCallback(() => handlePlay(false), [handlePlay]);
  const handleRestart = useCallback(() => handlePlay(true), [handlePlay]);

  const handleOpenGarage = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.sound.playClick();
    setShowLeaderboard(false);
    setViewedCarId(saveRef.current.selectedCarId);
    eng.setCar(saveRef.current.selectedCarId, false);
    eng.setPhase('garage');
  }, []);

  const handleBackToMenu = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.sound.playClick();
    eng.setCar(saveRef.current.selectedCarId, false);
    eng.setPhase('menu');
  }, []);

  const handleViewCar = useCallback((carId: string) => {
    setViewedCarId(carId);
    const eng = engineRef.current;
    if (eng) {
      eng.sound.playClick();
      eng.setCar(carId, true);
    }
  }, []);

  const handleEquipCar = useCallback(
    (carId: string) => {
      if (!saveRef.current.unlockedCars.includes(carId)) return;
      updateSave((prev) => ({ ...prev, selectedCarId: carId }));
      const eng = engineRef.current;
      if (eng) {
        eng.sound.playClick();
        eng.setCar(carId, true);
      }
    },
    [updateSave]
  );

  const handleUnlockCar = useCallback(
    (carId: string) => {
      const spec = getCarSpec(carId);
      const cur = saveRef.current;
      if (cur.unlockedCars.includes(carId) || cur.coins < spec.price) return;
      updateSave((prev) => ({
        ...prev,
        coins: prev.coins - spec.price,
        unlockedCars: [...prev.unlockedCars, carId],
        selectedCarId: carId,
      }));
      const eng = engineRef.current;
      if (eng) {
        eng.sound.playUnlock();
        eng.setCar(carId, true);
      }
    },
    [updateSave]
  );

  const handleToggleMute = useCallback(() => {
    updateSave((prev) => {
      const muted = !prev.muted;
      engineRef.current?.setMuted(muted);
      return { ...prev, muted };
    });
  }, [updateSave]);

  const handleChangeTimeOfDay = useCallback(
    (tod: TimeOfDay) => {
      engineRef.current?.sound.playClick();
      engineRef.current?.applyAtmosphere(tod);
      updateSave((prev) => ({ ...prev, timeOfDay: tod }));
    },
    [updateSave]
  );

  const handleInputChange = useCallback((partial: Partial<InputState>) => {
    engineRef.current?.setInput(partial);
  }, []);

  const touchSteer = useMemo<TouchSteerHandlers>(
    () => ({
      begin: (x, y, t) => engineRef.current?.beginTouchSteer(x, y, t),
      move: (x, y, t) => engineRef.current?.moveTouchSteer(x, y, t),
      end: (t, cancelled) => engineRef.current?.endTouchSteer(t, cancelled),
    }),
    []
  );

  const handleTogglePause = useCallback(() => {
    engineRef.current?.sound.playClick();
    engineRef.current?.togglePause();
  }, []);

  const handleToggleTouchControls = useCallback(() => {
    engineRef.current?.sound.playClick();
    setShowTouchControls((v) => !v);
  }, []);

  const handleOpenLeaderboard = useCallback(() => {
    engineRef.current?.sound.playClick();
    setShowLeaderboard(true);
  }, []);

  const handleCloseLeaderboard = useCallback(() => {
    engineRef.current?.sound.playClick();
    setShowLeaderboard(false);
  }, []);

  const handleDragOrbit = useCallback((dx: number) => {
    engineRef.current?.rotateGarageCamera(dx);
  }, []);

  // Keyboard controls (registered once; reads dynamic state via refs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const eng = engineRef.current;
      if (!eng) return;
      const code = e.code;

      if (
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'Space'
      ) {
        e.preventDefault();
      }

      const p = phaseRef.current;

      if (p === 'playing') {
        if (e.repeat) return;
        if (code === 'ArrowLeft' || code === 'KeyA') eng.setInput(KEY_LEFT_ON);
        else if (code === 'ArrowRight' || code === 'KeyD') eng.setInput(KEY_RIGHT_ON);
        else if (code === 'ArrowUp' || code === 'KeyW') eng.setInput(KEY_UP_ON);
        else if (code === 'ArrowDown' || code === 'KeyS') eng.setInput(KEY_DOWN_ON);
        else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'Space') {
          eng.setInput(KEY_NITRO_ON);
        } else if (code === 'Escape' || code === 'KeyP') {
          eng.sound.playClick();
          eng.togglePause();
        } else if (code === 'KeyM') {
          handleToggleMute();
        }
        return;
      }

      if (e.repeat && (code === 'Escape' || code === 'KeyP' || code === 'KeyR' || code === 'Enter')) {
        return;
      }

      if (code === 'Escape' || code === 'KeyP') {
        if (showLeaderboardRef.current) {
          setShowLeaderboard(false);
        } else if (p === 'paused') {
          eng.sound.playClick();
          eng.togglePause();
        } else if (p === 'garage') {
          handleBackToMenu();
        }
        return;
      }

      if (code === 'KeyM') {
        handleToggleMute();
        return;
      }

      if (p === 'menu' && !showLeaderboardRef.current) {
        if (code === 'Enter' || code === 'Space') {
          handlePlay(false);
        }
        return;
      }

      if (p === 'garage') {
        const curViewed = viewedCarIdRef.current;
        if (code === 'ArrowLeft' || code === 'KeyA') {
          const i = CAR_CATALOG.findIndex((c) => c.id === curViewed);
          handleViewCar(CAR_CATALOG[(i - 1 + CAR_CATALOG.length) % CAR_CATALOG.length].id);
        } else if (code === 'ArrowRight' || code === 'KeyD') {
          const i = CAR_CATALOG.findIndex((c) => c.id === curViewed);
          handleViewCar(CAR_CATALOG[(i + 1) % CAR_CATALOG.length].id);
        } else if (code === 'Enter') {
          if (saveRef.current.unlockedCars.includes(curViewed)) {
            if (saveRef.current.selectedCarId !== curViewed) {
              handleEquipCar(curViewed);
              saveRef.current = { ...saveRef.current, selectedCarId: curViewed };
            }
            handlePlay(false);
          }
        }
        return;
      }

      if (p === 'gameover') {
        if (code === 'Enter' || code === 'Space' || code === 'KeyR') {
          handlePlay(true);
        }
        return;
      }

      if (p === 'paused' && code === 'KeyR') {
        handlePlay(true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const eng = engineRef.current;
      if (!eng) return;
      const code = e.code;
      if (code === 'ArrowLeft' || code === 'KeyA') eng.setInput(KEY_LEFT_OFF);
      else if (code === 'ArrowRight' || code === 'KeyD') eng.setInput(KEY_RIGHT_OFF);
      else if (code === 'ArrowUp' || code === 'KeyW') eng.setInput(KEY_UP_OFF);
      else if (code === 'ArrowDown' || code === 'KeyS') eng.setInput(KEY_DOWN_OFF);
      else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'Space') {
        eng.setInput(KEY_NITRO_OFF);
      }
    };

    const onBlur = () => {
      engineRef.current?.clearInputs();
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [handleBackToMenu, handleEquipCar, handlePlay, handleToggleMute, handleViewCar]);

  const selectedCar = useMemo(
    () => getCarSpec(save.selectedCarId),
    [save.selectedCarId]
  );

  const canUnlockAny = useMemo(
    () =>
      CAR_CATALOG.some(
        (c) => !save.unlockedCars.includes(c.id) && save.coins >= c.price
      ),
    [save.coins, save.unlockedCars]
  );

  if (webglError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-950 p-6 text-center text-white">
        <div className="max-w-sm rounded-2xl border border-white/15 bg-slate-900 p-6">
          <h1 className="font-display mb-2 text-2xl font-bold text-amber-300 uppercase italic">
            HIGHWAY LEGENDS
          </h1>
          <p className="text-sm text-slate-300">
            WebGL 3D graphics are required to play. Please enable hardware acceleration
            or try a modern browser.
          </p>
          <p className="mt-2 text-xs text-slate-500">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full touch-none overflow-hidden bg-[#182942]">
      {/* Full-screen Three.js 3D Viewport (includes pure WebGL speed lines & nitro vignette) */}
      <div ref={mountRef} className="fixed inset-0 z-0 h-full w-full touch-none" />

      {/* Start Menu */}
      {phase === 'menu' && (
        <StartMenu
          selectedCar={selectedCar}
          coins={save.coins}
          bestScore={save.bestScore}
          muted={save.muted}
          timeOfDay={save.timeOfDay}
          onPlay={handlePlaySmooth}
          onOpenGarage={handleOpenGarage}
          onOpenLeaderboard={handleOpenLeaderboard}
          onToggleMute={handleToggleMute}
          onChangeTimeOfDay={handleChangeTimeOfDay}
        />
      )}

      {/* Garage 3D Showcase */}
      {phase === 'garage' && (
        <GarageOverlay
          viewedCarId={viewedCarId}
          selectedCarId={save.selectedCarId}
          unlockedCars={save.unlockedCars}
          coins={save.coins}
          onSelectView={handleViewCar}
          onUnlock={handleUnlockCar}
          onEquip={handleEquipCar}
          onRace={handlePlaySmooth}
          onBack={handleBackToMenu}
          onDragOrbit={handleDragOrbit}
        />
      )}

      {/* Active Race & Crash HUD (direct DOM-ref updates; zero steady-state React re-renders) */}
      {(phase === 'playing' || phase === 'crashing' || phase === 'paused') && (
        <HUD
          phase={phase}
          subscribeHud={subscribeHud}
          muted={save.muted}
          showTouchControls={showTouchControls}
          onToggleMute={handleToggleMute}
          onPause={handleTogglePause}
          onInputChange={handleInputChange}
          touchSteer={touchSteer}
        />
      )}

      {/* Pause Overlay */}
      {phase === 'paused' && (
        <PauseOverlay
          score={pausedStats.score}
          distance={pausedStats.distance}
          muted={save.muted}
          timeOfDay={save.timeOfDay}
          showTouchControls={showTouchControls}
          onResume={handleTogglePause}
          onRestart={handleRestart}
          onMenu={handleBackToMenu}
          onToggleMute={handleToggleMute}
          onToggleTouchControls={handleToggleTouchControls}
          onChangeTimeOfDay={handleChangeTimeOfDay}
        />
      )}

      {/* Game Over Overlay */}
      {phase === 'gameover' && lastSummary && (
        <GameOverOverlay
          summary={lastSummary}
          highScores={save.highScores}
          totalCoins={save.coins}
          canUnlockAny={canUnlockAny}
          onRestart={handleRestart}
          onGarage={handleOpenGarage}
          onMenu={handleBackToMenu}
        />
      )}

      {/* Local High Scores Modal (from Start Menu) */}
      {showLeaderboard && (
        <LeaderboardModal
          highScores={save.highScores}
          bestDistance={save.bestDistance}
          onClose={handleCloseLeaderboard}
        />
      )}
    </div>
  );
}

export default App;
