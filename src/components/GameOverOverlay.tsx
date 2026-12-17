import React, { useEffect, useRef } from 'react';
import {
  CarFront,
  Coins,
  Crown,
  Gauge,
  Home,
  RotateCcw,
  Route,
  Trophy,
  Zap,
} from 'lucide-react';
import { HighScoreEntry, RunSummary } from '../game/types';

interface GameOverOverlayProps {
  summary: RunSummary;
  highScores: HighScoreEntry[];
  totalCoins: number;
  canUnlockAny: boolean;
  onRestart: () => void;
  onGarage: () => void;
  onMenu: () => void;
}

function fmtDist(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m} m`;
}

export const GameOverOverlay: React.FC<GameOverOverlayProps> = React.memo(function GameOverOverlay({
  summary,
  highScores,
  totalCoins,
  canUnlockAny,
  onRestart,
  onGarage,
  onMenu,
}) {
  const scoreElRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scoreElRef.current;
    if (!el) return;
    const target = summary.score;
    const start = performance.now();
    const dur = 680;
    let raf = 0;
    let lastShown = -1;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      const val = Math.round(target * eased);
      if (val !== lastShown) {
        lastShown = val;
        el.textContent = val.toLocaleString();
      }
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [summary.score]);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/72 p-3 sm:backdrop-blur-sm sm:p-6">
      <div className="animate-panel-in max-h-[92vh] w-full max-w-md touch-pan-y overscroll-contain overflow-y-auto rounded-2xl border border-white/20 bg-slate-900/92 p-5 shadow-2xl sm:p-6">
        {/* Header */}
        <div className="mb-3 text-center">
          {summary.isNewBest ? (
            <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-amber-400/20 px-3 py-0.5 text-[11px] font-bold tracking-[0.22em] text-amber-200 uppercase">
              <Crown className="h-3.5 w-3.5 text-amber-300" />
              New High Score!
            </div>
          ) : (
            <div className="text-[11px] font-bold tracking-[0.26em] text-red-400 uppercase">
              Wrecked · {summary.carName}
            </div>
          )}
          <div
            ref={scoreElRef}
            className="font-display font-hud title-chrome text-5xl leading-tight font-bold italic sm:text-6xl"
          >
            0
          </div>
          <div className="text-[11px] font-bold tracking-[0.22em] text-slate-400 uppercase">
            Final Score
          </div>
        </div>

        {/* Stat Tiles */}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-slate-950/60 p-2.5 text-center">
            <Route className="mx-auto mb-0.5 h-4 w-4 text-sky-400" />
            <div className="font-display font-hud text-base font-bold text-white">
              {fmtDist(summary.distance)}
            </div>
            <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              Distance
            </div>
          </div>

          <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-2.5 text-center">
            <Coins className="mx-auto mb-0.5 h-4 w-4 text-amber-400" />
            <div className="font-display font-hud text-base font-bold text-amber-200">
              +{summary.coinsEarned}
            </div>
            <div className="text-[10px] font-bold tracking-wider text-amber-200/70 uppercase">
              Bank: {totalCoins.toLocaleString()}
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-slate-950/60 p-2.5 text-center">
            <Gauge className="mx-auto mb-0.5 h-4 w-4 text-orange-400" />
            <div className="font-display font-hud text-base font-bold text-white">
              {summary.topSpeedKmh}
            </div>
            <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              Top km/h
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-slate-950/60 p-2.5 text-center">
            <Zap className="mx-auto mb-0.5 h-4 w-4 text-cyan-400" />
            <div className="font-display font-hud text-base font-bold text-white">
              {summary.nearMisses}
            </div>
            <div className="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              Near Miss
            </div>
          </div>
        </div>

        {/* Local High-Score Table */}
        <div className="mb-5 rounded-xl border border-white/10 bg-slate-950/60 p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] font-bold tracking-[0.2em] text-amber-300 uppercase">
            <span className="flex items-center gap-1.5">
              <Trophy className="h-3.5 w-3.5" />
              Top Legends
            </span>
            <span className="text-slate-400">Local Best</span>
          </div>
          {highScores.length === 0 ? (
            <div className="py-2 text-center text-xs text-slate-400">
              Complete a run to set a record.
            </div>
          ) : (
            <div className="space-y-1">
              {highScores.map((entry, idx) => {
                const isCurrent = entry.id === summary.id;
                return (
                  <div
                    key={entry.id}
                    className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                      isCurrent
                        ? 'border border-amber-400/50 bg-amber-400/15 text-amber-100'
                        : 'bg-white/[0.03] text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`font-display w-4 text-center font-bold ${
                          idx === 0
                            ? 'text-amber-300'
                            : idx === 1
                              ? 'text-slate-200'
                              : idx === 2
                                ? 'text-orange-300'
                                : 'text-slate-500'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="font-bold tracking-wide uppercase">
                        {entry.carName}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {fmtDist(entry.distance)}
                      </span>
                    </div>
                    <span className="font-display font-hud text-sm font-bold text-white">
                      {entry.score.toLocaleString()}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onRestart}
            className="skew-panel flex w-full items-center justify-center border border-amber-200 bg-gradient-to-r from-amber-400 via-orange-500 to-red-500 py-3 font-display text-lg font-bold tracking-wider text-slate-950 uppercase italic shadow-lg transition hover:brightness-110 active:scale-95"
          >
            <span className="unskew flex items-center gap-2">
              <RotateCcw className="h-5 w-5 stroke-[2.5]" />
              Race Again
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onGarage}
              className={`skew-panel relative flex items-center justify-center border py-2.5 font-display text-sm font-bold tracking-wider uppercase transition active:scale-95 ${
                canUnlockAny
                  ? 'border-amber-300/70 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30'
                  : 'border-white/20 bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <span className="unskew flex items-center gap-1.5">
                <CarFront className="h-4 w-4 text-amber-300" />
                Garage
                {canUnlockAny && (
                  <span className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={onMenu}
              className="skew-panel flex items-center justify-center border border-white/20 bg-white/10 py-2.5 font-display text-sm font-bold tracking-wider text-white uppercase transition hover:bg-white/20 active:scale-95"
            >
              <span className="unskew flex items-center gap-1.5">
                <Home className="h-4 w-4 text-slate-300" />
                Menu
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
