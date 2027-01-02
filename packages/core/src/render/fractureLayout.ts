// D2: 破片フォーメーションスロット配置・負の空間ソフト反発・衝突分離ヘルパー。
import { hashInts } from "../graph/hash";

export const FRACTURE_FORMATIONS = ["scatter", "ring", "arc", "vShape", "wall", "orbit"] as const;
export type FractureFormation = (typeof FRACTURE_FORMATIONS)[number];

export const FRACTURE_NEG_SPACES = ["none", "center", "top", "bottom", "left", "right"] as const;
export type FractureNegativeSpace = (typeof FRACTURE_NEG_SPACES)[number];

function hashToUnit(h: number): number {
  return (h >>> 0) / 4294967296;
}

/** 負の空間（避ける領域）からスロットを押し出すソフト反発フォールバック（事前クランプ付き）。 */
export function repelFromNegativeSpace(
  x: number,
  y: number,
  w: number,
  h: number,
  neg: FractureNegativeSpace,
  idx: number,
): [number, number] {
  let rx = Math.max(1, Math.min(w - 2, x));
  let ry = Math.max(1, Math.min(h - 2, y));
  if (neg === "none") return [rx, ry];
  const cx = w * 0.5;
  const cy = h * 0.5;
  if (neg === "center") {
    const dx = rx - cx;
    const dy = ry - cy;
    const dist = Math.hypot(dx, dy);
    const minR = Math.min(w, h) * 0.28;
    if (dist < minR) {
      const ang = dist > 0.01 ? Math.atan2(dy, dx) : (idx * 2.399963) % (Math.PI * 2);
      rx = cx + Math.cos(ang) * minR;
      ry = cy + Math.sin(ang) * minR;
    }
  } else if (neg === "top" && ry < h * 0.36) {
    ry = h * 0.38 + (Math.max(0, ry) / Math.max(1, h * 0.36)) * (h * 0.14);
  } else if (neg === "bottom" && ry > h * 0.64) {
    ry = h * 0.62 - (Math.min(h * 0.36, ry - h * 0.64) / Math.max(1, h * 0.36)) * (h * 0.14);
  } else if (neg === "left" && rx < w * 0.36) {
    rx = w * 0.38 + (Math.max(0, rx) / Math.max(1, w * 0.36)) * (w * 0.14);
  } else if (neg === "right" && rx > w * 0.64) {
    rx = w * 0.62 - (Math.min(w * 0.36, rx - w * 0.64) / Math.max(1, w * 0.36)) * (w * 0.14);
  }
  return [Math.max(1, Math.min(w - 2, rx)), Math.max(1, Math.min(h - 2, ry))];
}

/** フォーメーション種別ごとの決定論目標スロット配列を生成し、クランプ後の重複を分離する。 */
export function buildFormationSlots(
  count: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
  formation: FractureFormation,
  spread: number,
  neg: FractureNegativeSpace,
  seed: number,
): Array<[number, number]> {
  const slots: Array<[number, number]> = [];
  const effSpread = Math.max(0, spread);
  const maxRank = Math.max(1, Math.ceil(count * 0.5));
  for (let i = 0; i < count; i++) {
    if (effSpread <= 0.0001) {
      slots.push([cx, cy]);
      continue;
    }
    const u = count > 1 ? i / (count - 1) : 0.5;
    let sx = cx;
    let sy = cy;
    if (formation === "ring" || formation === "orbit") {
      const ang = (i / Math.max(1, count)) * Math.PI * 2 - Math.PI * 0.5;
      const rad = effSpread * (formation === "orbit" ? 0.85 + 0.25 * (i & 1) : 1);
      sx = cx + Math.cos(ang) * rad;
      sy = cy + Math.sin(ang) * rad;
    } else if (formation === "arc") {
      const ang = -Math.PI * 0.85 + u * Math.PI * 0.7;
      sx = cx + Math.cos(ang) * effSpread;
      sy = cy + Math.sin(ang) * effSpread;
    } else if (formation === "vShape") {
      const side = i % 2 === 0 ? -1 : 1;
      const rank = Math.floor(i / 2) + 1;
      const rn = rank / maxRank;
      sx = cx + side * rn * effSpread;
      sy = cy - effSpread * 0.35 + rn * effSpread * 0.9;
    } else if (formation === "wall") {
      sx = cx + (u - 0.5) * effSpread * 1.9;
      sy = cy - effSpread * 0.55 + ((i & 1) === 0 ? -1.5 : 1.5);
    } else {
      const ang = (i / Math.max(1, count)) * Math.PI * 2 + hashToUnit(hashInts(seed, i, 17)) * 0.6;
      const dist = effSpread * (0.55 + hashToUnit(hashInts(seed, i, 31)) * 0.65);
      sx = cx + Math.cos(ang) * dist;
      sy = cy + Math.sin(ang) * dist;
    }
    slots.push(repelFromNegativeSpace(sx, sy, w, h, neg, i));
  }
  if (effSpread > 0.0001) {
    for (let i = 1; i < slots.length; i++) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const [ax, ay] = slots[i]!;
        let collided = false;
        for (let j = 0; j < i; j++) {
          const [bx, by] = slots[j]!;
          if (Math.hypot(ax - bx, ay - by) < 1.5) {
            collided = true;
            break;
          }
        }
        if (!collided) break;
        const ang = (i * 2.399963 + attempt * 1.1) % (Math.PI * 2);
        const step = 2 + attempt * 1.5;
        slots[i] = repelFromNegativeSpace(ax + Math.cos(ang) * step, ay + Math.sin(ang) * step, w, h, neg, i);
      }
    }
  }
  return slots;
}
