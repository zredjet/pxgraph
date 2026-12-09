// Phase 12: 共通モーションライブラリ（標準ボーン名向けの決定的サイクル＆アクション曲線）。
// トップレベル `motion` または `clips.<name>.motion` で指定でき、`rig` ボーンへ自動合成される。

import type { CompiledMotionSpec, EvalContext, JsonValue, MotionFacing, MotionPresetName } from "./types";

const TAU = Math.PI * 2;

export interface MotionPresetMeta {
  name: MotionPresetName;
  label: string;
  description: string;
  defaultFrames: number;
  defaultFps: number;
  defaultLoop: boolean;
  affectedBones: readonly string[];
}

export const MOTION_PRESETS: readonly MotionPresetMeta[] = [
  {
    name: "idle_breathe",
    label: "待機呼吸",
    description: "穏やかな上下呼吸・わずかな頭部うなずき・マント揺れ・武器の待機揺れ。",
    defaultFrames: 6,
    defaultFps: 6,
    defaultLoop: true,
    affectedBones: ["root", "torso", "head", "armL", "armR", "shoulderR", "elbowR", "handR", "capeAnchor", "cape", "weapon"],
  },
  {
    name: "walk_rpg4",
    label: "RPG 歩行",
    description: "RPG 4方向・横スクロール共通の 2 拍子歩行バウンス・交互脚ストライド・腕振り・マントたなびき。",
    defaultFrames: 6,
    defaultFps: 8,
    defaultLoop: true,
    affectedBones: ["root", "torso", "head", "legL", "legR", "armL", "armR", "shoulderR", "elbowR", "handR", "capeAnchor", "cape", "weapon"],
  },
  {
    name: "run_dash",
    label: "疾走ダッシュ",
    description: "前傾姿勢・大きめの脚ストライド・後方になびくマントと武器のスピード感ある走り。",
    defaultFrames: 6,
    defaultFps: 10,
    defaultLoop: true,
    affectedBones: ["root", "torso", "head", "legL", "legR", "armL", "armR", "shoulderR", "elbowR", "handR", "capeAnchor", "cape", "weapon"],
  },
  {
    name: "slash_combo3",
    label: "斬撃コンボ",
    description: "溜め→振り下ろし→フォロースルーのキレのある近接斬撃モーション（IK 腕＆FK 両対応）。",
    defaultFrames: 6,
    defaultFps: 12,
    defaultLoop: false,
    affectedBones: ["root", "torso", "head", "legL", "legR", "shoulderR", "armR", "elbowR", "handR", "capeAnchor", "cape", "weapon"],
  },
  {
    name: "cast_spell",
    label: "魔法詠唱",
    description: "わずかな浮遊・両腕/杖の掲げ・魔力振動・マント舞い上がり。",
    defaultFrames: 6,
    defaultFps: 8,
    defaultLoop: true,
    affectedBones: ["root", "torso", "head", "armL", "armR", "shoulderR", "elbowR", "handL", "handR", "capeAnchor", "cape", "weapon"],
  },
  {
    name: "hurt",
    label: "被弾ノックバック",
    description: "後方への鋭いのけぞり・頭部跳ね・腕防御ポーズからの戻り。",
    defaultFrames: 4,
    defaultFps: 10,
    defaultLoop: false,
    affectedBones: ["root", "torso", "head", "armL", "armR", "shoulderR", "elbowR", "capeAnchor", "cape"],
  },
  {
    name: "death",
    label: "戦闘不能・転倒",
    description: "よろめきから膝を折り地面へ倒れ込むワンショットモーション。",
    defaultFrames: 6,
    defaultFps: 8,
    defaultLoop: false,
    affectedBones: ["root", "torso", "head", "armL", "armR", "elbowR", "handR", "weapon", "capeAnchor"],
  },
  {
    name: "walk_4dir",
    label: "4 方向 RPG 歩行",
    description: "正面(down)・背面(up)は上下交互足踏み、横向き(right/left)は前後ストライドへ自動適応する 4 方向 RPG 歩行。",
    defaultFrames: 4,
    defaultFps: 8,
    defaultLoop: true,
    affectedBones: ["root", "torso", "head", "legL", "legR", "armL", "armR", "shoulderR", "elbowR", "handR", "capeAnchor", "weapon"],
  },
  {
    name: "attack_4dir",
    label: "4 方向 RPG 攻撃",
    description: "正面振り下ろし・背面突き上げ・左右なぎ払いを現在の向き（direction）へ自動適応する近接攻撃。",
    defaultFrames: 4,
    defaultFps: 10,
    defaultLoop: false,
    affectedBones: ["root", "torso", "head", "armL", "armR", "shoulderR", "elbowR", "handR", "weapon", "capeAnchor"],
  },
] as const;

export const MOTION_PRESET_NAMES: readonly MotionPresetName[] = MOTION_PRESETS.map((m) => m.name);
export const VALID_MOTION_FACINGS: readonly MotionFacing[] = ["down", "side", "up", "left"] as const;

export function isMotionPresetName(v: unknown): v is MotionPresetName {
  return typeof v === "string" && (MOTION_PRESET_NAMES as readonly string[]).includes(v);
}

export function isMotionFacing(v: unknown): v is MotionFacing {
  return typeof v === "string" && (VALID_MOTION_FACINGS as readonly string[]).includes(v);
}

export interface MotionBoneDelta {
  dx: number;
  dy: number;
  dAngle: number;
  dTargetX: number;
  dTargetY: number;
}

const ZERO_DELTA: MotionBoneDelta = { dx: 0, dy: 0, dAngle: 0, dTargetX: 0, dTargetY: 0 };

/** ボーン名を標準ロールへ正規化する。 */
function canonicalBoneRole(name: string): string {
  const low = name.toLowerCase();
  if (low === "root" || low === "pelvis" || low === "hip" || low === "hips") return "root";
  if (low === "torso" || low === "body" || low === "chest" || low === "spine") return "torso";
  if (low === "head" || low === "neck" || low === "face") return "head";
  if (low === "shoulderr" || low === "rshoulder") return "shoulderR";
  if (low === "shoulderl" || low === "lshoulder") return "shoulderL";
  if (low === "elbowr" || low === "relbow") return "elbowR";
  if (low === "elbowl" || low === "lelbow") return "elbowL";
  if (low === "armr" || low === "rarm") return "armR";
  if (low === "arml" || low === "larm") return "armL";
  if (low === "handr" || low === "rhand") return "handR";
  if (low === "handl" || low === "lhand") return "handL";
  if (low === "legr" || low === "rleg" || low === "footr") return "legR";
  if (low === "legl" || low === "lleg" || low === "footl") return "legL";
  if (low === "cape" || low === "capeanchor" || low === "cloak" || low === "scarf" || low === "tail") return "cape";
  if (low === "weapon" || low === "sword" || low === "staff" || low === "dagger" || low === "wand") return "weapon";
  return name;
}

/**
 * 指定モーションの汎用中間変数を算出する。
 * `ctx.vars` に `$motion_bob`, `$motion_stride`, `$motion_swing`, `$motion_cast`, `$motion_phase`
 * として注入されるため、リグ外のノード（`draw.capsule` の脚や `draw.ribbon` の先端など）も連動する。
 */
export function evalMotionVars(spec: CompiledMotionSpec, ctx: EvalContext): Record<string, number> {
  const k = spec.intensity;
  const u = (ctx.t + spec.phase) % 1;
  const th = u * TAU;
  const facingSign = spec.facing === "up" ? -0.6 : spec.facing === "down" ? 0.75 : 1.0;

  switch (spec.preset) {
    case "idle_breathe": {
      const breath = Math.sin(th);
      return {
        motion_phase: u,
        motion_bob: Math.round(breath * 0.9 * k),
        motion_stride: 0,
        motion_swing: Math.sin(th - 0.4) * 0.4 * k,
        motion_cast: 0,
      };
    }
    case "walk_rpg4": {
      const stride = Math.sin(th) * 2.2 * k * facingSign;
      const bounce = -Math.abs(Math.sin(th)) * 1.4 * k;
      return {
        motion_phase: u,
        motion_bob: Math.round(bounce),
        motion_stride: Math.round(stride),
        motion_swing: Math.sin(th) * 1.0 * k,
        motion_cast: 0,
      };
    }
    case "run_dash": {
      const stride = Math.sin(th) * 3.1 * k * facingSign;
      const bounce = -Math.abs(Math.sin(th)) * 1.8 * k + 0.6 * k;
      return {
        motion_phase: u,
        motion_bob: Math.round(bounce),
        motion_stride: Math.round(stride),
        motion_swing: Math.sin(th) * 1.5 * k,
        motion_cast: 0,
      };
    }
    case "slash_combo3": {
      // 0..0.3 溜め(-1) -> 0.3..0.65 振り抜き(+1.6) -> 0.65..1.0 余韻(+0.4 -> 0)
      let swing: number;
      if (u < 0.3) {
        swing = -(u / 0.3) * 1.1;
      } else if (u < 0.62) {
        const p = (u - 0.3) / 0.32;
        swing = -1.1 + p * 2.7;
      } else {
        const p = (u - 0.62) / 0.38;
        swing = 1.6 * (1 - p * 0.75);
      }
      return {
        motion_phase: u,
        motion_bob: Math.round((u >= 0.3 && u <= 0.68 ? 1.1 : -0.4) * k),
        motion_stride: Math.round((u >= 0.3 ? 1.8 : -0.8) * k),
        motion_swing: swing * k,
        motion_cast: 0,
      };
    }
    case "cast_spell": {
      const hover = -1.6 * k + Math.sin(th) * 0.9 * k;
      return {
        motion_phase: u,
        motion_bob: Math.round(hover),
        motion_stride: 0,
        motion_swing: Math.sin(th * 2) * 0.6 * k,
        motion_cast: (0.75 + 0.25 * Math.sin(th * 2)) * k,
      };
    }
    case "hurt": {
      const peak = Math.sin(Math.min(1, u) * Math.PI);
      return {
        motion_phase: u,
        motion_bob: Math.round(-peak * 0.8 * k),
        motion_stride: Math.round(-peak * 1.2 * k),
        motion_swing: -peak * 1.2 * k,
        motion_cast: 0,
      };
    }
    case "death": {
      const fall = Math.min(1, Math.max(0, (u - 0.15) / 0.85));
      const ease = fall * fall;
      return {
        motion_phase: u,
        motion_bob: Math.round(ease * 6.0 * k),
        motion_stride: Math.round(-ease * 1.5 * k),
        motion_swing: -ease * 1.8 * k,
        motion_cast: 0,
      };
    }
    case "walk_4dir": {
      const dir = ctx.direction ?? (spec.facing === "up" ? "up" : spec.facing === "left" ? "left" : spec.facing === "side" ? "right" : "down");
      const s = Math.sin(th);
      const signX = dir === "left" ? -1 : 1;
      const bounce = -Math.abs(s) * 1.2 * k;
      return {
        motion_phase: u,
        motion_bob: Math.round(bounce),
        motion_stride: Math.round(s * 2.0 * k * (dir === "right" || dir === "left" ? signX : 0.75)),
        motion_swing: s * 0.9 * k * signX,
        motion_cast: 0,
      };
    }
    case "attack_4dir": {
      const dir = ctx.direction ?? (spec.facing === "up" ? "up" : spec.facing === "left" ? "left" : spec.facing === "side" ? "right" : "down");
      const signX = dir === "left" ? -1 : 1;
      let swing: number;
      if (u < 0.25) swing = -(u / 0.25) * 0.9;
      else if (u < 0.65) swing = -0.9 + ((u - 0.25) / 0.4) * 2.4;
      else swing = 1.5 * (1 - ((u - 0.65) / 0.35) * 0.75);
      return {
        motion_phase: u,
        motion_bob: Math.round((u >= 0.25 && u <= 0.65 ? 0.9 : -0.3) * k),
        motion_stride: Math.round((u >= 0.25 ? 1.5 : -0.5) * k * signX),
        motion_swing: swing * k * signX,
        motion_cast: 0,
      };
    }
  }
}

/**
 * 標準ボーンに対する決定的なローカルデルタ（位置・回転・IK ターゲット）を返す。
 */
export function evalMotionBoneDelta(spec: CompiledMotionSpec, boneName: string, ctx: EvalContext): MotionBoneDelta {
  const role = canonicalBoneRole(boneName);
  const k = spec.intensity;
  const u = (ctx.t + spec.phase) % 1;
  const th = u * TAU;
  const sideScale = spec.facing === "side" ? 1.0 : spec.facing === "down" ? 0.65 : 0.55;

  switch (spec.preset) {
    case "idle_breathe": {
      const s = Math.sin(th);
      const s2 = Math.sin(th - 0.5);
      if (role === "torso" || role === "root") {
        return { dx: 0, dy: s * 0.7 * k, dAngle: s * 1.8 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "head") {
        return { dx: 0, dy: s2 * 0.4 * k, dAngle: s2 * 2.2 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return { dx: 0, dy: s * 0.5 * k, dAngle: s * 4 * k, dTargetX: s * 0.5 * k, dTargetY: s * 0.9 * k };
      }
      if (role === "elbowL" || role === "armL" || role === "handL") {
        return { dx: 0, dy: -s * 0.4 * k, dAngle: -s * 3 * k, dTargetX: -s * 0.4 * k, dTargetY: -s * 0.6 * k };
      }
      if (role === "cape") {
        return { dx: s2 * 0.6 * k, dy: 0, dAngle: s2 * 4 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "weapon") {
        return { dx: 0, dy: s * 0.5 * k, dAngle: s2 * 3 * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "walk_rpg4": {
      const s = Math.sin(th);
      const c = Math.cos(th);
      const bounce = -Math.abs(s) * 1.3 * k;
      if (role === "torso" || role === "root") {
        return { dx: c * 0.4 * sideScale * k, dy: bounce, dAngle: s * 4.5 * sideScale * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "head") {
        return { dx: 0, dy: bounce * 0.35, dAngle: -s * 2.5 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "legL") {
        return { dx: -s * 2.0 * sideScale * k, dy: Math.min(0, -c) * 1.1 * k, dAngle: -s * 16 * sideScale * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "legR") {
        return { dx: s * 2.0 * sideScale * k, dy: Math.min(0, c) * 1.1 * k, dAngle: s * 16 * sideScale * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return { dx: -s * 1.0 * sideScale * k, dy: bounce * 0.4, dAngle: -s * 14 * k, dTargetX: -s * 1.8 * sideScale * k, dTargetY: -Math.abs(s) * 1.2 * k };
      }
      if (role === "elbowL" || role === "armL" || role === "handL") {
        return { dx: s * 1.0 * sideScale * k, dy: bounce * 0.4, dAngle: s * 14 * k, dTargetX: s * 1.8 * sideScale * k, dTargetY: -Math.abs(s) * 1.0 * k };
      }
      if (role === "cape") {
        return { dx: -1.0 * sideScale * k + c * 0.8 * k, dy: bounce * 0.5, dAngle: 8 * sideScale * k + s * 6 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "weapon") {
        return { dx: -s * 0.8 * k, dy: bounce * 0.5, dAngle: -s * 10 * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "run_dash": {
      const s = Math.sin(th);
      const c = Math.cos(th);
      const bounce = -Math.abs(s) * 1.8 * k + 0.7 * k;
      if (role === "torso" || role === "root") {
        return { dx: 1.0 * sideScale * k, dy: bounce, dAngle: (8 + s * 4) * sideScale * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "head") {
        return { dx: 0.6 * sideScale * k, dy: bounce * 0.3, dAngle: -4 * sideScale * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "legL") {
        return { dx: -s * 3.0 * sideScale * k, dy: Math.min(0, -c) * 1.6 * k, dAngle: -s * 24 * sideScale * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "legR") {
        return { dx: s * 3.0 * sideScale * k, dy: Math.min(0, c) * 1.6 * k, dAngle: s * 24 * sideScale * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return { dx: -1.5 * sideScale * k, dy: bounce * 0.3, dAngle: -16 * k - s * 14 * k, dTargetX: (-2.0 - s * 2.2) * sideScale * k, dTargetY: -1.0 * k };
      }
      if (role === "cape") {
        return { dx: -2.2 * sideScale * k, dy: -0.6 * k, dAngle: 18 * sideScale * k + s * 8 * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "slash_combo3": {
      // 0..0.3 溜め -> 0.3..0.62 斬撃 -> 0.62..1.0 余韻
      let wind = 0;
      let strike = 0;
      if (u < 0.3) {
        wind = u / 0.3;
      } else if (u < 0.62) {
        const p = (u - 0.3) / 0.32;
        wind = 1 - p;
        strike = p;
      } else {
        const p = (u - 0.62) / 0.38;
        strike = 1 - p * 0.65;
      }
      if (role === "torso" || role === "root") {
        return {
          dx: (-1.4 * wind + 2.2 * strike) * k,
          dy: (-0.5 * wind + 1.0 * strike) * k,
          dAngle: (-10 * wind + 14 * strike) * k,
          dTargetX: 0,
          dTargetY: 0,
        };
      }
      if (role === "head") {
        return { dx: 0.4 * strike * k, dy: 0, dAngle: (-5 * wind + 6 * strike) * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return {
          dx: (-1.8 * wind + 3.2 * strike) * k,
          dy: (-3.2 * wind + 2.4 * strike) * k,
          dAngle: (-48 * wind + 56 * strike) * k,
          dTargetX: (-3.2 * wind + 4.4 * strike) * k,
          dTargetY: (-5.5 * wind + 4.2 * strike) * k,
        };
      }
      if (role === "weapon") {
        return { dx: 0, dy: 0, dAngle: (-40 * wind + 68 * strike) * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "cape") {
        return { dx: (-0.8 * strike) * k, dy: -0.5 * strike * k, dAngle: (-6 * wind + 14 * strike) * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "cast_spell": {
      const hover = -1.6 * k + Math.sin(th) * 0.9 * k;
      const pulse = Math.sin(th * 2);
      if (role === "torso" || role === "root") {
        return { dx: 0, dy: hover, dAngle: -3.5 * k + Math.sin(th) * 2 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "head") {
        return { dx: 0, dy: -0.4 * k, dAngle: -5 * k + pulse * 1.5 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return {
          dx: 1.2 * k,
          dy: -3.2 * k + pulse * 0.6 * k,
          dAngle: -32 * k + pulse * 6 * k,
          dTargetX: 1.6 * k + pulse * 0.7 * k,
          dTargetY: -5.4 * k + pulse * 0.9 * k,
        };
      }
      if (role === "elbowL" || role === "armL" || role === "handL") {
        return {
          dx: -1.0 * k,
          dy: -2.8 * k - pulse * 0.5 * k,
          dAngle: 28 * k - pulse * 5 * k,
          dTargetX: -1.4 * k,
          dTargetY: -4.8 * k,
        };
      }
      if (role === "cape") {
        return { dx: -1.4 * k + pulse * 0.6 * k, dy: -0.6 * k, dAngle: 14 * k + pulse * 6 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "weapon") {
        return { dx: 0, dy: -1.2 * k + pulse * 0.6 * k, dAngle: -16 * k + pulse * 4 * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "hurt": {
      const peak = Math.sin(Math.min(1, u) * Math.PI);
      if (role === "torso" || role === "root") {
        return { dx: -2.2 * peak * k, dy: -0.6 * peak * k, dAngle: -14 * peak * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "head") {
        return { dx: -0.8 * peak * k, dy: -0.5 * peak * k, dAngle: -12 * peak * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return { dx: -1.0 * peak * k, dy: -2.0 * peak * k, dAngle: -24 * peak * k, dTargetX: -2.0 * peak * k, dTargetY: -3.0 * peak * k };
      }
      if (role === "cape") {
        return { dx: -1.8 * peak * k, dy: 0, dAngle: 18 * peak * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "death": {
      const fall = Math.min(1, Math.max(0, (u - 0.12) / 0.88));
      const ease = fall * fall;
      const stagger = u < 0.25 ? Math.sin((u / 0.25) * Math.PI) : 0;
      if (role === "torso" || role === "root") {
        return {
          dx: (-1.4 * stagger - 2.6 * ease) * k,
          dy: (5.8 * ease) * k,
          dAngle: (-12 * stagger - 64 * ease) * k,
          dTargetX: 0,
          dTargetY: 0,
        };
      }
      if (role === "head") {
        return { dx: -0.6 * ease * k, dy: 0.8 * ease * k, dAngle: -18 * ease * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return { dx: -1.2 * ease * k, dy: 2.4 * ease * k, dAngle: -30 * ease * k, dTargetX: -2.5 * ease * k, dTargetY: 4.5 * ease * k };
      }
      if (role === "weapon") {
        return { dx: 0, dy: 2.0 * ease * k, dAngle: 35 * ease * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "walk_4dir": {
      const dir = ctx.direction ?? (spec.facing === "up" ? "up" : spec.facing === "left" ? "left" : spec.facing === "side" ? "right" : "down");
      const s = Math.sin(th);
      const c = Math.cos(th);
      const bounce = -Math.abs(s) * 1.15 * k;
      const isSide = dir === "right" || dir === "left";
      const flip = dir === "left" ? -1 : 1;
      if (role === "torso" || role === "root") {
        return { dx: isSide ? c * 0.35 * flip * k : 0, dy: bounce, dAngle: (isSide ? s * 3.5 * flip : s * 2.0) * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "head") {
        return { dx: 0, dy: bounce * 0.3, dAngle: -s * 2.0 * k, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "legL") {
        return isSide
          ? { dx: -s * 2.2 * flip * k, dy: Math.min(0, -c) * 1.0 * k, dAngle: -s * 14 * flip * k, dTargetX: 0, dTargetY: 0 }
          : { dx: 0, dy: Math.min(0, s) * 1.4 * k, dAngle: 0, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "legR") {
        return isSide
          ? { dx: s * 2.2 * flip * k, dy: Math.min(0, c) * 1.0 * k, dAngle: s * 14 * flip * k, dTargetX: 0, dTargetY: 0 }
          : { dx: 0, dy: Math.min(0, -s) * 1.4 * k, dAngle: 0, dTargetX: 0, dTargetY: 0 };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        return isSide
          ? { dx: -s * 1.2 * flip * k, dy: bounce * 0.4, dAngle: -s * 12 * flip * k, dTargetX: -s * 1.6 * flip * k, dTargetY: -Math.abs(s) * 0.8 * k }
          : { dx: 0, dy: s * 0.9 * k, dAngle: -s * 8 * k, dTargetX: 0, dTargetY: s * 1.2 * k };
      }
      if (role === "elbowL" || role === "armL" || role === "handL") {
        return isSide
          ? { dx: s * 1.2 * flip * k, dy: bounce * 0.4, dAngle: s * 12 * flip * k, dTargetX: s * 1.6 * flip * k, dTargetY: -Math.abs(s) * 0.8 * k }
          : { dx: 0, dy: -s * 0.9 * k, dAngle: s * 8 * k, dTargetX: 0, dTargetY: -s * 1.2 * k };
      }
      if (role === "cape") {
        return { dx: isSide ? -0.9 * flip * k + c * 0.6 * k : s * 0.5 * k, dy: bounce * 0.5, dAngle: s * 5 * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }

    case "attack_4dir": {
      const dir = ctx.direction ?? (spec.facing === "up" ? "up" : spec.facing === "left" ? "left" : spec.facing === "side" ? "right" : "down");
      const flip = dir === "left" ? -1 : 1;
      const isSide = dir === "right" || dir === "left";
      let wind = 0;
      let strike = 0;
      if (u < 0.28) wind = u / 0.28;
      else if (u < 0.65) {
        const p = (u - 0.28) / 0.37;
        wind = 1 - p;
        strike = p;
      } else {
        strike = 1 - ((u - 0.65) / 0.35) * 0.7;
      }
      if (role === "torso" || role === "root") {
        return {
          dx: isSide ? (-1.0 * wind + 1.8 * strike) * flip * k : 0,
          dy: (dir === "up" ? 0.8 * wind - 1.4 * strike : -0.6 * wind + 1.2 * strike) * k,
          dAngle: (isSide ? (-8 * wind + 12 * strike) * flip : 4 * strike) * k,
          dTargetX: 0,
          dTargetY: 0,
        };
      }
      if (role === "elbowR" || role === "armR" || role === "handR") {
        if (isSide) {
          return {
            dx: (-1.4 * wind + 2.8 * strike) * flip * k,
            dy: (-2.6 * wind + 2.0 * strike) * k,
            dAngle: (-42 * wind + 50 * strike) * flip * k,
            dTargetX: (-2.5 * wind + 3.8 * strike) * flip * k,
            dTargetY: (-4.2 * wind + 3.2 * strike) * k,
          };
        }
        const yDir = dir === "up" ? -1 : 1;
        return {
          dx: (-1.0 * wind + 1.4 * strike) * k,
          dy: (-2.0 * wind + 3.2 * strike) * yDir * k,
          dAngle: (-32 * wind + 44 * strike) * yDir * k,
          dTargetX: (-1.2 * wind + 1.8 * strike) * k,
          dTargetY: (-3.0 * wind + 4.4 * strike) * yDir * k,
        };
      }
      if (role === "weapon") {
        return { dx: 0, dy: 0, dAngle: (-36 * wind + 60 * strike) * flip * k, dTargetX: 0, dTargetY: 0 };
      }
      return ZERO_DELTA;
    }
  }
}

/**
 * `motion` フィールド（文字列または `{ preset, intensity?, facing?, phase? }`）を検証・コンパイルする。
 */
export function parseMotionSpec(
  raw: JsonValue,
  path: string,
  error: (code: string, path: string, message: string, hint?: string) => void,
): CompiledMotionSpec | undefined {
  if (typeof raw === "string") {
    if (!isMotionPresetName(raw)) {
      error(
        "E_MOTION",
        path,
        `未知のモーションプリセット "${raw}" です。`,
        `指定可能: ${MOTION_PRESET_NAMES.join(", ")}`,
      );
      return undefined;
    }
    return { preset: raw, intensity: 1, facing: "side", phase: 0 };
  }
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const allowed = new Set(["preset", "intensity", "facing", "phase"]);
    for (const k of Object.keys(raw)) {
      if (!allowed.has(k)) {
        error("E_UNKNOWN_KEY", `${path}.${k}`, `motion に未知のキー "${k}" があります。`, "使えるキー: preset, intensity, facing, phase");
      }
    }
    if (!isMotionPresetName(raw.preset)) {
      error(
        "E_MOTION",
        `${path}.preset`,
        `motion.preset の値 ${JSON.stringify(raw.preset)} は未対応です。`,
        `指定可能: ${MOTION_PRESET_NAMES.join(", ")}`,
      );
      return undefined;
    }
    let intensity = 1;
    if (raw.intensity !== undefined) {
      if (typeof raw.intensity !== "number" || !Number.isFinite(raw.intensity) || raw.intensity < 0 || raw.intensity > 3) {
        error("E_MOTION", `${path}.intensity`, "motion.intensity は 0〜3 の数値で書きます。");
      } else {
        intensity = raw.intensity;
      }
    }
    let facing: MotionFacing = "side";
    if (raw.facing !== undefined) {
      if (!isMotionFacing(raw.facing)) {
        error("E_MOTION", `${path}.facing`, `motion.facing の値 ${JSON.stringify(raw.facing)} は未対応です。`, `指定可能: ${VALID_MOTION_FACINGS.join(", ")}`);
      } else {
        facing = raw.facing;
      }
    }
    let phase = 0;
    if (raw.phase !== undefined) {
      if (typeof raw.phase !== "number" || !Number.isFinite(raw.phase)) {
        error("E_MOTION", `${path}.phase`, "motion.phase は数値（0〜1）で書きます。");
      } else {
        phase = ((raw.phase % 1) + 1) % 1;
      }
    }
    return { preset: raw.preset, intensity, facing, phase };
  }
  error(
    "E_MOTION",
    path,
    '"motion" はプリセット名文字列、または { "preset": "walk_rpg4", "intensity"?: 1, "facing"?: "side" } で書きます。',
    `指定可能: ${MOTION_PRESET_NAMES.join(", ")}`,
  );
  return undefined;
}
