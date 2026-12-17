import React, { useRef } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  Lock,
  Play,
} from 'lucide-react';
import { CAR_CATALOG } from '../game/constants';

interface GarageOverlayProps {
  viewedCarId: string;
  selectedCarId: string;
  unlockedCars: string[];
  coins: number;
  onSelectView: (carId: string) => void;
  onUnlock: (carId: string) => void;
  onEquip: (carId: string) => void;
  onRace: () => void;
  onBack: () => void;
  onDragOrbit: (deltaX: number) => void;
}

const STAT_ROWS = [
  { key: 'speed', label: 'Top Speed', color: 'from-amber-400 to-orange-500' },
  { key: 'accel', label: 'Accel', color: 'from-emerald-400 to-teal-400' },
  { key: 'handling', label: 'Handling', color: 'from-sky-400 to-blue-500' },
  { key: 'nitro', label: 'Nitro', color: 'from-cyan-300 to-sky-400' },
] as const;

export const GarageOverlay: React.FC<GarageOverlayProps> = React.memo(function GarageOverlay({
  viewedCarId,
  selectedCarId,
  unlockedCars,
  coins,
  onSelectView,
  onUnlock,
  onEquip,
  onRace,
  onBack,
  onDragOrbit,
}) {
  const dragXRef = useRef<number | null>(null);

  const idx = Math.max(
    0,
    CAR_CATALOG.findIndex((c) => c.id === viewedCarId)
  );
  const car = CAR_CATALOG[idx];
  const isUnlocked = unlockedCars.includes(car.id);
  const isEquipped = selectedCarId === car.id;
  const canAfford = coins >= car.price;

  const step = (dir: -1 | 1) => {
    const nextIdx = (idx + dir + CAR_CATALOG.length) % CAR_CATALOG.length;
    onSelectView(CAR_CATALOG[nextIdx].id);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between bg-gradient-to-b from-slate-950/55 via-transparent to-slate-950/85">
      {/* Top Bar */}
      <div className="safe-top safe-left safe-right pointer-events-auto flex items-center justify-between px-4 pt-4 sm:px-8 sm:pt-6">
        <button
          type="button"
          onClick={onBack}
          className="skew-panel hud-glass flex items-center border border-white/25 px-4 py-2 text-white transition hover:border-white/45 active:scale-95"
        >
          <span className="unskew flex items-center gap-1.5 font-display text-sm font-bold tracking-wider uppercase">
            <ArrowLeft className="h-4 w-4" />
            Back
          </span>
        </button>

        <div className="font-display text-lg font-bold tracking-[0.22em] text-white uppercase italic drop-shadow sm:text-2xl">
          Garage
        </div>

        <div className="skew-panel hud-glass border border-amber-300/40 px-3.5 py-1.5">
          <div className="unskew flex items-center gap-1.5">
            <Coins className="h-4 w-4 text-amber-400" />
            <span className="font-display font-hud text-base font-bold text-amber-100 sm:text-lg">
              {coins.toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Center Orbit Area + Left/Right Car Arrows */}
      <div
        className="pointer-events-auto relative flex flex-1 cursor-grab items-center justify-between px-2 active:cursor-grabbing sm:px-6"
        onPointerDown={(e) => {
          dragXRef.current = e.clientX;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
        }}
        onPointerMove={(e) => {
          if (dragXRef.current === null) return;
          const dx = e.clientX - dragXRef.current;
          dragXRef.current = e.clientX;
          onDragOrbit(dx);
        }}
        onPointerUp={() => {
          dragXRef.current = null;
        }}
        onPointerCancel={() => {
          dragXRef.current = null;
        }}
      >
        <button
          type="button"
          aria-label="Previous car"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => step(-1)}
          className="hud-glass flex h-12 w-12 items-center justify-center rounded-full border border-white/25 text-white transition hover:border-white/45 active:scale-90 sm:h-14 sm:w-14"
        >
          <ChevronLeft className="h-7 w-7" />
        </button>

        <div className="hud-glass-soft pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-0.5 text-[10px] font-semibold tracking-[0.2em] text-white/75 uppercase">
          Drag to rotate
        </div>

        <button
          type="button"
          aria-label="Next car"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => step(1)}
          className="hud-glass flex h-12 w-12 items-center justify-center rounded-full border border-white/25 text-white transition hover:border-white/45 active:scale-90 sm:h-14 sm:w-14"
        >
          <ChevronRight className="h-7 w-7" />
        </button>
      </div>

      {/* Bottom Vehicle Spec Card */}
      <div className="safe-bottom safe-left safe-right pointer-events-auto flex justify-center px-3 pb-4 sm:px-6 sm:pb-6">
        <div className="hud-glass w-full max-w-xl rounded-2xl border border-white/20 p-4 sm:p-5">
          {/* Dots */}
          <div className="mb-3 flex items-center justify-center gap-2">
            {CAR_CATALOG.map((c) => {
              const active = c.id === car.id;
              const owned = unlockedCars.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectView(c.id)}
                  aria-label={c.name}
                  className={`h-2 rounded-full transition-all ${
                    active
                      ? 'w-8 bg-amber-400'
                      : owned
                        ? 'w-2.5 bg-white/55 hover:bg-white/80'
                        : 'w-2.5 bg-white/20 hover:bg-white/40'
                  }`}
                />
              );
            })}
          </div>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            {/* Title + Specs */}
            <div className="flex-1">
              <div className="flex items-center gap-2.5">
                <span
                  className="h-3.5 w-3.5 rounded-sm border border-white/60 shadow"
                  style={{ backgroundColor: car.primaryColor }}
                />
                <h2 className="font-display text-2xl font-bold tracking-wide text-white uppercase italic sm:text-3xl">
                  {car.name}
                </h2>
                {!isUnlocked && (
                  <span className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-slate-300 uppercase">
                    <Lock className="h-3 w-3" />
                    Locked
                  </span>
                )}
              </div>
              <p className="mb-3 text-xs font-semibold tracking-wider text-slate-300/85 uppercase">
                {car.tagline}
              </p>

              <div className="grid grid-cols-2 gap-x-5 gap-y-2">
                {STAT_ROWS.map((row) => {
                  const val = car.stats[row.key];
                  return (
                    <div key={row.key}>
                      <div className="mb-0.5 flex justify-between text-[11px] font-bold tracking-wider uppercase">
                        <span className="text-slate-300">{row.label}</span>
                        <span className="font-hud text-white">{val}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-white/10">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r transition-all duration-300 ${row.color}`}
                          style={{ width: `${val}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Action Button(s) */}
            <div className="flex gap-2 sm:w-44 sm:flex-col">
              {!isUnlocked ? (
                <button
                  type="button"
                  disabled={!canAfford}
                  onClick={() => onUnlock(car.id)}
                  className={`skew-panel flex flex-1 items-center justify-center border px-4 py-3 font-display text-base font-bold tracking-wider uppercase transition ${
                    canAfford
                      ? 'border-amber-200 bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 shadow-lg hover:brightness-110 active:scale-95'
                      : 'cursor-not-allowed border-white/15 bg-white/10 text-slate-400'
                  }`}
                >
                  <span className="unskew flex items-center gap-1.5">
                    <Coins className="h-4 w-4" />
                    {car.price.toLocaleString()}
                  </span>
                </button>
              ) : isEquipped ? (
                <button
                  type="button"
                  onClick={onRace}
                  className="skew-panel flex flex-1 items-center justify-center border border-amber-200 bg-gradient-to-r from-amber-400 via-orange-500 to-red-500 px-4 py-3 font-display text-lg font-bold tracking-wider text-slate-950 uppercase italic shadow-lg transition hover:brightness-110 active:scale-95"
                >
                  <span className="unskew flex items-center gap-1.5">
                    <Play className="h-4 w-4 fill-slate-950" />
                    Race
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onEquip(car.id)}
                  className="skew-panel flex flex-1 items-center justify-center border border-emerald-300/70 bg-emerald-500/85 px-4 py-3 font-display text-base font-bold tracking-wider text-slate-950 uppercase transition hover:brightness-110 active:scale-95"
                >
                  <span className="unskew flex items-center gap-1.5">
                    <Check className="h-4 w-4 stroke-[3]" />
                    Select
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
