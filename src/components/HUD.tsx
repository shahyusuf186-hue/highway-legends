import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsUp,
  Coins,
  Flame,
  Pause,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  CalloutEvent,
  GamePhase,
  HudListener,
  HudSnapshot,
  InputState,
  TouchSteerHandlers,
} from '../game/types';

interface HUDProps {
  phase: GamePhase;
  subscribeHud: (listener: HudListener) => () => void;
  muted: boolean;
  showTouchControls: boolean;
  onToggleMute: () => void;
  onPause: () => void;
  onInputChange: (partial: Partial<InputState>) => void;
  touchSteer: TouchSteerHandlers;
}

const RPM_BARS = 14;
const RPM_INDICES = Array.from({ length: RPM_BARS }, (_, i) => i);
const SCALE_X: readonly string[] = Array.from(
  { length: 101 },
  (_, i) => `scaleX(${(i * 0.01).toFixed(2)})`
);

const RPM_BASE = 'h-1.5 flex-1 rounded-[1px] sm:h-2 ';
const RPM_OFF_LOW = RPM_BASE + 'bg-white/15';
const RPM_OFF_MID = RPM_BASE + 'bg-amber-950/60';
const RPM_OFF_HIGH = RPM_BASE + 'bg-red-950/70';
const RPM_ON_GREEN = RPM_BASE + 'bg-emerald-400';
const RPM_ON_CYAN = RPM_BASE + 'bg-cyan-300 sm:shadow-[0_0_5px_#67e8f9]';
const RPM_ON_AMBER = RPM_BASE + 'bg-amber-400 sm:shadow-[0_0_5px_#fbbf24]';
const RPM_ON_RED = RPM_BASE + 'bg-red-500 sm:shadow-[0_0_6px_#ef4444]';

// Fixed min-width prevents panel reflows when digit count crosses 99 -> 100; text-shadow avoids offscreen drop-shadow blur
const SPEED_CLASS_NORMAL =
  'font-display font-hud inline-block min-w-[2.9ch] text-right text-2xl leading-none font-bold italic min-[400px]:text-3xl sm:text-5xl text-white';
const SPEED_CLASS_NITRO =
  'font-display font-hud speed-nitro-glow inline-block min-w-[2.9ch] text-right text-2xl leading-none font-bold italic min-[400px]:text-3xl sm:text-5xl text-cyan-200';

const GEAR_CLASS_NORMAL =
  'flex h-7 w-7 items-center justify-center rounded border text-sm font-bold sm:h-9 sm:w-9 sm:text-lg border-amber-300/60 bg-amber-400/15 text-amber-200';
const GEAR_CLASS_BRAKE =
  'flex h-7 w-7 items-center justify-center rounded border text-sm font-bold sm:h-9 sm:w-9 sm:text-lg border-red-400 bg-red-600/45 text-red-100';

const NITRO_BTN_BASE =
  'pointer-events-auto touch-none group flex w-28 flex-col gap-0.5 text-left min-[400px]:w-36 sm:w-52 ';
const NITRO_LABEL_BASE = 'flex items-center gap-1 ';
const NITRO_FILL_BASE = 'bar-fill h-full w-full ';
const NITRO_FILL_IDLE = NITRO_FILL_BASE + 'bg-slate-600';
const NITRO_FILL_READY = NITRO_FILL_BASE + 'bg-gradient-to-r from-sky-500 to-cyan-300';
const NITRO_FILL_ACTIVE =
  NITRO_FILL_BASE + 'bg-gradient-to-r from-cyan-300 via-white to-sky-300';

const TOUCH_NITRO_BASE =
  'pointer-events-auto touch-none select-none relative flex h-12 w-[78px] items-center justify-center gap-1 overflow-visible rounded-xl border font-display text-[11px] font-bold tracking-widest uppercase transition-transform duration-75 min-[400px]:h-12 min-[400px]:w-24 min-[400px]:text-xs sm:h-[52px] sm:w-28 sm:text-sm data-[pressed=true]:scale-95 ';
const TOUCH_NITRO_IDLE = TOUCH_NITRO_BASE + 'hud-glass-soft border-white/20 text-slate-400';
const TOUCH_NITRO_READY =
  TOUCH_NITRO_BASE +
  'border-cyan-300 bg-cyan-500/45 text-white shadow-[0_6px_18px_rgba(0,0,0,0.34)]';
const TOUCH_NITRO_ACTIVE =
  TOUCH_NITRO_BASE +
  'scale-95 border-white bg-cyan-400/90 text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.88)]';

const SWIPE_CUE_BASE =
  'pointer-events-none fixed top-[44%] z-10 flex items-center opacity-0 will-change-transform ';

const CALLOUT_TONES = {
  gold: 'border-amber-300/80 bg-amber-950/85 text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.35)]',
  cyan: 'border-cyan-300/85 bg-cyan-950/85 text-cyan-100 shadow-[0_0_24px_rgba(34,211,238,0.4)]',
  orange:
    'border-orange-400/85 bg-orange-950/85 text-orange-100 shadow-[0_0_20px_rgba(249,115,22,0.38)]',
  emerald:
    'border-emerald-300/85 bg-emerald-950/85 text-emerald-100 shadow-[0_0_20px_rgba(16,185,129,0.38)]',
} as const;

let hasSwipedOnce = false;

/** Fast comma integer formatter avoiding Intl.NumberFormat overhead on the HUD hot path. */
function formatInt(n: number): string {
  const s = String(n | 0);
  const len = s.length;
  if (len <= 3) return s;
  let out = '';
  const rem = len % 3;
  if (rem > 0) out = s.slice(0, rem);
  for (let i = rem; i < len; i += 3) {
    if (out.length > 0) out += ',';
    out += s.slice(i, i + 3);
  }
  return out;
}

function getRpmBarClass(idx: number, active: boolean, nitroActive: boolean): string {
  if (idx >= 11) return active ? RPM_ON_RED : RPM_OFF_HIGH;
  if (idx >= 8) return active ? RPM_ON_AMBER : RPM_OFF_MID;
  if (!active) return RPM_OFF_LOW;
  return nitroActive ? RPM_ON_CYAN : RPM_ON_GREEN;
}

interface HoldControl {
  handlers: React.DOMAttributes<HTMLButtonElement>;
  reset: (el: HTMLButtonElement | null) => void;
}

/** Mutate the existing Text node in place to avoid DOM child-list replacement churn. */
function setText(el: HTMLElement | null, value: string): void {
  if (!el) return;
  const first = el.firstChild;
  if (first && first.nodeType === 3) {
    if (first.nodeValue !== value) first.nodeValue = value;
  } else {
    el.textContent = value;
  }
}

/** Multi-touch-safe press-and-hold pointer binding with per-button pointerId isolation & zero allocations. */
function makeHoldControl(
  key: 'up' | 'down' | 'nitro',
  onInputChange: (partial: Partial<InputState>) => void
): HoldControl {
  let activeId: number | null = null;
  const patchOn: Partial<InputState> = { [key]: true };
  const patchOff: Partial<InputState> = { [key]: false };
  const setPressed = (el: HTMLButtonElement | null, active: boolean) => {
    const want = active ? 'true' : 'false';
    if (el && el.dataset.pressed !== want) {
      el.dataset.pressed = want;
    }
    onInputChange(active ? patchOn : patchOff);
  };
  return {
    handlers: {
      onPointerDown: (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (activeId !== null && activeId !== e.pointerId) return;
        activeId = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture unsupported
        }
        setPressed(e.currentTarget, true);
      },
      onPointerUp: (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeId !== e.pointerId) return;
        activeId = null;
        setPressed(e.currentTarget, false);
      },
      onPointerCancel: (e) => {
        if (activeId !== e.pointerId) return;
        activeId = null;
        setPressed(e.currentTarget, false);
      },
      onLostPointerCapture: (e) => {
        if (activeId !== e.pointerId) return;
        activeId = null;
        setPressed(e.currentTarget, false);
      },
      onContextMenu: (e) => e.preventDefault(),
    },
    reset: (el) => {
      activeId = null;
      if (el) el.dataset.pressed = 'false';
    },
  };
}

interface PrevHudCache {
  score: number;
  distKey: number;
  coins: number;
  speed: number;
  gear: number;
  litBars: number;
  nitro: number;
  nitroActive: boolean;
  nitroReady: boolean;
  braking: boolean;
  combo: number;
  comboPct: number;
  isNewBest: boolean;
  calloutId: number;
  crashFlashId: number;
  scrapeFlashId: number;
  swipeSeq: number;
  leftCueParity: boolean;
  rightCueParity: boolean;
}

function createEmptyCache(): PrevHudCache {
  return {
    score: -1,
    distKey: -1,
    coins: -1,
    speed: -1,
    gear: -1,
    litBars: -1,
    nitro: -1,
    nitroActive: false,
    nitroReady: false,
    braking: false,
    combo: -1,
    comboPct: -1,
    isNewBest: false,
    calloutId: -1,
    crashFlashId: -1,
    scrapeFlashId: -1,
    swipeSeq: -1,
    leftCueParity: false,
    rightCueParity: false,
  };
}

export const HUD: React.FC<HUDProps> = React.memo(function HUD({
  phase,
  subscribeHud,
  muted,
  showTouchControls,
  onToggleMute,
  onPause,
  onInputChange,
  touchSteer,
}) {
  // Only discrete, rare UI events trigger local React updates
  const [callout, setCallout] = useState<CalloutEvent | null>(null);
  const [crashFlashId, setCrashFlashId] = useState(0);
  const [scrapeFlashId, setScrapeFlashId] = useState(0);
  const [showKeyHint, setShowKeyHint] = useState(true);
  const [showSwipeHint] = useState(() => !hasSwipedOnce);

  // Full-screen swipe steering surface & direct DOM telemetry refs
  const swipeLayerRef = useRef<HTMLDivElement | null>(null);
  const swipeHintRef = useRef<HTMLDivElement | null>(null);
  const leftCueRef = useRef<HTMLDivElement | null>(null);
  const rightCueRef = useRef<HTMLDivElement | null>(null);
  const accelBtnRef = useRef<HTMLButtonElement | null>(null);
  const brakeBtnRef = useRef<HTMLButtonElement | null>(null);
  const nitroBtnDesktopRef = useRef<HTMLButtonElement | null>(null);
  const nitroTouchBtnRef = useRef<HTMLButtonElement | null>(null);
  const nitroTouchGlowRef = useRef<HTMLSpanElement | null>(null);
  const scoreElRef = useRef<HTMLDivElement | null>(null);
  const scoreLabelElRef = useRef<HTMLDivElement | null>(null);
  const distElRef = useRef<HTMLDivElement | null>(null);
  const coinsElRef = useRef<HTMLSpanElement | null>(null);
  const comboWrapElRef = useRef<HTMLDivElement | null>(null);
  const comboTextElRef = useRef<HTMLSpanElement | null>(null);
  const comboFillElRef = useRef<HTMLDivElement | null>(null);
  const speedElRef = useRef<HTMLSpanElement | null>(null);
  const gearBoxElRef = useRef<HTMLDivElement | null>(null);
  const gearTextElRef = useRef<HTMLSpanElement | null>(null);
  const nitroLabelElRef = useRef<HTMLSpanElement | null>(null);
  const nitroPctElRef = useRef<HTMLSpanElement | null>(null);
  const nitroFillElRef = useRef<HTMLDivElement | null>(null);
  const rpmRefs = useRef<Array<HTMLDivElement | null>>(new Array(RPM_BARS).fill(null));

  const prevRef = useRef<PrevHudCache>(createEmptyCache());
  const latestHudRef = useRef<Readonly<HudSnapshot> | null>(null);

  const isPlaying = phase === 'playing';

  const holdControls = useMemo(
    () => ({
      accel: makeHoldControl('up', onInputChange),
      brake: makeHoldControl('down', onInputChange),
      nitro: makeHoldControl('nitro', onInputChange),
    }),
    [onInputChange]
  );

  const stopProp = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
  }, []);

  // Desktop keycap hint fade timer
  useEffect(() => {
    const t = window.setTimeout(() => setShowKeyHint(false), 6500);
    return () => window.clearTimeout(t);
  }, []);

  // Auto-fade mobile swipe hint after 4.2s if the player hasn't already swiped
  useEffect(() => {
    if (!isPlaying || !showTouchControls || !showSwipeHint) return;
    const t = window.setTimeout(() => {
      if (swipeHintRef.current) swipeHintRef.current.style.opacity = '0';
    }, 4200);
    return () => window.clearTimeout(t);
  }, [isPlaying, showTouchControls, showSwipeHint]);

  // Reset pressed visual flags whenever window loses focus or leaves playing
  useEffect(() => {
    const resetAll = () => {
      holdControls.accel.reset(accelBtnRef.current);
      holdControls.brake.reset(brakeBtnRef.current);
      holdControls.nitro.reset(nitroBtnDesktopRef.current);
      holdControls.nitro.reset(nitroTouchBtnRef.current);
    };
    if (!isPlaying) {
      resetAll();
      return;
    }
    window.addEventListener('blur', resetAll);
    return () => window.removeEventListener('blur', resetAll);
  }, [isPlaying, holdControls]);

  // Native low-latency full-screen swipe & continuous drag steering + scroll prevention
  useEffect(() => {
    const el = swipeLayerRef.current;
    if (!isPlaying || !el) return;

    let activePointerId: number | null = null;
    let activeIsMouse = false;

    const finishGesture = (timeMs: number, cancelled: boolean) => {
      if (activePointerId === null) return;
      const pid = activePointerId;
      activePointerId = null;
      activeIsMouse = false;
      try {
        if (typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(pid)) {
          el.releasePointerCapture(pid);
        }
      } catch {
        // Ignore if capture already released
      }
      touchSteer.end(timeMs, cancelled);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.cancelable) e.preventDefault();
      // Ignore extra fingers while already steering so stray touches/palm never hijack control
      if (activePointerId !== null) return;
      activePointerId = e.pointerId;
      activeIsMouse = e.pointerType === 'mouse';
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Fallback: window pointerup/cancel listener still catches release
      }
      const ts = e.timeStamp > 0 ? e.timeStamp : performance.now();
      touchSteer.begin(e.clientX, e.clientY, ts);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      const fallbackTs = e.timeStamp > 0 ? e.timeStamp : performance.now();
      if (activeIsMouse && (e.buttons & 1) === 0) {
        finishGesture(fallbackTs, false);
        return;
      }
      // Consume coalesced samples on 120Hz/240Hz Android touch digitizers for minimal input lag
      if (typeof e.getCoalescedEvents === 'function') {
        const list = e.getCoalescedEvents();
        const len = list.length;
        if (len > 0) {
          for (let i = 0; i < len; i++) {
            const ev = list[i];
            touchSteer.move(ev.clientX, ev.clientY, ev.timeStamp > 0 ? ev.timeStamp : fallbackTs);
          }
          return;
        }
      }
      touchSteer.move(e.clientX, e.clientY, fallbackTs);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      if (e.cancelable) e.preventDefault();
      finishGesture(e.timeStamp > 0 ? e.timeStamp : performance.now(), false);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      finishGesture(e.timeStamp > 0 ? e.timeStamp : performance.now(), true);
    };

    const onLostCapture = (e: PointerEvent) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      finishGesture(e.timeStamp > 0 ? e.timeStamp : performance.now(), false);
    };

    // Fallback for legacy Android WebViews lacking PointerEvent
    let activeTouchId: number | null = null;
    const onTouchStartFallback = (e: TouchEvent) => {
      if (activeTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      activeTouchId = t.identifier;
      touchSteer.begin(t.clientX, t.clientY, e.timeStamp > 0 ? e.timeStamp : performance.now());
    };
    const onTouchMoveFallback = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
      if (activeTouchId === null) return;
      const list = e.changedTouches;
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (t.identifier === activeTouchId) {
          touchSteer.move(t.clientX, t.clientY, e.timeStamp > 0 ? e.timeStamp : performance.now());
          return;
        }
      }
    };
    const onTouchEndFallback = (e: TouchEvent) => {
      if (activeTouchId === null) return;
      const list = e.changedTouches;
      for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === activeTouchId) {
          activeTouchId = null;
          touchSteer.end(
            e.timeStamp > 0 ? e.timeStamp : performance.now(),
            e.type === 'touchcancel'
          );
          return;
        }
      }
    };

    // Explicit non-passive scroll / pull-to-refresh / pinch / long-press guards while racing
    const preventScroll = (e: TouchEvent) => {
      if (e.cancelable && !e.defaultPrevented) e.preventDefault();
    };
    const preventDefault = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };
    const onBlur = () => {
      finishGesture(performance.now(), true);
      if (activeTouchId !== null) {
        activeTouchId = null;
        touchSteer.end(performance.now(), true);
      }
    };

    const supportsPointer = typeof window.PointerEvent !== 'undefined';
    if (supportsPointer) {
      el.addEventListener('pointerdown', onPointerDown, { passive: false });
      el.addEventListener('pointermove', onPointerMove, { passive: true });
      el.addEventListener('pointerup', onPointerUp, { passive: false });
      el.addEventListener('pointercancel', onPointerCancel, { passive: true });
      el.addEventListener('lostpointercapture', onLostCapture, { passive: true });
      window.addEventListener('pointerup', onPointerUp, { passive: true });
      window.addEventListener('pointercancel', onPointerCancel, { passive: true });
    } else {
      el.addEventListener('touchstart', onTouchStartFallback, { passive: true });
      el.addEventListener('touchmove', onTouchMoveFallback, { passive: false });
      el.addEventListener('touchend', onTouchEndFallback, { passive: true });
      el.addEventListener('touchcancel', onTouchEndFallback, { passive: true });
    }

    // Single non-passive window touchmove guard (paired with touch-action: none on all layers)
    window.addEventListener('touchmove', preventScroll, { passive: false });
    window.addEventListener('contextmenu', preventDefault, { passive: false });
    window.addEventListener('gesturestart', preventDefault, { passive: false });
    window.addEventListener('blur', onBlur);

    return () => {
      finishGesture(performance.now(), true);
      if (activeTouchId !== null) {
        activeTouchId = null;
        touchSteer.end(performance.now(), true);
      }
      if (supportsPointer) {
        el.removeEventListener('pointerdown', onPointerDown);
        el.removeEventListener('pointermove', onPointerMove);
        el.removeEventListener('pointerup', onPointerUp);
        el.removeEventListener('pointercancel', onPointerCancel);
        el.removeEventListener('lostpointercapture', onLostCapture);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
      } else {
        el.removeEventListener('touchstart', onTouchStartFallback);
        el.removeEventListener('touchmove', onTouchMoveFallback);
        el.removeEventListener('touchend', onTouchEndFallback);
        el.removeEventListener('touchcancel', onTouchEndFallback);
      }
      window.removeEventListener('touchmove', preventScroll);
      window.removeEventListener('contextmenu', preventDefault);
      window.removeEventListener('gesturestart', preventDefault);
      window.removeEventListener('blur', onBlur);
    };
  }, [isPlaying, touchSteer]);

  const applyHud = useCallback((hud: Readonly<HudSnapshot>, forceDom = false) => {
    latestHudRef.current = hud;
    const prev = prevRef.current;

    if (forceDom || hud.score !== prev.score) {
      prev.score = hud.score;
      setText(scoreElRef.current, formatInt(hud.score));
    }

    if (forceDom || hud.isNewBest !== prev.isNewBest) {
      prev.isNewBest = hud.isNewBest;
      setText(scoreLabelElRef.current, hud.isNewBest ? '★ New Best' : 'Score');
    }

    const dist = hud.distance;
    const distKey = dist < 1000 ? dist : 1000 + Math.floor(dist / 10);
    if (forceDom || distKey !== prev.distKey) {
      prev.distKey = distKey;
      setText(distElRef.current, dist < 1000 ? `${dist} m` : `${(dist / 1000).toFixed(2)} km`);
    }

    if (forceDom || hud.coinsRun !== prev.coins) {
      prev.coins = hud.coinsRun;
      setText(coinsElRef.current, String(hud.coinsRun));
    }

    const showCombo = hud.combo > 1 && hud.phase === 'playing';
    const comboState = showCombo ? hud.combo : 1;
    if (forceDom || comboState !== prev.combo) {
      prev.combo = comboState;
      if (comboWrapElRef.current) {
        comboWrapElRef.current.style.display = showCombo ? 'block' : 'none';
      }
      if (showCombo) {
        setText(comboTextElRef.current, `COMBO x${hud.combo}`);
      }
    }

    if (showCombo) {
      const pct = Math.max(0, Math.min(100, Math.round(hud.comboTimerNorm * 100)));
      if (forceDom || pct !== prev.comboPct) {
        prev.comboPct = pct;
        if (comboFillElRef.current) {
          comboFillElRef.current.style.transform = SCALE_X[pct];
        }
      }
    }

    if (forceDom || hud.speedKmh !== prev.speed) {
      prev.speed = hud.speedKmh;
      setText(speedElRef.current, String(hud.speedKmh));
    }

    if (forceDom || hud.gear !== prev.gear) {
      prev.gear = hud.gear;
      setText(gearTextElRef.current, String(hud.gear));
    }

    if (forceDom || hud.braking !== prev.braking) {
      prev.braking = hud.braking;
      if (gearBoxElRef.current) {
        gearBoxElRef.current.className = hud.braking ? GEAR_CLASS_BRAKE : GEAR_CLASS_NORMAL;
      }
    }

    // Diff-update only the RPM LED bars whose lit/color state actually flipped
    const litBars = Math.round(hud.rpmNorm * RPM_BARS);
    const nitroActive = hud.nitroActive;
    const nitroReady = hud.nitro >= 14;
    if (forceDom || prev.litBars < 0) {
      const bars = rpmRefs.current;
      for (let i = 0; i < RPM_BARS; i++) {
        const el = bars[i];
        if (el) el.className = getRpmBarClass(i, i < litBars, nitroActive);
      }
      prev.litBars = litBars;
    } else if (litBars !== prev.litBars || nitroActive !== prev.nitroActive) {
      const bars = rpmRefs.current;
      const start = nitroActive !== prev.nitroActive ? 0 : Math.min(prev.litBars, litBars);
      const end = Math.max(
        prev.litBars,
        litBars,
        nitroActive !== prev.nitroActive ? Math.min(8, litBars) : 0
      );
      for (let i = start; i < end; i++) {
        const el = bars[i];
        if (el) el.className = getRpmBarClass(i, i < litBars, nitroActive);
      }
      prev.litBars = litBars;
    }

    const nitroPct = Math.max(0, Math.min(100, hud.nitro));
    if (forceDom || nitroPct !== prev.nitro) {
      prev.nitro = nitroPct;
      setText(nitroPctElRef.current, `${nitroPct}%`);
      if (nitroFillElRef.current) {
        nitroFillElRef.current.style.transform = SCALE_X[nitroPct];
      }
    }

    if (forceDom || nitroActive !== prev.nitroActive || nitroReady !== prev.nitroReady) {
      if (speedElRef.current) {
        speedElRef.current.className = nitroActive ? SPEED_CLASS_NITRO : SPEED_CLASS_NORMAL;
      }
      if (nitroBtnDesktopRef.current) {
        nitroBtnDesktopRef.current.className =
          NITRO_BTN_BASE + (nitroReady ? 'cursor-pointer' : 'cursor-default opacity-75');
      }
      if (nitroLabelElRef.current) {
        nitroLabelElRef.current.className =
          NITRO_LABEL_BASE +
          (nitroActive ? 'text-cyan-200' : nitroReady ? 'text-cyan-300' : 'text-slate-400');
      }
      if (nitroFillElRef.current) {
        nitroFillElRef.current.className = nitroActive
          ? NITRO_FILL_ACTIVE
          : nitroReady
            ? NITRO_FILL_READY
            : NITRO_FILL_IDLE;
      }
      if (nitroTouchBtnRef.current) {
        nitroTouchBtnRef.current.className = nitroActive
          ? TOUCH_NITRO_ACTIVE
          : nitroReady
            ? TOUCH_NITRO_READY
            : TOUCH_NITRO_IDLE;
      }
      if (nitroTouchGlowRef.current) {
        nitroTouchGlowRef.current.style.display = nitroReady && !nitroActive ? 'block' : 'none';
      }
      prev.nitroActive = nitroActive;
      prev.nitroReady = nitroReady;
    }

    // Subtle compositor-only lane-change chevron pulse (A/B class toggle -> zero reflow)
    if (hud.swipeFeedbackSeq !== prev.swipeSeq) {
      prev.swipeSeq = hud.swipeFeedbackSeq;
      if (hud.swipeFeedbackSeq > 0 && hud.phase === 'playing') {
        hasSwipedOnce = true;
        if (swipeHintRef.current) swipeHintRef.current.style.opacity = '0';
        if (hud.swipeFeedbackDir < 0 && leftCueRef.current) {
          prev.leftCueParity = !prev.leftCueParity;
          leftCueRef.current.className =
            SWIPE_CUE_BASE +
            'left-2 text-amber-200 sm:left-5 ' +
            (prev.leftCueParity ? 'swipe-cue-left-a' : 'swipe-cue-left-b');
        } else if (hud.swipeFeedbackDir > 0 && rightCueRef.current) {
          prev.rightCueParity = !prev.rightCueParity;
          rightCueRef.current.className =
            SWIPE_CUE_BASE +
            'right-2 text-amber-200 sm:right-5 ' +
            (prev.rightCueParity ? 'swipe-cue-right-a' : 'swipe-cue-right-b');
        }
      }
    }

    // Rare discrete events (only update React state when ID changes)
    const nextCalloutId = hud.callout ? hud.callout.id : 0;
    if (nextCalloutId !== prev.calloutId) {
      prev.calloutId = nextCalloutId;
      setCallout(hud.callout);
    }
    if (hud.crashFlashId !== prev.crashFlashId) {
      prev.crashFlashId = hud.crashFlashId;
      setCrashFlashId(hud.crashFlashId);
    }
    if (hud.scrapeFlashId !== prev.scrapeFlashId) {
      prev.scrapeFlashId = hud.scrapeFlashId;
      setScrapeFlashId(hud.scrapeFlashId);
    }
  }, []);

  useEffect(() => {
    return subscribeHud((snapshot) => applyHud(snapshot, false));
  }, [subscribeHud, applyHud]);

  // Re-hydrate newly mounted bottom telemetry refs when phase or touch-controls toggles
  useEffect(() => {
    if (latestHudRef.current) {
      applyHud(latestHudRef.current, true);
    }
  }, [isPlaying, showTouchControls, applyHud]);

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between">
      {/* Full-screen invisible touch swipe & continuous drag steering layer (behind interactive buttons) */}
      {isPlaying && (
        <div
          ref={swipeLayerRef}
          aria-hidden="true"
          className="pointer-events-auto fixed inset-0 z-0 touch-none select-none"
        />
      )}

      {/* Subtle directional lane-change chevron feedback (non-interactive, compositor-only) */}
      {isPlaying && (
        <>
          <div ref={leftCueRef} aria-hidden="true" className={SWIPE_CUE_BASE + 'left-2 sm:left-5'}>
            <ChevronLeft className="h-7 w-7 stroke-[2.5] drop-shadow-[0_0_8px_rgba(251,191,36,0.5)]" />
            <ChevronLeft className="-ml-4 h-7 w-7 opacity-65 stroke-[2.2]" />
          </div>
          <div
            ref={rightCueRef}
            aria-hidden="true"
            className={SWIPE_CUE_BASE + 'right-2 sm:right-5'}
          >
            <ChevronRight className="-mr-4 h-7 w-7 opacity-65 stroke-[2.2]" />
            <ChevronRight className="h-7 w-7 stroke-[2.5] drop-shadow-[0_0_8px_rgba(251,191,36,0.5)]" />
          </div>
        </>
      )}

      {/* Impact & scrape screen-edge flashes */}
      {crashFlashId > 0 && (
        <div
          key={`crash-${crashFlashId}`}
          className="animate-crash-flash pointer-events-none fixed inset-0 z-20 bg-white/85"
        />
      )}
      {scrapeFlashId > 0 && (
        <div
          key={`scrape-${scrapeFlashId}`}
          className="animate-crash-flash pointer-events-none fixed inset-0 z-20"
          style={{
            boxShadow: 'inset 0 0 90px 28px rgba(251, 146, 60, 0.72)',
          }}
        />
      )}

      {/* TOP BAR */}
      <div className="safe-top safe-left safe-right pointer-events-none relative z-10 flex items-start justify-between gap-2 px-3 pt-3 sm:px-6 sm:pt-4">
        {/* Score + Distance + Combo */}
        <div className="hud-contain flex flex-col items-start gap-1.5">
          <div className="skew-panel hud-glass border border-white/20 px-3.5 py-1.5 sm:px-5 sm:py-2">
            <div className="unskew flex items-baseline gap-2.5 sm:gap-3.5">
              <div>
                <div
                  ref={scoreLabelElRef}
                  className="text-[10px] font-bold tracking-[0.2em] text-amber-300/90 uppercase sm:text-[11px]"
                >
                  Score
                </div>
                <div
                  ref={scoreElRef}
                  className="font-display font-hud min-w-[4.2ch] text-2xl leading-none font-bold tracking-tight text-white sm:min-w-[4.8ch] sm:text-4xl"
                >
                  0
                </div>
              </div>
              <div className="h-7 w-px bg-white/15 sm:h-9" />
              <div>
                <div className="text-[10px] font-bold tracking-[0.18em] text-slate-300/80 uppercase sm:text-[11px]">
                  Dist
                </div>
                <div
                  ref={distElRef}
                  className="font-hud min-w-[4.6ch] text-base leading-none font-bold text-slate-100 sm:text-xl"
                >
                  0 m
                </div>
              </div>
            </div>
          </div>

          {/* Active Near-Miss Combo Pill (toggled via display to avoid mount/unmount churn) */}
          <div
            ref={comboWrapElRef}
            style={{ display: 'none' }}
            className="skew-panel overflow-hidden border border-amber-300/75 bg-gradient-to-r from-amber-500/90 to-orange-500/90 px-3 py-0.5 shadow-md"
          >
            <div className="unskew flex items-center gap-2">
              <span
                ref={comboTextElRef}
                className="font-display text-sm font-bold tracking-wider text-slate-950 sm:text-base"
              >
                COMBO x2
              </span>
              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-950/35 sm:w-20">
                <div
                  ref={comboFillElRef}
                  className="bar-fill h-full w-full bg-white"
                  style={{ transform: 'scaleX(1)' }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Floating Action Callout (Near Miss / Nitro Refill / New Record) */}
        <div className="pointer-events-none absolute top-[15%] left-1/2 -translate-x-1/2 sm:top-6">
          {callout && isPlaying && (
            <div
              key={callout.id}
              className={`animate-callout border px-4 py-1 text-center sm:px-5 sm:py-1.5 ${CALLOUT_TONES[callout.tone]}`}
            >
              <div className="unskew">
                <div className="font-display text-base font-bold tracking-wider uppercase italic sm:text-xl">
                  {callout.label}
                </div>
                {callout.sublabel && (
                  <div className="font-hud -mt-0.5 text-xs font-bold tracking-widest text-white/95 sm:text-sm">
                    {callout.sublabel}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Coins + Sound + Pause */}
        <div className="pointer-events-none flex items-center gap-1.5 sm:gap-2">
          <div className="skew-panel hud-glass flex items-center border border-amber-300/35 px-3 py-1.5 sm:px-4">
            <div className="unskew flex items-center gap-1.5">
              <Coins className="h-4 w-4 text-amber-400 sm:h-5 sm:w-5" />
              <span
                ref={coinsElRef}
                className="font-display font-hud min-w-[2.2ch] text-right text-lg font-bold text-amber-100 sm:text-xl"
              >
                0
              </span>
            </div>
          </div>

          <button
            type="button"
            onPointerDown={stopProp}
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="pointer-events-auto skew-panel hud-glass flex h-10 w-10 touch-none items-center justify-center border border-white/20 text-white transition hover:border-white/40 active:scale-95 sm:h-11 sm:w-11"
          >
            <span className="unskew">
              {muted ? (
                <VolumeX className="h-4 w-4 sm:h-5 sm:w-5" />
              ) : (
                <Volume2 className="h-4 w-4 sm:h-5 sm:w-5" />
              )}
            </span>
          </button>

          {isPlaying && (
            <button
              type="button"
              onPointerDown={stopProp}
              onClick={onPause}
              aria-label="Pause game"
              className="pointer-events-auto skew-panel hud-glass flex h-10 w-10 touch-none items-center justify-center border border-white/20 text-white transition hover:border-white/40 active:scale-95 sm:h-11 sm:w-11"
            >
              <span className="unskew">
                <Pause className="h-4 w-4 sm:h-5 sm:w-5" />
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Brief auto-fading mobile onboarding cue (dismisses immediately on first swipe) */}
      {isPlaying && showTouchControls && showSwipeHint && (
        <div
          ref={swipeHintRef}
          aria-hidden="true"
          className="pointer-events-none relative z-10 mx-auto mt-auto mb-4 transition-opacity duration-500"
        >
          <div className="swipe-hint-nudge hud-glass-soft flex items-center gap-2 rounded-full border border-white/25 px-4 py-1.5 text-[11px] font-bold tracking-[0.2em] text-white/90 uppercase">
            <ChevronLeft className="h-3.5 w-3.5 text-amber-300" />
            <span>Swipe to Steer</span>
            <ChevronRight className="h-3.5 w-3.5 text-amber-300" />
          </div>
        </div>
      )}

      {/* BOTTOM REGION */}
      {isPlaying && (
        <div className="safe-bottom safe-left safe-right pointer-events-none relative z-10 flex items-end justify-between px-3 pb-3 sm:px-6 sm:pb-5">
          {/* Desktop quiet keyboard keycap hint (fades out after 6.5s) */}
          {!showTouchControls && (
            <div
              className={`hud-glass-soft hidden items-center gap-2 border border-white/15 px-3 py-1.5 text-xs font-semibold tracking-wider text-white/85 uppercase transition-opacity duration-700 sm:flex ${
                showKeyHint ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <kbd className="rounded bg-white/15 px-1.5 py-0.5 text-[11px] font-bold">A/D</kbd>
              <span>Steer</span>
              <span className="text-white/35">·</span>
              <kbd className="rounded bg-white/15 px-1.5 py-0.5 text-[11px] font-bold">W/S</kbd>
              <span>Gas/Brake</span>
              <span className="text-white/35">·</span>
              <kbd className="rounded bg-cyan-400/25 px-1.5 py-0.5 text-[11px] font-bold text-cyan-200">
                SHIFT / SPACE
              </kbd>
              <span>Nitro</span>
            </div>
          )}

          {/* Mobile Left Controls — NITRO above ACCELERATOR (bottom-left) */}
          {showTouchControls && (
            <div className="pointer-events-none flex flex-col items-start gap-2 min-[400px]:gap-2.5">
              <button
                ref={nitroTouchBtnRef}
                type="button"
                aria-label="Nitro Boost"
                data-pressed="false"
                {...holdControls.nitro.handlers}
                className={TOUCH_NITRO_READY}
              >
                <span
                  ref={nitroTouchGlowRef}
                  className="nitro-ready-glow pointer-events-none absolute inset-0 rounded-xl"
                />
                <Flame className="relative h-4 w-4 fill-current" />
                <span className="relative min-[400px]:hidden">N2O</span>
                <span className="relative hidden min-[400px]:inline">Nitro</span>
              </button>
              <button
                ref={accelBtnRef}
                type="button"
                aria-label="Accelerator"
                data-pressed="false"
                {...holdControls.accel.handlers}
                className="pointer-events-auto hud-glass-soft hud-btn-accel flex h-14 w-[78px] touch-none items-center justify-center gap-0.5 rounded-2xl border border-emerald-400/55 font-display text-[11px] font-bold tracking-wider text-emerald-100 uppercase select-none transition-transform duration-75 min-[400px]:h-16 min-[400px]:w-24 min-[400px]:gap-1 min-[400px]:text-sm min-[400px]:tracking-widest sm:h-[68px] sm:w-28 data-[pressed=true]:scale-95 data-[pressed=true]:border-emerald-200 data-[pressed=true]:text-white"
              >
                <ChevronsUp className="h-4 w-4 shrink-0 stroke-[2.6]" />
                <span>Accel</span>
              </button>
            </div>
          )}

          {/* Speedometer + Tachometer + Nitro Bar (non-interactive shell so swipes glide across it) */}
          <div
            className={`hud-contain pointer-events-none ${
              showTouchControls ? 'mx-auto mb-0.5' : 'ml-auto'
            }`}
          >
            <div className="skew-panel hud-glass border border-white/20 px-3 py-2 sm:px-5 sm:py-2.5">
              <div className="unskew flex flex-col gap-1.5">
                {/* RPM LED shift strip */}
                <div className="flex items-center gap-[3px]">
                  {RPM_INDICES.map((i) => (
                    <div
                      key={i}
                      ref={(el) => {
                        rpmRefs.current[i] = el;
                      }}
                      className={i >= 11 ? RPM_OFF_HIGH : i >= 8 ? RPM_OFF_MID : RPM_OFF_LOW}
                    />
                  ))}
                </div>

                {/* Speed + Gear readout */}
                <div className="flex items-end justify-between gap-3 sm:gap-5">
                  <div className="flex items-baseline gap-1">
                    <span ref={speedElRef} className={SPEED_CLASS_NORMAL}>
                      0
                    </span>
                    <span className="text-[10px] font-bold tracking-wider text-slate-300 uppercase sm:text-xs">
                      km/h
                    </span>
                  </div>

                  <div ref={gearBoxElRef} className={GEAR_CLASS_NORMAL}>
                    <span ref={gearTextElRef} className="font-display">
                      1
                    </span>
                  </div>
                </div>

                {/* Interactive Nitro Gauge (compositor-only scaleX fill) */}
                <button
                  ref={nitroBtnDesktopRef}
                  type="button"
                  aria-label="Activate Nitro"
                  data-pressed="false"
                  {...holdControls.nitro.handlers}
                  className={NITRO_BTN_BASE + 'cursor-pointer'}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold tracking-[0.18em] uppercase">
                    <span ref={nitroLabelElRef} className={NITRO_LABEL_BASE + 'text-cyan-300'}>
                      <Flame className="h-3 w-3" />
                      Nitro
                    </span>
                    <span ref={nitroPctElRef} className="font-hud min-w-[3.8ch] text-right text-white/85">
                      72%
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-sm border border-cyan-300/35 bg-slate-900/90 sm:h-3">
                    <div
                      ref={nitroFillElRef}
                      className={NITRO_FILL_READY}
                      style={{ transform: 'scaleX(0.72)' }}
                    />
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* Mobile BRAKE Button (bottom-right) */}
          {showTouchControls && (
            <button
              ref={brakeBtnRef}
              type="button"
              aria-label="Brake"
              data-pressed="false"
              {...holdControls.brake.handlers}
              className="pointer-events-auto hud-glass-soft hud-btn-brake flex h-14 w-[78px] touch-none items-center justify-center rounded-2xl border border-red-400/55 font-display text-xs font-bold tracking-widest text-red-100 uppercase select-none transition-transform duration-75 min-[400px]:h-16 min-[400px]:w-24 min-[400px]:text-sm sm:h-[68px] sm:w-28 data-[pressed=true]:scale-95 data-[pressed=true]:border-red-300 data-[pressed=true]:text-white"
            >
              Brake
            </button>
          )}
        </div>
      )}
    </div>
  );
});
