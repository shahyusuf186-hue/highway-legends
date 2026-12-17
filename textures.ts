import * as THREE from 'three';
import {
  AtmospherePalette,
  LANE_COUNT,
  LANE_WIDTH,
  ROAD_TOTAL_WIDTH,
  SHOULDER_WIDTH,
} from './constants';

export interface RoadTextures {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function applyMobileFilter(tex: THREE.Texture, isMobile: boolean): void {
  if (isMobile) {
    // Bilinear-mip filtering (4 taps instead of 8 trilinear taps) for Android tile-based GPUs
    tex.minFilter = THREE.LinearMipmapNearestFilter;
    tex.magFilter = THREE.LinearFilter;
  }
}

export function createRoadTextures(
  maxAnisotropy: number,
  isMobile = false,
  isLowEndMobile = false
): RoadTextures {
  // Keep full 1024 horizontal width for razor-sharp lane markings; halve vertical on mobile (50% less VRAM)
  const w = 1024;
  const h = isMobile ? 512 : 1024;
  const rw = isMobile ? 256 : 512;
  const rh = isMobile ? 256 : 512;

  const [canvas, ctx] = makeCanvas(w, h);
  const [rCanvas, rCtx] = makeCanvas(rw, rh);

  // Direct ImageData synthesis avoids slow getImageData GPU readbacks on startup
  const imgData = ctx.createImageData(w, h);
  const d = imgData.data;
  let seed = 13379;
  const len = d.length;
  for (let i = 0; i < len; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const n = ((seed >>> 24) - 128) >> 3; // -16..15
    const coarse = ((seed >>> 16) & 255) > 246 ? 18 : 0;
    const delta = n + coarse;
    d[i] = 50 + delta;
    d[i + 1] = 54 + delta;
    d[i + 2] = 62 + delta;
    d[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);

  const rData = rCtx.createImageData(rw, rh);
  const rd = rData.data;
  const rLen = rd.length;
  for (let i = 0; i < rLen; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const rn = 195 + ((((seed >>> 8) & 255) - 128) >> 2); // 163..226
    rd[i] = rn;
    rd[i + 1] = rn;
    rd[i + 2] = rn;
    rd[i + 3] = 255;
  }
  rCtx.putImageData(rData, 0, 0);

  const toPxX = (metersFromLeft: number) => (metersFromLeft / ROAD_TOTAL_WIDTH) * w;
  const toRPxX = (metersFromLeft: number) => (metersFromLeft / ROAD_TOTAL_WIDTH) * rw;

  // Slightly lighter coarse shoulders
  const shPx = toPxX(SHOULDER_WIDTH);
  ctx.fillStyle = 'rgba(72, 76, 82, 0.34)';
  ctx.fillRect(0, 0, shPx, h);
  ctx.fillRect(w - shPx, 0, shPx, h);

  // Worn darker slightly-glossy tire tracks in each lane
  for (let lane = 0; lane < LANE_COUNT; lane++) {
    const laneCenterM = SHOULDER_WIDTH + (lane + 0.5) * LANE_WIDTH;
    for (const offset of [-0.78, 0.78]) {
      const tx = toPxX(laneCenterM + offset);
      const trackW = toPxX(0.68);
      const grad = ctx.createLinearGradient(tx - trackW, 0, tx + trackW, 0);
      grad.addColorStop(0, 'rgba(18, 20, 24, 0)');
      grad.addColorStop(0.5, 'rgba(18, 20, 24, 0.28)');
      grad.addColorStop(1, 'rgba(18, 20, 24, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(tx - trackW, 0, trackW * 2, h);

      const rtx = toRPxX(laneCenterM + offset);
      const rTrackW = toRPxX(0.68);
      const rGrad = rCtx.createLinearGradient(rtx - rTrackW, 0, rtx + rTrackW, 0);
      rGrad.addColorStop(0, 'rgba(110, 110, 110, 0)');
      rGrad.addColorStop(0.5, 'rgba(95, 95, 95, 0.55)');
      rGrad.addColorStop(1, 'rgba(110, 110, 110, 0)');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(rtx - rTrackW, 0, rTrackW * 2, rh);
    }
  }

  // Subtle longitudinal paving seam lines between lanes
  ctx.fillStyle = 'rgba(15, 17, 20, 0.35)';
  for (let i = 1; i < LANE_COUNT; i++) {
    const lx = toPxX(SHOULDER_WIDTH + i * LANE_WIDTH);
    ctx.fillRect(lx - 2, 0, 4, h);
  }

  // Subtle shoulder rumble strip blocks
  const rumbleCount = 24;
  const rumbleStep = h / rumbleCount;
  const rumbleW = toPxX(0.28);
  for (let i = 0; i < rumbleCount; i++) {
    const ry = i * rumbleStep;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(205, 58, 48, 0.72)' : 'rgba(238, 238, 236, 0.72)';
    ctx.fillRect(toPxX(0.52), ry, rumbleW, rumbleStep * 0.85);
    ctx.fillRect(w - toPxX(0.52) - rumbleW, ry, rumbleW, rumbleStep * 0.85);
  }

  // Crisp left solid amber-yellow fast-lane edge line & right solid white edge line
  const lineW = Math.max(8, toPxX(0.18));
  ctx.fillStyle = '#f2b830';
  ctx.fillRect(toPxX(SHOULDER_WIDTH) - lineW * 0.5, 0, lineW, h);
  ctx.fillStyle = '#f1f3f5';
  ctx.fillRect(toPxX(ROAD_TOTAL_WIDTH - SHOULDER_WIDTH) - lineW * 0.5, 0, lineW, h);

  // Paint slightly smoother in roughness map
  const rLineW = Math.max(2, toRPxX(0.18));
  rCtx.fillStyle = '#a0a0a0';
  rCtx.fillRect(toRPxX(SHOULDER_WIDTH) - rLineW * 0.5, 0, rLineW, rh);
  rCtx.fillRect(toRPxX(ROAD_TOTAL_WIDTH - SHOULDER_WIDTH) - rLineW * 0.5, 0, rLineW, rh);

  // Dashed bright white lane dividers (2 repeats per tile -> ~4m dash, ~5m gap)
  ctx.fillStyle = '#f3f5f8';
  const dashes = 2;
  const segH = h / dashes;
  const dashH = segH * 0.42;
  const dashW = Math.max(7, toPxX(0.16));
  const studH = Math.max(5, Math.round(h * 0.01));
  for (let i = 1; i < LANE_COUNT; i++) {
    const lx = toPxX(SHOULDER_WIDTH + i * LANE_WIDTH) - dashW * 0.5;
    for (let j = 0; j < dashes; j++) {
      const dy = j * segH + segH * 0.12;
      ctx.fillRect(lx, dy, dashW, dashH);
      ctx.fillStyle = '#fff5cc';
      ctx.fillRect(lx + dashW * 0.15, dy + dashH + (segH - dashH) * 0.42, dashW * 0.7, studH);
      ctx.fillStyle = '#f3f5f8';
    }
  }

  // Subtle dark transverse expansion joint
  ctx.fillStyle = 'rgba(14, 16, 19, 0.25)';
  ctx.fillRect(0, 0, w, 2);
  ctx.fillRect(0, h >> 1, w, 2);

  // Keep trilinear filtering on road albedo so mip transitions never crawl down the highway
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 36);
  map.anisotropy = Math.min(isLowEndMobile ? 2 : isMobile ? 4 : 8, maxAnisotropy);

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1, 36);
  roughnessMap.anisotropy = isMobile ? 1 : Math.min(2, maxAnisotropy);
  applyMobileFilter(roughnessMap, isMobile);

  return { map, roughnessMap };
}

export function createBarrierTexture(
  maxAnisotropy: number,
  isMobile = false
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = '#b9bcc2';
  ctx.fillRect(0, 0, 512, 128);

  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.18)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.03)');
  grad.addColorStop(1, 'rgba(30,32,36,0.42)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = 'rgba(55, 58, 64, 0.45)';
  for (let x = 0; x < 512; x += 128) {
    ctx.fillRect(x, 0, 3, 128);
  }

  const stripeW = 32;
  for (let x = 0; x < 512; x += stripeW) {
    ctx.fillStyle = (x / stripeW) % 2 === 0 ? '#e34234' : '#f4f4f2';
    ctx.fillRect(x, 12, stripeW, 18);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(64, 1);
  tex.anisotropy = Math.min(isMobile ? 2 : 4, maxAnisotropy);
  return tex;
}

/** 4-row power-of-two vertical atlas for overhead highway gantry signs (replaces 3 NPOT textures). */
export function createSignAtlas(
  defs: ReadonlyArray<readonly [string, string, string]>,
  isMobile = false
): THREE.CanvasTexture {
  const rowW = isMobile ? 512 : 1024;
  const rowH = 128;
  const [canvas, ctx] = makeCanvas(rowW, rowH * 4);
  ctx.fillStyle = '#094c31';
  ctx.fillRect(0, 0, rowW, rowH * 4);

  const sx = rowW / 512;
  const sy = rowH / 160;

  for (let i = 0; i < defs.length && i < 4; i++) {
    const [route, title, subtitle] = defs[i];
    ctx.save();
    ctx.translate(0, i * rowH);
    ctx.scale(sx, sy);

    const g = ctx.createLinearGradient(0, 0, 0, 160);
    g.addColorStop(0, '#0f6a46');
    g.addColorStop(1, '#094c31');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 160);

    ctx.strokeStyle = '#f2f7f4';
    ctx.lineWidth = 7;
    ctx.strokeRect(10, 10, 492, 140);

    ctx.fillStyle = '#f7f9fa';
    ctx.fillRect(28, 30, 88, 64);
    ctx.fillStyle = '#0f6a46';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('HWY', 72, 50);
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(route, 72, 84);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(title, 136, 72);
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(subtitle, 136, 110);

    ctx.fillStyle = '#ffffff';
    for (const ax of [190, 320, 440]) {
      ctx.beginPath();
      ctx.moveTo(ax, 138);
      ctx.lineTo(ax - 12, 122);
      ctx.lineTo(ax - 4, 122);
      ctx.lineTo(ax - 4, 114);
      ctx.lineTo(ax + 4, 114);
      ctx.lineTo(ax + 4, 122);
      ctx.lineTo(ax + 12, 122);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  applyMobileFilter(tex, isMobile);
  return tex;
}

/** 4-row power-of-two vertical atlas (512x512) for all touring coach bus side liveries. */
export function createBusSideAtlas(
  liveries: ReadonlyArray<readonly [string, string]>,
  isMobile = false
): THREE.CanvasTexture {
  const w = 512;
  const rowH = 128;
  const [canvas, ctx] = makeCanvas(w, rowH * 4);

  for (let i = 0; i < 4; i++) {
    const [bodyColor, stripeColor] = liveries[i % liveries.length];
    ctx.save();
    ctx.translate(0, i * rowH);

    ctx.fillStyle = bodyColor;
    ctx.fillRect(0, 0, w, rowH);

    ctx.fillStyle = stripeColor;
    ctx.fillRect(0, 66, w, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillRect(0, 84, w, 4);

    ctx.fillStyle = '#111927';
    ctx.fillRect(18, 16, 476, 44);

    const wg = ctx.createLinearGradient(0, 16, 0, 60);
    wg.addColorStop(0, 'rgba(160, 210, 255, 0.35)');
    wg.addColorStop(0.45, 'rgba(255, 255, 255, 0.08)');
    wg.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
    ctx.fillStyle = wg;
    ctx.fillRect(18, 16, 476, 44);

    ctx.fillStyle = '#1d2430';
    for (let x = 78; x < 470; x += 62) {
      ctx.fillRect(x, 16, 5, 44);
    }

    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 2;
    for (let x = 110; x < 420; x += 72) {
      ctx.strokeRect(x, 92, 66, 28);
    }

    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  applyMobileFilter(tex, isMobile);
  return tex;
}

/** 4-row power-of-two vertical atlas (512x512) for all box truck side liveries. */
export function createTruckSideAtlas(
  liveries: ReadonlyArray<readonly [string, string, string]>,
  isMobile = false
): THREE.CanvasTexture {
  const w = 512;
  const rowH = 128;
  const [canvas, ctx] = makeCanvas(w, rowH * 4);

  for (let i = 0; i < 4; i++) {
    const [bodyColor, stripeColor] = liveries[i % liveries.length];
    ctx.save();
    ctx.translate(0, i * rowH);
    ctx.scale(1, 0.5);

    ctx.fillStyle = bodyColor;
    ctx.fillRect(0, 0, 512, 256);

    for (let x = 0; x < 512; x += 16) {
      ctx.fillStyle = 'rgba(0,0,0,0.045)';
      ctx.fillRect(x, 0, 4, 256);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(x + 4, 0, 3, 256);
    }

    ctx.fillStyle = stripeColor;
    ctx.beginPath();
    ctx.moveTo(0, 145);
    ctx.lineTo(512, 108);
    ctx.lineTo(512, 152);
    ctx.lineTo(0, 188);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(30,36,44,0.35)';
    ctx.fillRect(0, 232, 512, 24);

    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  applyMobileFilter(tex, isMobile);
  return tex;
}

export function createTruckRearTexture(
  bodyColor: string,
  isMobile = false
): THREE.CanvasTexture {
  const size = isMobile ? 128 : 256;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.scale(size / 256, size / 256);

  ctx.fillStyle = bodyColor;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  ctx.fillRect(18, 18, 220, 200);
  for (let y = 26; y < 214; y += 16) {
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(20, y, 216, 2);
  }
  ctx.strokeStyle = 'rgba(40,44,50,0.5)';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, 220, 200);

  for (let x = 14; x < 242; x += 28) {
    ctx.fillStyle = ((x - 14) / 28) % 2 === 0 ? '#e63946' : '#f8f9fa';
    ctx.fillRect(x, 224, 28, 12);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  applyMobileFilter(tex, isMobile);
  return tex;
}

export function createContactShadowTexture(isMobile = false): THREE.CanvasTexture {
  const w = isMobile ? 64 : 128;
  const h = isMobile ? 128 : 256;
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  const half = w * 0.5;
  const g = ctx.createRadialGradient(half, half, w * 0.11, half, half, w * 0.47);
  g.addColorStop(0, 'rgba(6, 10, 18, 0.84)');
  g.addColorStop(0.55, 'rgba(6, 10, 18, 0.56)');
  g.addColorStop(0.85, 'rgba(6, 10, 18, 0.18)');
  g.addColorStop(1, 'rgba(6, 10, 18, 0)');
  ctx.save();
  ctx.scale(1, h / w);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, w);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  applyMobileFilter(tex, isMobile);
  return tex;
}

export function createHeadlightConeTexture(isMobile = false): THREE.CanvasTexture {
  const size = isMobile ? 128 : 256;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.scale(size / 256, size / 256);

  const g = ctx.createLinearGradient(0, 256, 0, 0);
  g.addColorStop(0, 'rgba(255, 248, 225, 0.72)');
  g.addColorStop(0.35, 'rgba(235, 244, 255, 0.28)');
  g.addColorStop(1, 'rgba(220, 238, 255, 0.0)');
  ctx.fillStyle = g;

  ctx.beginPath();
  ctx.moveTo(96, 256);
  ctx.lineTo(160, 256);
  ctx.lineTo(256, 0);
  ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  applyMobileFilter(tex, isMobile);
  return tex;
}

export function createCliffTexture(isMobile = false): THREE.CanvasTexture {
  const size = isMobile ? 128 : 256;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.scale(size / 256, size / 256);

  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#5d7c47');
  g.addColorStop(0.22, '#9d8958');
  g.addColorStop(0.45, '#c48f62');
  g.addColorStop(0.72, '#a36e4c');
  g.addColorStop(1, '#78523d');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 55; y < 250; y += 14) {
    ctx.fillStyle = y % 28 === 0 ? 'rgba(255,240,215,0.08)' : 'rgba(40,22,12,0.1)';
    ctx.fillRect(0, y, 256, 5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  applyMobileFilter(tex, isMobile);
  return tex;
}

export function buildSkyEnvTarget(
  pmrem: THREE.PMREMGenerator,
  palette: AtmospherePalette
): THREE.WebGLRenderTarget {
  const [canvas, ctx] = makeCanvas(256, 128);
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0.0, palette.skyTop);
  g.addColorStop(0.32, palette.skyMid);
  g.addColorStop(0.48, palette.skyHorizon);
  g.addColorStop(0.51, palette.sunColor);
  g.addColorStop(0.55, '#3b3c46');
  g.addColorStop(1.0, '#181a20');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 128);

  const sunX = 104;
  const sunY = palette.id === 'noon' ? 28 : palette.id === 'golden' ? 50 : 58;
  const sg = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 34);
  sg.addColorStop(0, '#ffffff');
  sg.addColorStop(0.3, palette.sunColor);
  sg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, 256, 128);

  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, 18, 256, 6);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.generateMipmaps = false;

  const rt = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  return rt;
}
