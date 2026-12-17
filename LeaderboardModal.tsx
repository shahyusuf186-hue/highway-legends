import React from 'react';
import { Trophy, X } from 'lucide-react';
import { HighScoreEntry } from '../game/types';

interface LeaderboardModalProps {
  highScores: HighScoreEntry[];
  bestDistance: number;
  onClose: () => void;
}

function fmtDist(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m} m`;
}

export const LeaderboardModal: React.FC<LeaderboardModalProps> = React.memo(function LeaderboardModal({
  highScores,
  bestDistance,
  onClose,
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/76 p-4 sm:backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="animate-panel-in w-full max-w-sm rounded-2xl border border-white/20 bg-slate-900/95 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-400" />
            <h2 className="font-display text-xl font-bold tracking-wider text-white uppercase italic">
              High Scores
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-200 hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {highScores.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-slate-950/60 py-8 text-center text-sm text-slate-300">
            No runs recorded yet. Hit <span className="font-bold text-amber-300">DRIVE</span> to claim #1!
          </div>
        ) : (
          <div className="space-y-1.5">
            {highScores.map((entry, idx) => (
              <div
                key={entry.id}
                className={`flex items-center justify-between rounded-xl border px-3 py-2.5 ${
                  idx === 0
                    ? 'border-amber-400/45 bg-amber-400/12'
                    : 'border-white/10 bg-slate-950/55'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`font-display w-5 text-center text-base font-bold ${
                      idx === 0
                        ? 'text-amber-300'
                        : idx === 1
                          ? 'text-slate-200'
                          : idx === 2
                            ? 'text-orange-300'
                            : 'text-slate-500'
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <div>
                    <div className="font-display text-sm font-bold tracking-wide text-white uppercase">
                      {entry.carName}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-400">
                      {fmtDist(entry.distance)} · {entry.topSpeedKmh} km/h
                    </div>
                  </div>
                </div>
                <div className="font-display font-hud text-lg font-bold text-amber-200">
                  {entry.score.toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}

        {bestDistance > 0 && (
          <div className="mt-4 text-center text-xs font-semibold tracking-wider text-slate-400 uppercase">
            Longest Run: <span className="text-white">{fmtDist(bestDistance)}</span>
          </div>
        )}
      </div>
    </div>
  );
});
