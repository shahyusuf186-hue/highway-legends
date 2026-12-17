import React from 'react';
import {
  Gamepad2,
  Home,
  Moon,
  Play,
  RotateCcw,
  Sun,
  Sunset,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { TimeOfDay } from '../game/types';

interface PauseOverlayProps {
  score: number;
  distance: number;
  muted: boolean;
  timeOfDay: TimeOfDay;
  showTouchControls: boolean;
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
  onToggleMute: () => void;
  onToggleTouchControls: () => void;
  onChangeTimeOfDay: (tod: TimeOfDay) => void;
}

export const PauseOverlay: React.FC<PauseOverlayProps> = React.memo(function PauseOverlay({
  score,
  distance,
  muted,
  timeOfDay,
  showTouchControls,
  onResume,
  onRestart,
  onMenu,
  onToggleMute,
  onToggleTouchControls,
  onChangeTimeOfDay,
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-md">
      <div className="animate-panel-in w-full max-w-sm rounded-2xl border border-white/20 bg-slate-900/90 p-6 shadow-2xl">
        <div className="mb-1 text-center text-[11px] font-bold tracking-[0.28em] text-amber-300 uppercase">
          Race Paused
        </div>
        <h2 className="font-display mb-4 text-center text-3xl font-bold tracking-wider text-white uppercase italic">
          Pit Stop
        </h2>

        {/* Current run snapshot */}
        <div className="mb-5 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-slate-950/60 p-3 text-center">
          <div>
            <div className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
              Score
            </div>
            <div className="font-display font-hud text-xl font-bold text-white">
              {score.toLocaleString()}
            </div>
          </div>
          <div className="border-l border-white/10">
            <div className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
              Distance
            </div>
            <div className="font-display font-hud text-xl font-bold text-white">
              {distance >= 1000 ? `${(distance / 1000).toFixed(2)} km` : `${distance} m`}
            </div>
          </div>
        </div>

        {/* Primary Actions */}
        <div className="mb-5 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="skew-panel flex w-full items-center justify-center border border-amber-200 bg-gradient-to-r from-amber-400 via-orange-500 to-red-500 py-3 font-display text-lg font-bold tracking-wider text-slate-950 uppercase italic shadow-lg transition hover:brightness-110 active:scale-95"
          >
            <span className="unskew flex items-center gap-2">
              <Play className="h-5 w-5 fill-slate-950" />
              Resume
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onRestart}
              className="skew-panel flex items-center justify-center border border-white/20 bg-white/10 py-2.5 font-display text-sm font-bold tracking-wider text-white uppercase transition hover:bg-white/20 active:scale-95"
            >
              <span className="unskew flex items-center gap-1.5">
                <RotateCcw className="h-4 w-4 text-amber-300" />
                Restart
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

        {/* Quick Settings */}
        <div className="space-y-2.5 border-t border-white/10 pt-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold tracking-wider text-slate-300 uppercase">
              Atmosphere
            </span>
            <div className="flex gap-1 rounded-lg bg-slate-950/70 p-1">
              {(
                [
                  ['golden', <Sunset key="g" className="h-3.5 w-3.5" />, 'Sunset'],
                  ['noon', <Sun key="n" className="h-3.5 w-3.5" />, 'Day'],
                  ['dusk', <Moon key="d" className="h-3.5 w-3.5" />, 'Dusk'],
                ] as const
              ).map(([id, icon, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangeTimeOfDay(id)}
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold transition ${
                    timeOfDay === id
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onToggleMute}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-slate-950/60 py-2 text-xs font-bold tracking-wider text-slate-200 uppercase hover:bg-white/10"
            >
              {muted ? <VolumeX className="h-4 w-4 text-red-400" /> : <Volume2 className="h-4 w-4 text-emerald-400" />}
              {muted ? 'Sound Off' : 'Sound On'}
            </button>

            <button
              type="button"
              onClick={onToggleTouchControls}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-slate-950/60 py-2 text-xs font-bold tracking-wider text-slate-200 uppercase hover:bg-white/10"
            >
              <Gamepad2
                className={`h-4 w-4 ${showTouchControls ? 'text-cyan-400' : 'text-slate-400'}`}
              />
              {showTouchControls ? 'Touch On' : 'Touch Off'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
