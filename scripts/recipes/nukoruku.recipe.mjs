import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PNG } from 'pngjs';
import {
  alphaBounds,
  assertSourcesExist,
  clamp,
  createEmpty,
  extractLayerAlpha,
  loadRequiredPng,
  smoothstep,
} from '../rigkit/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const REQUIRED_SHEETS = [
  'master_front.png',
  'sheet_body_inner.png',
  'sheet_cardigan_torso.png',
  'sheet_arms.png',
  'sheet_back_hair.png',
  'sheet_face_base.png',
  'sheet_head_features.png',
  'sheet_front_bangs.png',
  'sheet_side_hair.png',
];

const SRC_DIR = process.env.NUKORUKU_SRC_DIR || process.argv[2] || path.join(REPO_ROOT, 'assets-src', 'nukoruku');
const TARGET_DIR = path.join(REPO_ROOT, 'public', 'characters', 'nukoruku');
const SANITY_OUT = process.env.NUKORUKU_SANITY_OUT || null;

assertSourcesExist(SRC_DIR, REQUIRED_SHEETS);

const W = 864;
const H = 1152;
const MID_X = 432;

function loadLayer(filename) {
  const raw = loadRequiredPng(SRC_DIR, filename, W, H);
  return extractLayerAlpha(raw, { mode: 'native', label: filename });
}

const master = loadLayer('master_front.png');
const bodyInnerRaw = loadLayer('sheet_body_inner.png');
const cardiganTorso = loadLayer('sheet_cardigan_torso.png');
const arms = loadLayer('sheet_arms.png');
const backHair = loadLayer('sheet_back_hair.png');
const faceBase = loadLayer('sheet_face_base.png');
const headFeatures = loadLayer('sheet_head_features.png');
const frontBangs = loadLayer('sheet_front_bangs.png');
const sideHair = loadLayer('sheet_side_hair.png');

function px(png, x, y) {
  if (x < 0 || x >= W || y < 0 || y >= H) return [0, 0, 0, 0];
  const i = (y * W + x) * 4;
  return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]];
}

function setPx(png, x, y, r, g, b, a) {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 4;
  png.data[i] = clamp(Math.round(r), 0, 255);
  png.data[i + 1] = clamp(Math.round(g), 0, 255);
  png.data[i + 2] = clamp(Math.round(b), 0, 255);
  png.data[i + 3] = clamp(Math.round(a), 0, 255);
}

function blendPx(png, x, y, r, g, b, a) {
  if (x < 0 || x >= W || y < 0 || y >= H || a <= 0) return;
  const i = (y * W + x) * 4;
  const sa = clamp(a / 255, 0, 1);
  const da = png.data[i + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0.0001) return;
  png.data[i] = Math.round((r * sa + png.data[i] * da * (1 - sa)) / oa);
  png.data[i + 1] = Math.round((g * sa + png.data[i + 1] * da * (1 - sa)) / oa);
  png.data[i + 2] = Math.round((b * sa + png.data[i + 2] * da * (1 - sa)) / oa);
  png.data[i + 3] = Math.round(oa * 255);
}

function copyRegion(src, filterFn) {
  const out = createEmpty(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const a = src.data[i + 3];
      if (a === 0) continue;
      const r = src.data[i], g = src.data[i + 1], b = src.data[i + 2];
      const res = filterFn(x, y, r, g, b, a);
      if (res) {
        if (Array.isArray(res)) {
          out.data[i] = res[0]; out.data[i + 1] = res[1]; out.data[i + 2] = res[2]; out.data[i + 3] = res[3];
        } else {
          out.data[i] = r; out.data[i + 1] = g; out.data[i + 2] = b; out.data[i + 3] = a;
        }
      }
    }
  }
  return out;
}

/**
 * Extend body_inner neck smoothly upward by 12px so extreme head tilts never show a chin gap.
 */
function buildBodyInner(src) {
  const out = new PNG({ width: W, height: H });
  src.data.copy(out.data);
  const b = alphaBounds(src, 80);
  const topY = b ? b.minY : 232;
  const sampleY = topY + 6;
  for (let y = Math.max(0, topY - 12); y < topY + 2; y++) {
    const t = clamp((y - (topY - 12)) / 14, 0, 1);
    const fade = smoothstep(0, 0.35, t);
    for (let x = 400; x <= 462; x++) {
      const [sr, sg, sb, sa] = px(src, x, sampleY);
      if (sa < 120) continue;
      const curA = px(out, x, y)[3];
      if (curA < sa * fade) {
        setPx(out, x, y, sr, sg, sb, Math.round(sa * fade));
      }
    }
  }
  return out;
}

/**
 * Dynamic cool-indigo chin cast shadow clipped onto body_inner via Stencil.
 */
function buildNeckShadow(bodyInner) {
  const out = createEmpty(W, H);
  const ncx = 431, ncy = 256, nrx = 26, nry = 16;
  for (let y = ncy - 20; y <= ncy + 22; y++) {
    for (let x = ncx - 32; x <= ncx + 32; x++) {
      const [br, , , ba] = px(bodyInner, x, y);
      if (ba < 120 || br < 140) continue;
      const d = Math.hypot((x - ncx) / nrx, (y - ncy) / nry);
      if (d < 1.0) {
        const falloff = Math.pow(1 - d, 1.5);
        setPx(out, x, y, 108, 86, 124, Math.round(falloff * 110));
      }
    }
  }
  return out;
}

/**
 * Extract pleated skirt cleanly from master_front below cardigan hem,
 * separating navy skirt (b - r >= 17) from charcoal tights (b - r <= 14),
 * and extrapolating top pleat columns 22px upward underneath the cardigan hem.
 */
function extractPleatedSkirt(masterPng, cardPng) {
  const out = createEmpty(W, H);
  const colTop = new Int32Array(W).fill(-1);
  const colBot = new Int32Array(W).fill(-1);

  for (let x = 305; x <= 558; x++) {
    // Find bottom of cardigan at this column
    let cardBot = 598;
    for (let y = 575; y <= 616; y++) {
      if (px(cardPng, x, y)[3] > 180) cardBot = y;
    }
    const startY = Math.max(602, cardBot - 2);
    // Walk downward from startY through navy skirt until skirt outline / tights / transparency
    let foundSkirt = false;
    let botY = -1;
    for (let y = startY; y <= 703; y++) {
      const [r, g, b, a] = px(masterPng, x, y);
      if (a < 20) {
        if (foundSkirt) break;
        continue;
      }
      const blueDiff = b - r;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const isNavyCloth = blueDiff >= 17 && lum >= 22 && lum <= 125;
      if (isNavyCloth) {
        foundSkirt = true;
        botY = y;
      } else if (foundSkirt) {
        // Keep only the immediate 1-2px dark hem outline right beneath navy cloth
        const isHemLine = lum < 38 && y <= botY + 2 && y <= 699;
        const [nr, , nb, na] = px(masterPng, x, y + 1);
        if (isHemLine || (na > 80 && nb - nr >= 18 && y <= 697)) {
          botY = y;
        } else {
          break;
        }
      }
    }
    if (foundSkirt && botY > startY + 25) {
      colTop[x] = startY;
      colBot[x] = botY;
      for (let y = startY; y <= botY; y++) {
        const [r, g, b, a] = px(masterPng, x, y);
        const edgeA = y === botY ? Math.min(a, 220) : a;
        setPx(out, x, y, r, g, b, edgeA);
      }
    }
  }

  // Solid inverse-mapped upward pleat extrapolation underneath cardigan hem (zero pinholes!)
  for (let tx = 314; tx <= 550; tx++) {
    for (let dy = 1; dy <= 24; dy++) {
      const scale = 1 - dy * 0.0042;
      const sx = Math.round(MID_X + (tx - MID_X) / scale);
      if (sx < 314 || sx > 550 || colTop[sx] < 0) continue;
      const baseTop = colTop[tx] >= 0 ? colTop[tx] : colTop[sx];
      const ty = baseTop - dy;
      if (ty < 576) continue;
      const sampleY = Math.min(colTop[sx] + 10, colBot[sx] - 4);
      const [sr, sg, sb, sa] = px(out, sx, sampleY);
      if (sa < 180) continue;
      const fade = dy > 18 ? smoothstep(24, 18, dy) : 1;
      const na = Math.round(sa * fade);
      if (na > px(out, tx, ty)[3]) setPx(out, tx, ty, sr, sg, sb, na);
    }
  }
  return out;
}

/**
 * Extract clean ears from headFeatures outside faceBase, tucked 5px inward behind cheek edge.
 */
function extractEars(headF, faceB) {
  const earR = createEmpty(W, H);
  const earL = createEmpty(W, H);
  for (let y = 140; y <= 225; y++) {
    // Find faceBase left/right edge at this row
    let fMinX = W, fMaxX = -1;
    for (let x = 360; x <= 505; x++) {
      if (px(faceB, x, y)[3] > 180) {
        if (x < fMinX) fMinX = x;
        if (x > fMaxX) fMaxX = x;
      }
    }
    if (fMaxX < fMinX) continue;
    // Right ear (viewer left)
    for (let x = 355; x <= fMinX + 6; x++) {
      const [r, g, b, a] = px(headF, x, y);
      if (a < 10) continue;
      const tuck = x <= fMinX ? 1 : smoothstep(fMinX + 6, fMinX, x);
      setPx(earR, x, y, r, g, b, Math.round(a * tuck));
    }
    // Left ear (viewer right)
    for (let x = fMaxX - 6; x <= 508; x++) {
      const [r, g, b, a] = px(headF, x, y);
      if (a < 10) continue;
      const tuck = x >= fMaxX ? 1 : smoothstep(fMaxX - 6, fMaxX, x);
      setPx(earL, x, y, r, g, b, Math.round(a * tuck));
    }
  }
  return { earR, earL };
}

/**
 * Extract dark lineart features (brows) with skin-color decontamination so the translucent
 * 透眉 over-bangs pass has zero pale-pink edge halo over dark navy hair.
 */
function extractCleanBrow(headF, faceB, x0, x1, y0, y1) {
  const out = createEmpty(W, H);
  const inkR = 46, inkG = 48, inkB = 76;
  const inkLum = 0.299 * inkR + 0.587 * inkG + 0.114 * inkB;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const [r, g, b, a] = px(headF, x, y);
      if (a < 30) continue;
      const [fr, fg, fb] = px(faceB, x, y);
      const skinLum = 0.299 * fr + 0.587 * fg + 0.114 * fb;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const drop = skinLum - lum;
      if (drop > 10) {
        const cov = clamp((drop - 8) / Math.max(24, skinLum - inkLum - 12), 0, 1);
        const alpha = Math.round(cov * 245);
        if (alpha > 4) setPx(out, x, y, inkR, inkG, inkB, alpha);
      }
    }
  }
  return out;
}

/**
 * Extract crisp features (nose, closed mouth) by diffing headFeatures against faceBase.
 */
function extractFeatureByDiff(headF, faceB, x0, x1, y0, y1, diffLo = 16, diffHi = 54) {
  const out = createEmpty(W, H);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const [r, g, b, a] = px(headF, x, y);
      if (a < 30) continue;
      const [fr, fg, fb] = px(faceB, x, y);
      const diff = Math.abs(r - fr) + Math.abs(g - fg) + Math.abs(b - fb);
      if (diff > diffLo) {
        const k = smoothstep(diffLo, diffHi, diff);
        setPx(out, x, y, r, g, b, Math.round(a * k));
      }
    }
  }
  return out;
}

/**
 * Commercial 8-Layer Eye Jelly separation for Nukoruku's slate-lavender-blue eyes.
 */
function splitCommercialEye(headF, faceB, xMin, xMax, yMin, yMax) {
  let sumX = 0, sumY = 0, count = 0;
  let irisMinX = W, irisMaxX = 0, irisMinY = H, irisMaxY = 0;
  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      const [r, g, b, a] = px(headF, x, y);
      if (a > 120 && b - r > 22 && b > 95) {
        sumX += x; sumY += y; count++;
        if (x < irisMinX) irisMinX = x;
        if (x > irisMaxX) irisMaxX = x;
        if (y < irisMinY) irisMinY = y;
        if (y > irisMaxY) irisMaxY = y;
      }
    }
  }

  const cx = count > 0 ? sumX / count : (xMin + xMax) / 2;
  const cy = count > 0 ? sumY / count : (yMin + yMax) / 2;
  const rx = Math.max(10.5, (irisMaxX - irisMinX) * 0.54);
  const ry = Math.max(11.5, (irisMaxY - irisMinY) * 0.54);

  const isLash = new Uint8Array(W * H);
  const isCrease = new Uint8Array(W * H);
  const isInterior = new Uint8Array(W * H);
  const isFeature = new Uint8Array(W * H);

  for (let y = yMin; y <= yMax; y++) {
    // Find faceBase interior span so ear/cheek outlines can never leak into eye lashes
    let fMinX = W, fMaxX = -1;
    for (let x = 365; x <= 498; x++) {
      if (px(faceB, x, y)[3] > 235) {
        if (x < fMinX) fMinX = x;
        if (x > fMaxX) fMaxX = x;
      }
    }
    const safeMinX = fMinX + 5;
    const safeMaxX = fMaxX - 5;

    for (let x = xMin; x <= xMax; x++) {
      if (x < safeMinX || x > safeMaxX) continue;
      const [r, g, b, a] = px(headF, x, y);
      if (a < 30) continue;
      const [fr, fg, fb] = px(faceB, x, y);
      const skinDiff = Math.abs(r - fr) + Math.abs(g - fg) + Math.abs(b - fb);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const dIris = Math.hypot(dx, dy);
      const blueChroma = b - r;

      const isScleraWhite = dIris < 1.85 && y >= cy - ry * 0.85 && y <= cy + ry * 0.92 && lum > 228 && (b - r >= -6);
      if (skinDiff < 16 && !isScleraWhite) continue;

      isFeature[y * W + x] = 1;
      // Keep the entire iris + dark center pupil strictly inside isInterior (never in lashes!)
      const inIrisCore = dIris <= 1.0 && y >= cy - ry * 0.62 && y <= cy + ry * 0.92;
      const isThinCrease = y <= cy - ry * 0.88 && lum > 72 && lum < 236 && blueChroma < 26;
      const isDarkLash =
        !inIrisCore &&
        ((lum < 85 && blueChroma < 38) ||
          (y < cy - ry * 0.56 && lum < 178 && blueChroma < 28) ||
          (dIris > 1.04 && lum < 195 && blueChroma < 26) ||
          (y > cy + ry * 0.86 && lum < 200 && blueChroma < 26));

      if (isThinCrease) isCrease[y * W + x] = 1;
      else if (isDarkLash) isLash[y * W + x] = 1;
      else isInterior[y * W + x] = 1;
    }
  }

  const scleraPng = createEmpty(W, H);
  const irisPng = createEmpty(W, H);
  const irisGlowPng = createEmpty(W, H);
  const hlMainPng = createEmpty(W, H);
  const hlSubPng = createEmpty(W, H);
  const lashesUpperPng = createEmpty(W, H);
  const lashesLowerPng = createEmpty(W, H);
  const creasePng = createEmpty(W, H);

  // Build smooth clean sclera mask between upper & lower interior columns
  const colTop = new Int32Array(W).fill(9999);
  const colBot = new Int32Array(W).fill(-1);
  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      if (isInterior[y * W + x]) {
        if (y < colTop[x]) colTop[x] = y;
        if (y > colBot[x]) colBot[x] = y;
      }
    }
  }
  for (let x = xMin; x <= xMax; x++) {
    if (colBot[x] < colTop[x]) continue;
    const topY = Math.max(yMin, colTop[x] - 2);
    const botY = Math.min(yMax, colBot[x] + 1);
    const span = Math.max(1, botY - topY);
    for (let y = topY; y <= botY; y++) {
      const t = (y - topY) / span;
      const shadow = Math.max(0, 1 - t / 0.38);
      setPx(
        scleraPng,
        x,
        y,
        Math.round(252 - shadow * 26),
        Math.round(252 - shadow * 22),
        Math.round(255 - shadow * 10),
        y === topY ? 205 : y === botY ? 215 : 255
      );
    }
  }

  for (let y = yMin; y <= yMax; y++) {
    for (let x = xMin; x <= xMax; x++) {
      if (!isFeature[y * W + x]) continue;
      const [r, g, b, a] = px(headF, x, y);
      const [fr, fg, fb] = px(faceB, x, y);
      const skinDiff = Math.abs(r - fr) + Math.abs(g - fg) + Math.abs(b - fb);

      if (isCrease[y * W + x]) {
        const k = smoothstep(14, 48, skinDiff);
        setPx(creasePng, x, y, r, g, b, Math.round(a * k));
        continue;
      }
      if (isLash[y * W + x]) {
        const k = smoothstep(14, 52, skinDiff);
        // Decontaminate pale skin/sclera fringe on semi-transparent upper lash edge pixels so 透眼 over dark bangs has zero pale halo
        const lumPx = 0.299 * r + 0.587 * g + 0.114 * b;
        const cleanR = lumPx > 120 ? Math.min(r, 48) : r;
        const cleanG = lumPx > 120 ? Math.min(g, 46) : g;
        const cleanB = lumPx > 120 ? Math.min(b, 68) : b;
        const edgeCov = lumPx > 120 ? clamp((235 - lumPx) / 145, 0, 1) * k : k;
        if (y >= cy + ry * 0.56) {
          setPx(lashesLowerPng, x, y, cleanR, cleanG, cleanB, Math.round(a * edgeCov));
        } else {
          setPx(lashesUpperPng, x, y, cleanR, cleanG, cleanB, Math.round(a * edgeCov));
        }
        continue;
      }

      const dx = (x - cx) / (rx * 1.04);
      const dy = (y - cy) / (ry * 1.04);
      const d = Math.hypot(dx, dy);
      if (d > 1.04) continue;

      const edgeFade = d < 0.90 ? 1 : clamp((1.04 - d) / 0.14, 0, 1);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);

      const isMainHighlight = d < 0.88 && lum > 218 && sat < 52 && y < cy + ry * 0.35;
      const isSubHighlight = d < 0.86 && y >= cy + ry * 0.20 && lum > 195 && b > 195;
      const isLowerGlow = d < 0.88 && y > cy + ry * 0.22 && lum > 135 && b > r + 18;

      if (isMainHighlight) {
        setPx(hlMainPng, x, y, r, g, b, Math.round(a * edgeFade));
        // Clean iris backing behind the specular catchlight
        const tY = clamp((y - (cy - ry)) / (2 * ry), 0, 1);
        setPx(irisPng, x, y, 58 + tY * 56, 72 + tY * 62, 118 + tY * 68, Math.round(a * edgeFade));
      } else if (isSubHighlight) {
        setPx(hlSubPng, x, y, r, g, b, Math.round(a * 0.85 * edgeFade));
        setPx(irisPng, x, y, r * 0.72 + 78 * 0.28, g * 0.75 + 94 * 0.25, b * 0.85 + 150 * 0.15, Math.round(a * edgeFade));
      } else {
        setPx(irisPng, x, y, r, g, b, Math.round(a * edgeFade));
        if (isLowerGlow) {
          const glowFade = smoothstep(cy + ry * 0.18, cy + ry * 0.72, y) * smoothstep(0.92, 0.3, d);
          setPx(irisGlowPng, x, y, 195, 212, 255, Math.round(130 * glowFade));
        }
      }
    }
  }

  return {
    scleraPng,
    irisPng,
    irisGlowPng,
    hlMainPng,
    hlSubPng,
    lashesUpperPng,
    lashesLowerPng,
    creasePng,
    center: [cx, cy],
    rx,
    ry,
  };
}

/**
 * Draw crisp anti-aliased anime closed/smiling eye curve matching Nukoruku's upper lash tone.
 */
function buildClosedEye(cx, cy, halfW, isLeft) {
  const out = createEmpty(W, H);
  const xStart = Math.floor(cx - halfW - 6);
  const xEnd = Math.ceil(cx + halfW + 6);
  const yStart = Math.floor(cy - 12);
  const yEnd = Math.ceil(cy + 12);
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      const t = (x - cx) / halfW; // -1..1
      if (Math.abs(t) > 1.12) continue;
      // Gentle upward happy arch, slightly lifted at outer corner
      const outer = isLeft ? t : -t;
      const curveY = cy + 2.0 - 5.2 * (1 - t * t) - Math.max(0, outer) * 1.4;
      const thick = 2.4 * (1 - 0.55 * t * t) + (outer > 0.55 ? 0.5 : 0);
      const dist = Math.abs(y - curveY);
      if (dist <= thick + 1.1) {
        const endFade = smoothstep(1.12, 0.86, Math.abs(t));
        const aa = smoothstep(thick + 1.1, Math.max(0.2, thick - 0.6), dist);
        const alpha = Math.round(255 * aa * endFade);
        if (alpha > 2) {
          // Dark indigo-charcoal matching Nukoruku's lashes
          setPx(out, x, y, 36, 36, 56, alpha);
        }
      }
    }
  }
  return out;
}

/**
 * Draw crisp luminous 4-point lavender-white starry eye sparkle clipped inside sclera.
 */
function buildStarryEye(cx, cy, rx, ry) {
  const out = createEmpty(W, H);
  const stars = [
    { sx: cx, sy: cy + 0.5, rad: rx * 0.72, col: [232, 240, 255] },
    { sx: cx - rx * 0.36, sy: cy - ry * 0.34, rad: rx * 0.28, col: [255, 255, 255] },
    { sx: cx + rx * 0.34, sy: cy + ry * 0.34, rad: rx * 0.24, col: [204, 224, 255] },
  ];
  for (let y = Math.floor(cy - ry - 4); y <= Math.ceil(cy + ry + 4); y++) {
    for (let x = Math.floor(cx - rx - 4); x <= Math.ceil(cx + rx + 4); x++) {
      for (const st of stars) {
        const dx = Math.abs(x - st.sx) / st.rad;
        const dy = Math.abs(y - st.sy) / st.rad;
        // 4-point astroid star equation: dx^0.55 + dy^0.55 < 1
        const dStar = Math.pow(dx + 1e-4, 0.58) + Math.pow(dy + 1e-4, 0.58);
        const dGlow = Math.hypot(dx, dy);
        if (dStar < 1.15) {
          const core = smoothstep(1.15, 0.55, dStar);
          blendPx(out, x, y, st.col[0], st.col[1], st.col[2], Math.round(core * 245));
        } else if (dGlow < 1.0) {
          const halo = smoothstep(1.0, 0.2, dGlow) * 0.38;
          blendPx(out, x, y, 180, 206, 255, Math.round(halo * 255));
        }
      }
    }
  }
  return out;
}

/**
 * Synthesize commercial 5-layer AIUEO + O/U pout mouth kit centered on mouthCenter.
 */
function buildCommercialMouthKit(mcx, mcy) {
  const cavity = createEmpty(W, H);
  const teeth = createEmpty(W, H);
  const tongue = createEmpty(W, H);
  const lipOpen = createEmpty(W, H);
  const pout = createEmpty(W, H);

  const rx = 12.5, ry = 10.5;
  const openCy = mcy + 4.0;
  for (let y = Math.floor(openCy - ry - 4); y <= Math.ceil(openCy + ry + 4); y++) {
    for (let x = Math.floor(mcx - rx - 4); x <= Math.ceil(mcx + rx + 4); x++) {
      const nx = (x - mcx) / rx;
      // Anime D-shaped open mouth: flatter upper lip, softly rounded lower chin curve
      const topCurve = -0.68 + 0.22 * nx * nx;
      const botCurve = 0.96 - 0.85 * nx * nx;
      const ny = (y - openCy) / ry;
      const insideX = Math.abs(nx) <= 1.04;
      if (!insideX) continue;
      const dTop = ny - topCurve;
      const dBot = botCurve - ny;
      const minEdge = Math.min(dTop, dBot, (1.0 - Math.abs(nx)) * 1.4);

      if (minEdge > -0.14) {
        const fillA = smoothstep(-0.08, 0.08, minEdge);
        if (fillA > 0.01) {
          // Deep berry-rose mouth interior
          const depth = smoothstep(-0.6, 0.85, ny);
          setPx(cavity, x, y, 132 + depth * 34, 58 + depth * 18, 76 + depth * 20, Math.round(fillA * 255));
          // Upper teeth band
          const teethEdge = 0.20 - (ny - topCurve);
          if (teethEdge > -0.08 && dTop > -0.02) {
            const tA = smoothstep(-0.06, 0.08, teethEdge) * fillA;
            setPx(teeth, x, y, 252, 249, 252, Math.round(tA * 245));
          }
          // Soft rose tongue dome in lower half
          const tongueTop = 0.24 + 0.24 * nx * nx;
          const tDist = ny - tongueTop;
          if (tDist > -0.10) {
            const tgA = smoothstep(-0.08, 0.12, tDist) * fillA;
            const hi = smoothstep(0.65, 0.15, Math.hypot(nx * 0.8, ny - 0.55));
            setPx(tongue, x, y, 224 + hi * 18, 128 + hi * 24, 146 + hi * 22, Math.round(tgA * 250));
          }
        }
        // Crisp dark-mauve open lip outline
        const borderBand = Math.abs(minEdge);
        if (borderBand < 0.18) {
          const lineA = smoothstep(0.18, 0.04, borderBand) * (dTop < 0.22 ? 1.0 : 0.72);
          setPx(lipOpen, x, y, 88, 56, 72, Math.round(lineA * 240));
        }
      }
    }
  }

  // Dedicated O/U rounded pout mouth
  const prx = 6.2, pry = 6.0;
  const poutCy = mcy + 2.2;
  for (let y = Math.floor(poutCy - pry - 4); y <= Math.ceil(poutCy + pry + 4); y++) {
    for (let x = Math.floor(mcx - prx - 4); x <= Math.ceil(mcx + prx + 4); x++) {
      const d = Math.hypot((x - mcx) / prx, (y - poutCy) / pry);
      if (d <= 1.25) {
        if (d < 0.96) {
          const fA = smoothstep(0.98, 0.78, d);
          const shade = smoothstep(-1, 1, (y - poutCy) / pry);
          blendPx(pout, x, y, 168 + shade * 42, 78 + shade * 30, 96 + shade * 30, Math.round(fA * 248));
        }
        const ring = Math.abs(d - 0.96);
        if (ring < 0.24) {
          const rA = smoothstep(0.24, 0.05, ring);
          blendPx(pout, x, y, 84, 54, 70, Math.round(rA * 235));
        }
      }
    }
  }

  return { cavity, teeth, tongue, lipOpen, pout };
}

/**
 * Render Nukoruku's signature dark-rimmed Wellington/round glasses with 4x4 supersampled SDF
 * matched pixel-for-pixel to master_front.png (unbroken upper brow rim, crisp curved nose bridge,
 * subtle temple hinges, glossy cool-slate top rim highlight, and delicate translucent glass glint).
 */
function buildGlasses() {
  const out = createEmpty(W, H);
  const midX = 430.5;
  const lensDx = 29.8; // lens centers at 400.7 and 460.3
  const lensCy = 186.5;

  // Evaluates signed distance to one lens inner contour (negative = inside glass, 0 = inner rim edge)
  function lensContour(pxX, pxY, side) {
    // side: -1 = viewer left (right eye), +1 = viewer right (left eye)
    const cx = midX + side * lensDx;
    const lx = (pxX - cx) * side; // + toward outer temple, - toward nose bridge
    const ly = pxY - lensCy;      // - up, + down
    const topT = smoothstep(8, -10, ly);
    const outerT = smoothstep(-2, 16, lx);
    const topFlatten = 1.0 + 0.07 * topT;
    const outerLift = -1.3 * outerT;
    const rx = 20.6 + 1.5 * outerT * topT;
    const ry = 17.6;
    const nx = lx / rx;
    const ny = (ly - outerLift) / ry;
    const p = 2.08 + 0.34 * topT;
    const d = Math.pow(Math.pow(Math.abs(nx), p) + Math.pow(Math.abs(ny * topFlatten), p), 1 / p);
    return (d - 1.0) * 19.0;
  }

  // Distance to a line segment
  function sdSeg(pxX, pxY, ax, ay, bx, by) {
    const pax = pxX - ax, pay = pxY - ay;
    const bax = bx - ax, bay = by - ay;
    const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay || 1e-6), 0, 1);
    return Math.hypot(pax - bax * h, pay - bay * h);
  }

  const SUB = 4;
  for (let y = 160; y <= 216; y++) {
    for (let x = 362; x <= 500; x++) {
      let sumR = 0, sumG = 0, sumB = 0, sumA = 0;
      for (let sy = 0; sy < SUB; sy++) {
        for (let sx = 0; sx < SUB; sx++) {
          const fx = x + (sx + 0.5) / SUB - 0.5;
          const fy = y + (sy + 0.5) / SUB - 0.5;

          const dL = lensContour(fx, fy, -1);
          const dR = lensContour(fx, fy, 1);

          // Variable rim thickness: thicker browline on top (~4.6px), refined bottom rim (~2.7px)
          const topWeight = smoothstep(190, 171, fy);
          const rimThick = 2.65 + topWeight * 2.15;

          const inRimL = dL >= 0 && dL <= rimThick;
          const inRimR = dR >= 0 && dR <= rimThick;

          // Curved nose bridge spanning between inner rims around y = 180.5
          const bnx = (fx - midX) / 10.2;
          const bridgeY = 180.0 + 2.6 * bnx * bnx;
          const inBridge = Math.abs(bnx) <= 1.05 && Math.abs(fy - bridgeY) <= 1.95;

          // Subtle flared temple wing tips on outer corners (matching master_front wings at x=369 and 492)
          const wingL = sdSeg(fx, fy, 376.5, 173.5, 369.5, 172.0) <= 2.35;
          const wingR = sdSeg(fx, fy, 484.5, 173.5, 491.5, 172.0) <= 2.35;

          if (inRimL || inRimR || inBridge || wingL || wingR) {
            // Crisp dark charcoal/black anime frame with subtle cool-slate specular highlight along upper browline
            const isTopSpec = fy >= 166.5 && fy <= 171.2 && (inRimL || inRimR) && Math.abs(fx - midX) > 12 && Math.abs(fx - midX) < 56;
            const spec = isTopSpec ? 0.28 * smoothstep(2.4, 0.2, Math.abs(fy - 168.4)) : 0;
            const r = 24 + spec * 115;
            const g = 25 + spec * 122;
            const b = 34 + spec * 140;
            sumR += r; sumG += g; sumB += b; sumA += 1.0;
          } else if (dL < 0 || dR < 0) {
            // Very delicate translucent glass tint + diagonal reflection inside lenses
            const side = dL < 0 ? -1 : 1;
            const cx = midX + side * lensDx;
            const streak = Math.abs((fx - cx) * 0.72 + (fy - lensCy) * 0.69 + 8.0);
            const glint = streak < 3.6 && fy < lensCy + 5 ? smoothstep(3.6, 0.5, streak) * 0.18 : 0;
            const a = 0.03 + glint;
            sumR += 238 * a; sumG += 245 * a; sumB += 255 * a; sumA += a;
          }
        }
      }
      const avgA = sumA / (SUB * SUB);
      if (avgA > 0.004) {
        const r = sumR / sumA;
        const g = sumG / sumA;
        const b = sumB / sumA;
        setPx(out, x, y, r, g, b, Math.round(avgA * 255));
      }
    }
  }
  return out;
}

/**
 * Extract signature large dark navy hair ribbon bow (bow_head_L) from master_front,
 * with a clean 2px inward tuck strictly along the bow's contact span (y 50..162) so no stray hair outline leaks.
 */
function extractHairRibbon(masterPng, backH, bangs, sides) {
  const mask = new Uint8Array(W * H);
  for (let y = 32; y <= 176; y++) {
    for (let x = 472; x <= 562; x++) {
      if (px(masterPng, x, y)[3] < 12) continue;
      const hairA = Math.max(px(backH, x, y)[3], px(bangs, x, y)[3], px(sides, x, y)[3]);
      if (hairA < 110) {
        mask[y * W + x] = 1;
      }
    }
  }

  // Dilate inward by 2px strictly along the bow's vertical contact span (y 54..158)
  const dist = new Int8Array(W * H).fill(99);
  let frontier = [];
  for (let y = 32; y <= 176; y++) {
    for (let x = 472; x <= 562; x++) {
      const p = y * W + x;
      if (mask[p]) {
        dist[p] = 0;
        frontier.push(p);
      }
    }
  }
  for (let d = 1; d <= 2 && frontier.length; d++) {
    const next = [];
    for (const p of frontier) {
      const x = p % W, y = (p - x) / W;
      if (y < 54 || y > 158) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 54 || yy > 158) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 470 || xx > 562) continue;
          const q = yy * W + xx;
          if (dist[q] === 99 && px(masterPng, xx, yy)[3] > 40) {
            dist[q] = d;
            next.push(q);
          }
        }
      }
    }
    frontier = next;
  }

  const out = createEmpty(W, H);
  for (let y = 32; y <= 176; y++) {
    for (let x = 470; x <= 562; x++) {
      const d = dist[y * W + x];
      if (d > 2) continue;
      const [r, g, b, a] = px(masterPng, x, y);
      const fade = d === 0 ? 1 : smoothstep(3, 0, d);
      setPx(out, x, y, r, g, b, Math.round(a * fade));
    }
  }
  return out;
}

/**
 * Softly feather the top 10px root edge of side hair locks so they tuck invisibly under bangs/crown.
 */
function featherSideHairTop(src, isLeft) {
  const out = createEmpty(W, H);
  for (let x = isLeft ? MID_X : 0; x < (isLeft ? W : MID_X); x++) {
    let topY = -1;
    for (let y = 120; y <= 280; y++) {
      if (px(src, x, y)[3] > 20) {
        topY = y;
        break;
      }
    }
    if (topY < 0) continue;
    for (let y = topY; y <= 285; y++) {
      const [r, g, b, a] = px(src, x, y);
      if (a === 0) continue;
      const fade = smoothstep(topY, topY + 12, y);
      setPx(out, x, y, r, g, b, Math.round(a * fade));
    }
  }
  return out;
}

/**
 * Generate crisp 256x256 character capsule portrait avatar.png from master_front.
 */
function buildAvatar256(masterPng) {
  const size = 256;
  const out = new PNG({ width: size, height: size });
  // Crop square around head/shoulders (x: 292..572, y: 26..306 -> 280x280)
  const cropX = 292, cropY = 26, cropS = 280;
  for (let y = 0; y < size; y++) {
    const sy = cropY + (y + 0.5) * (cropS / size) - 0.5;
    const y0 = Math.floor(sy), fy = sy - y0;
    for (let x = 0; x < size; x++) {
      const sx = cropX + (x + 0.5) * (cropS / size) - 0.5;
      const x0 = Math.floor(sx), fx = sx - x0;
      // Bilinear sample premultiplied RGBA
      const p00 = px(masterPng, x0, y0);
      const p10 = px(masterPng, x0 + 1, y0);
      const p01 = px(masterPng, x0, y0 + 1);
      const p11 = px(masterPng, x0 + 1, y0 + 1);
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const a = (p00[3] * w00 + p10[3] * w10 + p01[3] * w01 + p11[3] * w11) / 255;
      const pr = (p00[0] * p00[3] * w00 + p10[0] * p10[3] * w10 + p01[0] * p01[3] * w01 + p11[0] * p11[3] * w11) / 255;
      const pg = (p00[1] * p00[3] * w00 + p10[1] * p10[3] * w10 + p01[1] * p01[3] * w01 + p11[1] * p11[3] * w11) / 255;
      const pb = (p00[2] * p00[3] * w00 + p10[2] * p10[3] * w10 + p01[2] * p01[3] * w01 + p11[2] * p11[3] * w11) / 255;
      // Soft cool-lavender backdrop matching studio light capsules
      const bgR = 240, bgG = 243, bgB = 252;
      const di = (y * size + x) * 4;
      out.data[di] = clamp(Math.round(pr + bgR * (1 - a)), 0, 255);
      out.data[di + 1] = clamp(Math.round(pg + bgG * (1 - a)), 0, 255);
      out.data[di + 2] = clamp(Math.round(pb + bgB * (1 - a)), 0, 255);
      out.data[di + 3] = 255;
    }
  }
  return out;
}

// Run deterministic extractions
const bodyInner = buildBodyInner(bodyInnerRaw);
const neckShadow = buildNeckShadow(bodyInner);
const skirtPleated = extractPleatedSkirt(master, cardiganTorso);
const armR = copyRegion(arms, (x) => x < MID_X);
const armL = copyRegion(arms, (x) => x >= MID_X);
const { earR, earL } = extractEars(headFeatures, faceBase);

const browR = extractCleanBrow(headFeatures, faceBase, 374, 424, 148, 166);
const browL = extractCleanBrow(headFeatures, faceBase, 438, 488, 148, 166);
const nose = extractFeatureByDiff(headFeatures, faceBase, 422, 440, 200, 218, 14, 40);
const mouthClosed = extractFeatureByDiff(headFeatures, faceBase, 416, 446, 222, 236, 14, 44);

const eyeR = splitCommercialEye(headFeatures, faceBase, 368, 424, 160, 208);
const eyeL = splitCommercialEye(headFeatures, faceBase, 438, 494, 160, 208);
const eyeRClosed = buildClosedEye(eyeR.center[0], eyeR.center[1] + 2, 16.5, false);
const eyeLClosed = buildClosedEye(eyeL.center[0], eyeL.center[1] + 2, 16.5, true);
const eyeRStarry = buildStarryEye(eyeR.center[0], eyeR.center[1], eyeR.rx, eyeR.ry);
const eyeLStarry = buildStarryEye(eyeL.center[0], eyeL.center[1], eyeL.rx, eyeL.ry);

const mouthBox = alphaBounds(mouthClosed, 10) ?? { minX: 425, minY: 227, maxX: 437, maxY: 230 };
const mouthCenter = [(mouthBox.minX + mouthBox.maxX) * 0.5, (mouthBox.minY + mouthBox.maxY) * 0.5];
const mouthKit = buildCommercialMouthKit(mouthCenter[0], mouthCenter[1]);

const hairSideR = featherSideHairTop(sideHair, false);
const hairSideL = featherSideHairTop(sideHair, true);
const glasses = buildGlasses();
const bowHeadL = extractHairRibbon(master, backHair, frontBangs, sideHair);
const avatarPng = buildAvatar256(master);

const headPivot = [431.0, 248.0];
const neckPivot = [431.0, 276.0];

// Harmonize vertical framing with Studio's desktop & mobile safe-area layout (clear top bar on 390x844 mobile + open sheet!)
const FRAME_SCALE = 0.92;
const FRAME_OFFSET_Y = 92;
function mapPt(pt) {
  return [
    Number((MID_X + (pt[0] - MID_X) * FRAME_SCALE).toFixed(2)),
    Number((pt[1] * FRAME_SCALE + FRAME_OFFSET_Y).toFixed(2)),
  ];
}
function remapLayer(src) {
  const out = createEmpty(W, H);
  const b = alphaBounds(src, 2);
  if (!b) return out;
  const x0 = Math.max(0, Math.floor(MID_X + (b.minX - 2 - MID_X) * FRAME_SCALE));
  const x1 = Math.min(W - 1, Math.ceil(MID_X + (b.maxX + 2 - MID_X) * FRAME_SCALE));
  const y0 = Math.max(0, Math.floor((b.minY - 2) * FRAME_SCALE + FRAME_OFFSET_Y));
  const y1 = Math.min(H - 1, Math.ceil((b.maxY + 2) * FRAME_SCALE + FRAME_OFFSET_Y));
  for (let y = y0; y <= y1; y++) {
    const sy = (y - FRAME_OFFSET_Y) / FRAME_SCALE;
    const sy0 = Math.floor(sy), fy = sy - sy0;
    for (let x = x0; x <= x1; x++) {
      const sx = MID_X + (x - MID_X) / FRAME_SCALE;
      const sx0 = Math.floor(sx), fx = sx - sx0;
      const p00 = px(src, sx0, sy0);
      const p10 = px(src, sx0 + 1, sy0);
      const p01 = px(src, sx0, sy0 + 1);
      const p11 = px(src, sx0 + 1, sy0 + 1);
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const a = p00[3] * w00 + p10[3] * w10 + p01[3] * w01 + p11[3] * w11;
      if (a <= 0.5) continue;
      const pr = p00[0] * p00[3] * w00 + p10[0] * p10[3] * w10 + p01[0] * p01[3] * w01 + p11[0] * p11[3] * w11;
      const pg = p00[1] * p00[3] * w00 + p10[1] * p10[3] * w10 + p01[1] * p01[3] * w01 + p11[1] * p11[3] * w11;
      const pb = p00[2] * p00[3] * w00 + p10[2] * p10[3] * w10 + p01[2] * p01[3] * w01 + p11[2] * p11[3] * w11;
      setPx(out, x, y, pr / a, pg / a, pb / a, a);
    }
  }
  return out;
}

function createPackWriter(targetDir, packId, width, height) {
  const parentDir = path.dirname(targetDir);
  fs.mkdirSync(parentDir, { recursive: true });
  const stageDir = path.join(parentDir, `.${packId}.staging.${process.pid}.${Date.now()}`);
  const stagePartsDir = path.join(stageDir, 'parts');
  fs.mkdirSync(stagePartsDir, { recursive: true });

  const partsMeta = [];
  const compositePng = createEmpty(width, height);
  let nextZ = 0;

  function cropAndSave(png, id, pad = 8) {
    let { minX, minY, maxX, maxY } = alphaBounds(png, 6) ?? { minX: 0, minY: 0, maxX: -1, maxY: -1 };
    if (maxX < minX || maxY < minY) {
      minX = Math.floor(width / 2) - 1;
      minY = Math.floor(height / 4) - 1;
      maxX = minX + 3;
      maxY = minY + 3;
    }
    const x0 = Math.max(0, minX - pad);
    const y0 = Math.max(0, minY - pad);
    const x1 = Math.min(width - 1, maxX + pad);
    const y1 = Math.min(height - 1, maxY + pad);
    const cw = Math.max(2, x1 - x0 + 1);
    const ch = Math.max(2, y1 - y0 + 1);
    const cropped = new PNG({ width: cw, height: ch });
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const si = ((y0 + y) * width + (x0 + x)) * 4;
        const di = (y * cw + x) * 4;
        cropped.data[di] = png.data[si];
        cropped.data[di + 1] = png.data[si + 1];
        cropped.data[di + 2] = png.data[si + 2];
        cropped.data[di + 3] = png.data[si + 3];
      }
    }
    fs.writeFileSync(path.join(stagePartsDir, `${id}.png`), PNG.sync.write(cropped));
    return { x: x0, y: y0, w: cw, h: ch };
  }

  function registerPart({
    id, name, nameZh, group, png, pivotPx, meshCols = 8, meshRows = 8,
    clipBy, opacity = 1, visible = true, includeInSanity = true, pad = 8,
  }) {
    const framedPng = remapLayer(png);
    const framedPivot = mapPt(pivotPx);
    const bounds = cropAndSave(framedPng, id, pad);
    const meta = {
      id,
      name,
      nameZh,
      group,
      zIndex: nextZ++,
      pivot: framedPivot,
      meshCols,
      meshRows,
      src: `./characters/${packId}/parts/${id}.png`,
      bounds,
      visible,
      opacity,
    };
    if (clipBy) meta.clipBy = clipBy;
    partsMeta.push(meta);
    if (includeInSanity && visible && opacity > 0) {
      for (let i = 0; i < width * height * 4; i += 4) {
        const sa = (framedPng.data[i + 3] / 255) * opacity;
        if (sa <= 0.001) continue;
        const da = compositePng.data[i + 3] / 255;
        const oa = sa + da * (1 - sa);
        compositePng.data[i] = Math.round((framedPng.data[i] * sa + compositePng.data[i] * da * (1 - sa)) / oa);
        compositePng.data[i + 1] = Math.round((framedPng.data[i + 1] * sa + compositePng.data[i + 1] * da * (1 - sa)) / oa);
        compositePng.data[i + 2] = Math.round((framedPng.data[i + 2] * sa + compositePng.data[i + 2] * da * (1 - sa)) / oa);
        compositePng.data[i + 3] = Math.round(oa * 255);
      }
    }
  }

  function writeAvatar(avatarPng) {
    fs.writeFileSync(path.join(stageDir, 'avatar.png'), PNG.sync.write(avatarPng));
  }

  function commit(manifestHeader, sanityOutPath = null) {
    const sortedParts = [...partsMeta].sort((a, b) => a.zIndex - b.zIndex);
    const rig = {
      schema: 2,
      ...manifestHeader,
      canvasWidth: width,
      canvasHeight: height,
      parts: sortedParts,
    };
    fs.writeFileSync(path.join(stageDir, 'rig.json'), JSON.stringify(rig, null, 2));
    for (const p of sortedParts) {
      const f = path.join(stagePartsDir, `${p.id}.png`);
      if (!fs.existsSync(f)) throw new Error(`Staging verification failed: missing ${f}`);
    }
    try {
      if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
      fs.renameSync(stageDir, targetDir);
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EXDEV')) {
        fs.mkdirSync(targetDir, { recursive: true });
        fs.cpSync(stageDir, targetDir, { recursive: true, force: true });
        fs.rmSync(stageDir, { recursive: true, force: true });
      } else {
        throw err;
      }
    }
    if (sanityOutPath) {
      fs.writeFileSync(sanityOutPath, PNG.sync.write(compositePng));
    }
    return rig;
  }

  function abort() {
    if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
  }

  return { registerPart, writeAvatar, commit, abort };
}

const writer = createPackWriter(TARGET_DIR, 'nukoruku', W, H);

try {
  // Back hair & body layers (zIndex 0..6)
  writer.registerPart({ id: 'back_hair', name: 'Back Hair', nameZh: '波浪后发', group: 'hair', png: backHair, pivotPx: [431, 145], meshCols: 16, meshRows: 14 });
  writer.registerPart({ id: 'arm_R', name: 'Right Arm & Sleeve', nameZh: '右手臂与开衫袖', group: 'body', png: armR, pivotPx: [348, 326], meshCols: 10, meshRows: 14 });
  writer.registerPart({ id: 'arm_L', name: 'Left Arm & Sleeve', nameZh: '左手臂与开衫袖', group: 'body', png: armL, pivotPx: [514, 326], meshCols: 10, meshRows: 14 });
  writer.registerPart({ id: 'body_inner', name: 'Inner Shirt, Tie & Tights', nameZh: '内搭衬衫、领带与黑丝', group: 'body', png: bodyInner, pivotPx: neckPivot, meshCols: 16, meshRows: 36 });
  writer.registerPart({ id: 'neck_shadow', name: 'Neck Shadow', nameZh: '颈部动态阴影', group: 'body', png: neckShadow, pivotPx: [431, 256], meshCols: 6, meshRows: 4, clipBy: 'body_inner' });
  writer.registerPart({ id: 'skirt_pleated', name: 'Pleated Skirt', nameZh: '深蓝百褶裙', group: 'body', png: skirtPleated, pivotPx: [431, 602], meshCols: 16, meshRows: 14 });
  writer.registerPart({ id: 'jacket_torso', name: 'Navy Knit Cardigan', nameZh: '深蓝针织开衫', group: 'body', png: cardiganTorso, pivotPx: [431, 310], meshCols: 14, meshRows: 12 });

  // Head & ears (zIndex 7..10)
  writer.registerPart({ id: 'ear_R', name: 'Right Ear', nameZh: '右耳', group: 'head', png: earR, pivotPx: [374, 186], meshCols: 4, meshRows: 4 });
  writer.registerPart({ id: 'ear_L', name: 'Left Ear', nameZh: '左耳', group: 'head', png: earL, pivotPx: [488, 186], meshCols: 4, meshRows: 4 });
  writer.registerPart({ id: 'face_base', name: 'Face Base', nameZh: '脸部底模', group: 'head', png: faceBase, pivotPx: headPivot, meshCols: 14, meshRows: 14 });
  writer.registerPart({ id: 'nose', name: 'Nose', nameZh: '鼻尖', group: 'face', png: nose, pivotPx: [431, 211], meshCols: 2, meshRows: 2 });

  // 8-Layer Jelly Eyes + Starry + Closed (zIndex 11..30)
  writer.registerPart({ id: 'eye_R_sclera', name: 'Right Sclera (Mask)', nameZh: '右眼眼白（蒙版）', group: 'face', png: eyeR.scleraPng, pivotPx: eyeR.center, meshCols: 8, meshRows: 4 });
  writer.registerPart({ id: 'eye_L_sclera', name: 'Left Sclera (Mask)', nameZh: '左眼眼白（蒙版）', group: 'face', png: eyeL.scleraPng, pivotPx: eyeL.center, meshCols: 8, meshRows: 4 });
  writer.registerPart({ id: 'eye_R_iris', name: 'Right Iris', nameZh: '右眼虹膜', group: 'face', png: eyeR.irisPng, pivotPx: eyeR.center, meshCols: 6, meshRows: 6, clipBy: 'eye_R_sclera' });
  writer.registerPart({ id: 'eye_L_iris', name: 'Left Iris', nameZh: '左眼虹膜', group: 'face', png: eyeL.irisPng, pivotPx: eyeL.center, meshCols: 6, meshRows: 6, clipBy: 'eye_L_sclera' });
  writer.registerPart({ id: 'eye_R_iris_glow', name: 'Right Iris Glow', nameZh: '右眼虹膜光晕', group: 'face', png: eyeR.irisGlowPng, pivotPx: eyeR.center, meshCols: 4, meshRows: 4, clipBy: 'eye_R_sclera' });
  writer.registerPart({ id: 'eye_L_iris_glow', name: 'Left Iris Glow', nameZh: '左眼虹膜光晕', group: 'face', png: eyeL.irisGlowPng, pivotPx: eyeL.center, meshCols: 4, meshRows: 4, clipBy: 'eye_L_sclera' });
  writer.registerPart({ id: 'eye_R_highlight_sub', name: 'Right Sub-Highlight', nameZh: '右眼次高光', group: 'face', png: eyeR.hlSubPng, pivotPx: eyeR.center, meshCols: 4, meshRows: 4, clipBy: 'eye_R_sclera' });
  writer.registerPart({ id: 'eye_L_highlight_sub', name: 'Left Sub-Highlight', nameZh: '左眼次高光', group: 'face', png: eyeL.hlSubPng, pivotPx: eyeL.center, meshCols: 4, meshRows: 4, clipBy: 'eye_L_sclera' });
  writer.registerPart({ id: 'eye_R_highlight_main', name: 'Right Main Highlight', nameZh: '右眼主高光', group: 'face', png: eyeR.hlMainPng, pivotPx: eyeR.center, meshCols: 4, meshRows: 4, clipBy: 'eye_R_sclera' });
  writer.registerPart({ id: 'eye_L_highlight_main', name: 'Left Main Highlight', nameZh: '左眼主高光', group: 'face', png: eyeL.hlMainPng, pivotPx: eyeL.center, meshCols: 4, meshRows: 4, clipBy: 'eye_L_sclera' });
  writer.registerPart({ id: 'eye_R_starry', name: 'Right Starry Sparkle', nameZh: '右眼星星眼', group: 'face', png: eyeRStarry, pivotPx: eyeR.center, meshCols: 4, meshRows: 4, clipBy: 'eye_R_sclera', includeInSanity: false });
  writer.registerPart({ id: 'eye_L_starry', name: 'Left Starry Sparkle', nameZh: '左眼星星眼', group: 'face', png: eyeLStarry, pivotPx: eyeL.center, meshCols: 4, meshRows: 4, clipBy: 'eye_L_sclera', includeInSanity: false });
  writer.registerPart({ id: 'eye_R_lashes_lower', name: 'Right Lower Lashes', nameZh: '右眼下睫毛', group: 'face', png: eyeR.lashesLowerPng, pivotPx: eyeR.center, meshCols: 6, meshRows: 2 });
  writer.registerPart({ id: 'eye_L_lashes_lower', name: 'Left Lower Lashes', nameZh: '左眼下睫毛', group: 'face', png: eyeL.lashesLowerPng, pivotPx: eyeL.center, meshCols: 6, meshRows: 2 });
  writer.registerPart({ id: 'eye_R_lashes_upper', name: 'Right Upper Lashes', nameZh: '右眼上睫毛', group: 'face', png: eyeR.lashesUpperPng, pivotPx: eyeR.center, meshCols: 10, meshRows: 4 });
  writer.registerPart({ id: 'eye_L_lashes_upper', name: 'Left Upper Lashes', nameZh: '左眼上睫毛', group: 'face', png: eyeL.lashesUpperPng, pivotPx: eyeL.center, meshCols: 10, meshRows: 4 });
  writer.registerPart({ id: 'eye_R_crease', name: 'Right Eyelid Crease', nameZh: '右眼双眼皮', group: 'face', png: eyeR.creasePng, pivotPx: eyeR.center, meshCols: 6, meshRows: 2 });
  writer.registerPart({ id: 'eye_L_crease', name: 'Left Eyelid Crease', nameZh: '左眼双眼皮', group: 'face', png: eyeL.creasePng, pivotPx: eyeL.center, meshCols: 6, meshRows: 2 });
  writer.registerPart({ id: 'eye_R_closed', name: 'Right Closed Smile', nameZh: '右眼闭眼微笑', group: 'face', png: eyeRClosed, pivotPx: eyeR.center, meshCols: 8, meshRows: 4, includeInSanity: false });
  writer.registerPart({ id: 'eye_L_closed', name: 'Left Closed Smile', nameZh: '左眼闭眼微笑', group: 'face', png: eyeLClosed, pivotPx: eyeL.center, meshCols: 8, meshRows: 4, includeInSanity: false });

  // 6-Layer AIUEO / VBridger Mouth (zIndex 31..36)
  writer.registerPart({ id: 'mouth_cavity', name: 'Mouth Cavity (Mask)', nameZh: '口腔内壁（蒙版）', group: 'face', png: mouthKit.cavity, pivotPx: mouthCenter, meshCols: 8, meshRows: 6, includeInSanity: false });
  writer.registerPart({ id: 'mouth_tongue', name: 'Mouth Tongue', nameZh: '舌头', group: 'face', png: mouthKit.tongue, pivotPx: mouthCenter, meshCols: 6, meshRows: 4, clipBy: 'mouth_cavity', includeInSanity: false });
  writer.registerPart({ id: 'mouth_teeth', name: 'Upper Teeth', nameZh: '上排牙齿', group: 'face', png: mouthKit.teeth, pivotPx: mouthCenter, meshCols: 6, meshRows: 2, clipBy: 'mouth_cavity', includeInSanity: false });
  writer.registerPart({ id: 'mouth_lip_open', name: 'Open Lip Outline', nameZh: '张口唇线', group: 'face', png: mouthKit.lipOpen, pivotPx: mouthCenter, meshCols: 8, meshRows: 6, includeInSanity: false });
  writer.registerPart({ id: 'mouth_pout', name: 'Rounded Pout O/U', nameZh: '嘟嘴圆唇', group: 'face', png: mouthKit.pout, pivotPx: mouthCenter, meshCols: 6, meshRows: 6, includeInSanity: false });
  writer.registerPart({ id: 'mouth_closed', name: 'Closed Lip Line', nameZh: '闭口唇线', group: 'face', png: mouthClosed, pivotPx: mouthCenter, meshCols: 8, meshRows: 4 });

  // Brows, Front Hair & Signature Accessories (zIndex 37..43)
  writer.registerPart({ id: 'brow_R', name: 'Right Eyebrow', nameZh: '右眉毛', group: 'face', png: browR, pivotPx: [397, 160], meshCols: 8, meshRows: 2 });
  writer.registerPart({ id: 'brow_L', name: 'Left Eyebrow', nameZh: '左眉毛', group: 'face', png: browL, pivotPx: [463, 160], meshCols: 8, meshRows: 2 });
  writer.registerPart({ id: 'hair_side_R', name: 'Right Wavy Side Hair', nameZh: '右侧卷发', group: 'hair', png: hairSideR, pivotPx: [358, 152], meshCols: 10, meshRows: 14 });
  writer.registerPart({ id: 'hair_side_L', name: 'Left Wavy Side Hair', nameZh: '左侧卷发', group: 'hair', png: hairSideL, pivotPx: [504, 152], meshCols: 10, meshRows: 14 });
  writer.registerPart({ id: 'hair_bangs', name: 'Front Bangs & Crown', nameZh: '前刘海与发冠', group: 'hair', png: frontBangs, pivotPx: [431, 108], meshCols: 14, meshRows: 12 });
  writer.registerPart({ id: 'glasses', name: 'Dark-Rimmed Glasses', nameZh: '黑框眼镜', group: 'accessory', png: glasses, pivotPx: [431, 186], meshCols: 10, meshRows: 6, visible: true });
  writer.registerPart({ id: 'bow_head_L', name: 'Navy Hair Ribbon', nameZh: '深蓝蝴蝶结发饰', group: 'accessory', png: bowHeadL, pivotPx: [486, 86], meshCols: 8, meshRows: 8, visible: true });

  writer.writeAvatar(avatarPng);

  const rig = writer.commit(
    {
      modelName: 'Nukoruku · NB3 Live2D Studio',
      version: '1.0.0-nb3-native-rgba',
      headPivot: mapPt(headPivot),
      neckPivot: mapPt(neckPivot),
      eyeLCenter: mapPt(eyeL.center),
      eyeRCenter: mapPt(eyeR.center),
      mouthCenter: mapPt(mouthCenter),
      bust: {
        left: mapPt([472, 412]),
        right: mapPt([390, 412]),
        radius: [Number((44 * FRAME_SCALE).toFixed(1)), Number((46 * FRAME_SCALE).toFixed(1))],
        amount: 0.48,
      },
    },
    SANITY_OUT
  );

  console.log(`Built nukoruku pack (${rig.parts.length} parts, schema ${rig.schema}) -> ${TARGET_DIR}`);
  if (SANITY_OUT) console.log(`Sanity composite written -> ${SANITY_OUT}`);
} catch (err) {
  writer.abort();
  throw err;
}
