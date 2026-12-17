import React from 'react';
import {
  CarFront,
  Coins,
  Moon,
  Play,
  Sun,
  Sunset,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CarSpec, TimeOfDay } from '../game/types';

interface StartMenuProps {
  selectedCar: CarSpec;
  coins: number;
  bestScore: number;
  muted: boolean;
  timeOfDay: TimeOfDay;
  onPlay: () => void;
  onOpenGarage: () => void;
  onOpenLeaderboard: () => void;
  onToggleMute: () => void;
  onChangeTimeOfDay: (tod: TimeOfDay) => void;
}

const TOD_OPTIONS: Array<{ id: TimeOfDay; label: string; icon: React.ReactNode }> = [
  { id: 'golden', label: 'Sunset', icon: <Sunset className="h-3.5 w-3.5" /> },
  { id: 'noon', label: 'Day', icon: <Sun className="h-3.5 w-3.5" /> },
  { id: 'dusk', label: 'Twilight', icon: <Moon className="h-3.5 w-3.5" /> },
];

export const StartMenu: React.FC<StartMenuProps> = React.memo(function StartMenu({
  selectedCar,
  coins,
  bestScore,
  muted,
  timeOfDay,
  onPlay,
  onOpenGarage,
  onOpenLeaderboard,
  onToggleMute,
  onChangeTimeOfDay,
}) {
  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between bg-gradient-to-b from-slate-950/45 via-transparent to-slate-950/75">
      {/* Top Utility Strip */}
      <div className="safe-top safe-left safe-right pointer-events-auto flex items-center justify-between gap-2 px-4 pt-4 sm:px-8 sm:pt-6">
        {/* Coins & Best Score pills */}
        <div className="flex items-center gap-2">
          <div className="skew-panel hud-glass border border-amber-300/35 px-3.5 py-1.5">
            <div className="unskew flex items-center gap-1.5">
              <Coins className="h-4 w-4 text-amber-400" />
              <span className="font-display font-hud text-base font-bold text-amber-100 sm:text-lg">
                {coins.toLocaleString()}
              </span>
            </div>
          </div>

          {bestScore > 0 && (
            <div className="skew-panel hud-glass hidden border border-white/20 px-3.5 py-1.5 sm:block">
              <div className="unskew flex items-center gap-1.5">
                <Trophy className="h-4 w-4 text-amber-300" />
                <span className="font-display font-hud text-base font-bold text-white">
                  {bestScore.toLocaleString()}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Time of Day Selector + Audio */}
        <div className="flex items-center gap-2">
          <div className="hud-glass flex items-center rounded-full border border-white/20 p-1">
            {TOD_OPTIONS.map((opt) => {
              const active = timeOfDay === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeTimeOfDay(opt.id)}
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold tracking-wide transition sm:px-3 ${
                    active
                      ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 shadow'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  {opt.icon}
                  <span className="hidden sm:inline">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="hud-glass flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white transition hover:border-white/40 active:scale-95 sm:h-10 sm:w-10"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Floating Hero Title over open sunlit sky — unobstructed center car below */}
      <div className="mt-2 flex flex-col items-center px-4 text-center sm:mt-1">
        <div className="mb-1.5 flex items-center gap-2.5">
          <span className="h-[2px] w-8 bg-gradient-to-r from-transparent to-amber-300 sm:w-12" />
          <span className="title-sub font-display text-[11px] font-bold tracking-[0.34em] text-amber-200 uppercase sm:text-xs">
            Pacific Coast Expressway
          </span>
          <span className="h-[2px] w-8 bg-gradient-to-l from-transparent to-amber-300 sm:w-12" />
        </div>
        <h1 className="title-chrome font-display text-5xl leading-[0.88] font-bold tracking-tight uppercase italic sm:text-7xl md:text-8xl">
          HIGHWAY
          <br />
          LEGENDS
        </h1>
      </div>

      {/* Spacer keeps gleaming cruising 3D supercar centered & visible */}
      <div className="flex-1" />

      {/* Bottom Action Dock */}
      <div className="safe-bottom safe-left safe-right pointer-events-auto flex flex-col items-center gap-3 px-4 pb-6 sm:pb-8">
        {/* Selected vehicle badge */}
        <div className="hud-glass flex items-center gap-2 rounded-full border border-white/20 px-3.5 py-1 text-xs font-bold tracking-[0.18em] text-white/95 uppercase">
          <span
            className="h-2.5 w-2.5 rounded-full border border-white/60"
            style={{ backgroundColor: selectedCar.primaryColor }}
          />
          <span>{selectedCar.name}</span>
          {bestScore > 0 && (
            <span className="text-amber-300 sm:hidden">
              · Best {bestScore.toLocaleString()}
            </span>
          )}
        </div>

        {/* Main CTA Row */}
        <div className="flex w-full max-w-md items-stretch justify-center gap-2.5 sm:max-w-lg sm:gap-3.5">
          <button
            type="button"
            onClick={onOpenGarage}
            className="skew-panel hud-glass flex flex-1 items-center justify-center border border-white/25 px-4 py-3.5 text-white transition hover:border-amber-300/60 active:scale-95"
          >
            <span className="unskew flex items-center gap-2 font-display text-sm font-bold tracking-wider uppercase sm:text-base">
              <CarFront className="h-4 w-4 text-amber-300 sm:h-5 sm:w-5" />
              Garage
            </span>
          </button>

          <button
            type="button"
            onClick={onPlay}
            className="skew-panel group flex flex-[1.55] items-center justify-center border border-amber-200/80 bg-gradient-to-r from-amber-400 via-orange-500 to-red-500 px-6 py-3.5 text-slate-950 shadow-[0_10px_32px_rgba(249,115,22,0.52)] transition hover:brightness-110 active:scale-95 sm:py-4"
          >
            <span className="unskew flex items-center gap-2 font-display text-xl font-bold tracking-wider uppercase italic sm:text-2xl">
              <Play className="h-5 w-5 fill-slate-950 transition-transform group-hover:translate-x-0.5 sm:h-6 sm:w-6" />
              Drive
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenLeaderboard}
            aria-label="High Scores"
            className="skew-panel hud-glass flex items-center justify-center border border-white/25 px-4 py-3.5 text-amber-300 transition hover:border-amber-300/60 active:scale-95 sm:px-5"
          >
            <span className="unskew">
              <Trophy className="h-5 w-5" />
            </span>
          </button>
        </div>

        <div className="hidden text-[11px] font-semibold tracking-[0.2em] text-white/70 uppercase [@media(pointer:fine)]:block">
          A / D or Arrows to Steer · Shift / Space for Nitro
        </div>
        <div className="hidden text-[11px] font-semibold tracking-[0.22em] text-white/75 uppercase [@media(pointer:coarse)]:block">
          Swipe Anywhere to Steer
        </div>
      </div>
    </div>
  );
});
