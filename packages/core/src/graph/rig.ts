// Phase 9: rig v2 決定的マルチフレームソルバ（回転継承・2 ボーン解析 IK・ループ対応バネ遅延追従）。
// すべての計算は純粋 TS で完全決定的。Phase 6 のオフセットのみのリグとは 0 バイト互換を維持する。

import { evalMotionBoneDelta, evalMotionVars } from "./motions";
import type {
  CompiledCanvas,
  CompiledMotionSpec,
  CompiledPalette,
  CompiledRigBone,
  CompiledVarDef,
  Direction4,
  EvalContext,
  Rgba,
  Vec2,
} from "./types";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface SolvedBonePose {
  x: number;
  y: number;
  angle: number;
  upperAngle?: number;
}

function frameTimeLocal(frame: number, frames: number, loop: boolean): number {
  if (frames <= 1) return 0;
  return loop ? frame / frames : frame / (frames - 1);
}

/**
 * グラフ全フレームの EvalContext を構築し、vars → rig v2（親→子トポロジカル順、
 * 回転継承・2ボーン IK・ループウォームアップ付きバネ遅延）を完全決定的に解決する。
 */
export function buildAllFrameContexts(
  canvas: CompiledCanvas,
  paramMap: ReadonlyMap<string, number | boolean | Vec2 | Rgba>,
  palette: CompiledPalette,
  vars: ReadonlyMap<string, CompiledVarDef>,
  varOrder: readonly string[],
  rig: ReadonlyMap<string, CompiledRigBone>,
  rigOrder: readonly string[],
  motion?: CompiledMotionSpec,
  direction?: Direction4,
): EvalContext[] {
  const frameCount = Math.max(1, canvas.frames);
  const ctxs: EvalContext[] = [];

  // 1. まずモーション組み込み変数（$motion_*）とユーザー定義 vars を全フレーム評価（rig_* はあとで注入する）
  for (let f = 0; f < frameCount; f++) {
    const varValues = new Map<string, number>();
    const ctx: EvalContext = {
      t: frameTimeLocal(f, frameCount, canvas.loop),
      frame: f,
      frames: canvas.frames,
      w: canvas.width,
      h: canvas.height,
      ...(direction ? { direction } : {}),
      params: paramMap,
      vars: varValues,
      palette,
    };
    if (motion) {
      const mVars = evalMotionVars(motion, ctx);
      for (const [mk, mv] of Object.entries(mVars)) {
        varValues.set(mk, mv);
      }
    } else if (vars.has("motion_phase")) {
      varValues.set("motion_phase", ctx.t);
      varValues.set("motion_bob", 0);
      varValues.set("motion_stride", 0);
      varValues.set("motion_swing", 0);
      varValues.set("motion_cast", 0);
    }
    for (const name of varOrder) {
      if (name.startsWith("rig_") || name.startsWith("motion_")) continue;
      const def = vars.get(name);
      if (def) varValues.set(name, def.eval(ctx));
    }
    ctxs.push(ctx);
  }

  if (rigOrder.length === 0) return ctxs;

  // 2. ボーンを親→子トポロジカル順に全フレーム解決
  const solvedByBone = new Map<string, SolvedBonePose[]>();

  for (const bName of rigOrder) {
    const bone = rig.get(bName);
    if (!bone) continue;
    const parentPoses = bone.parent ? solvedByBone.get(bone.parent) : undefined;

    const rawPoses: SolvedBonePose[] = [];
    for (let f = 0; f < frameCount; f++) {
      const ctx = ctxs[f]!;
      const pPose = parentPoses?.[f] ?? { x: 0, y: 0, angle: 0 };
      const mDelta = motion ? evalMotionBoneDelta(motion, bName, ctx) : undefined;
      const [baseLx, baseLy] = bone.offset(ctx);
      const lx = baseLx + (mDelta ? mDelta.dx : 0);
      const ly = baseLy + (mDelta ? mDelta.dy : 0);
      const localAngle = bone.angle(ctx) + (mDelta ? mDelta.dAngle : 0);

      if (bone.ik) {
        // 2 ボーン解析 IK（余弦定理）
        // 始点 ox, oy = 親ボーン位置（＋ローカルオフセット）
        const ox = pPose.x + baseLx;
        const oy = pPose.y + baseLy;
        const [baseGx, baseGy] = bone.ik.target(ctx);
        const gx = baseGx + (mDelta ? mDelta.dTargetX : 0);
        const gy = baseGy + (mDelta ? mDelta.dTargetY : 0);
        const len1 = Math.max(0.5, bone.ik.len1(ctx));
        const len2 = Math.max(0.5, bone.ik.len2(ctx));
        const bend = bone.ik.bend(ctx) >= 0 ? 1 : -1;

        const dx = gx - ox;
        const dy = gy - oy;
        const rawD = Math.hypot(dx, dy);
        const minD = Math.abs(len1 - len2) + 0.001;
        const maxD = len1 + len2 - 0.001;
        const d = Math.max(minD, Math.min(maxD, rawD));
        const baseA = Math.atan2(dy, dx);
        const cosA = Math.max(-1, Math.min(1, (len1 * len1 + d * d - len2 * len2) / (2 * len1 * d)));
        const a1 = baseA + bend * Math.acos(cosA);

        const ex = ox + Math.cos(a1) * len1;
        const ey = oy + Math.sin(a1) * len1;
        const a2 = Math.atan2(gy - ey, gx - ex);

        rawPoses.push({
          x: ex,
          y: ey,
          angle: a2 * RAD2DEG + localAngle,
          upperAngle: a1 * RAD2DEG,
        });
      } else {
        // FK（親の回転角でローカルオフセットを回転継承）
        let wx: number;
        let wy: number;
        if (Math.abs(pPose.angle) < 1e-6) {
          wx = pPose.x + lx;
          wy = pPose.y + ly;
        } else {
          const rad = pPose.angle * DEG2RAD;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          wx = pPose.x + lx * c - ly * s;
          wy = pPose.y + lx * s + ly * c;
        }
        rawPoses.push({
          x: wx,
          y: wy,
          angle: pPose.angle + localAngle,
        });
      }
    }

    // 3. 任意の決定的バネ遅延追従（ループアニメは 2 周期ウォームアップで継ぎ目ゼロ）
    let finalPoses: SolvedBonePose[] = rawPoses;
    if (bone.spring && frameCount > 1) {
      const k = Math.max(0.05, Math.min(0.95, bone.spring.stiffness));
      const d = Math.max(0.05, Math.min(0.95, bone.spring.damping));

      let sx = rawPoses[0]!.x;
      let sy = rawPoses[0]!.y;
      let sa = rawPoses[0]!.angle;
      let vx = 0;
      let vy = 0;
      let va = 0;

      const step = (target: SolvedBonePose) => {
        vx = (vx + (target.x - sx) * k) * (1 - d);
        vy = (vy + (target.y - sy) * k) * (1 - d);
        va = (va + (target.angle - sa) * k) * (1 - d);
        sx += vx;
        sy += vy;
        sa += va;
      };

      if (canvas.loop) {
        const warmup = frameCount * 2;
        for (let i = 0; i < warmup; i++) {
          step(rawPoses[i % frameCount]!);
        }
      }

      finalPoses = [];
      for (let f = 0; f < frameCount; f++) {
        if (canvas.loop || f > 0) {
          step(rawPoses[f]!);
        }
        finalPoses.push({
          x: sx,
          y: sy,
          angle: sa,
          ...(rawPoses[f]!.upperAngle !== undefined ? { upperAngle: rawPoses[f]!.upperAngle } : {}),
        });
      }
    }

    solvedByBone.set(bName, finalPoses);

    // 4. 各フレームの EvalContext.vars へ $rig_<bone>_x / _y / _angle（IK 時は _upper_angle も）を注入
    for (let f = 0; f < frameCount; f++) {
      const p = finalPoses[f]!;
      const vm = ctxs[f]!.vars as Map<string, number>;
      vm.set(`rig_${bName}_x`, p.x);
      vm.set(`rig_${bName}_y`, p.y);
      vm.set(`rig_${bName}_angle`, p.angle);
      if (p.upperAngle !== undefined) {
        vm.set(`rig_${bName}_upper_angle`, p.upperAngle);
      }
    }
  }

  return ctxs;
}
