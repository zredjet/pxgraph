// D1: 2〜4 視点の 2D ドット絵から 3D ハルと「2D の嘘（チート残差）」を逆算し、任意角度を穴ゼロで描画するノード。

import { hashInts } from "../../graph/hash";
import { PixelBuffer } from "../../render/buffer";
import { buildProxyAuditData } from "../../render/proxyAudit";
import {
  buildProxyHull,
  renderProxyAngle,
  type CompiledProxyHull,
  type ProxySideFacing,
} from "../../render/proxySolver";
import { defineNode, p } from "../define";

function hashBufferFull(buf: PixelBuffer | undefined): number {
  if (!buf) return 0;
  let h = hashInts(buf.width, buf.height, buf.rgba.length);
  const total = buf.width * buf.height;
  // 全画素 RGBA + 主要メタチャンネルを漏れなくハッシュ（1px 編集や部位変化の見逃しをゼロにする）
  for (let i = 0; i < total; i++) {
    const p4 = i * 4;
    const a = buf.rgba[p4 + 3]!;
    if (a === 0) continue;
    h = hashInts(h, i, (buf.rgba[p4]! << 16) | (buf.rgba[p4 + 1]! << 8) | buf.rgba[p4 + 2]!, a);
    const meta =
      (buf.rampId[i]! << 24) ^
      (buf.heightMap[i]! << 16) ^
      (buf.emissiveMap[i]! << 8) ^
      buf.specularMap[i]!;
    h = hashInts(h, meta, buf.partId ? buf.partId[i]! : 0);
  }
  if (buf.partNames) {
    for (const [id, name] of buf.partNames) {
      h = hashInts(h, id, name.length, name.charCodeAt(0) || 0);
    }
  }
  return h;
}

export default defineNode({
  type: "draw.proxyRig",
  summary:
    "正面 (front)・横 (side)・任意の斜め (q34)／背面 (back) の 2D ドット絵から 3D プロキシハルと『2D の嘘（チート残差）』を逆算構築し、任意の yaw / pitch 角度を逆投影レイマーチで穴ゼロ＆3D 法線付きで描画する。",
  inputs: {
    front: { doc: "正面（yaw=0°）の 2D ドット絵入力ノード。" },
    side: { doc: "横向き（yaw=+90°）の 2D ドット絵入力ノード。" },
    q34: { optional: true, doc: "任意の 3/4 斜め視点（yaw=+45°）。ハル彫刻と 2D チート残差の逆算に使う。" },
    back: { optional: true, doc: "任意の背面（yaw=180°）。背面視の X 反転整合と逆サンプリングに使う。" },
  },
  params: {
    yaw: p.number({
      default: 0,
      min: -360,
      max: 360,
      doc: "水平回転角（度）。0=正面、45=斜め3/4、90=横、180=背面。アニメ式（例: \"t * 360\"）で 360° ターンテーブルを生成できる。",
    }),
    pitch: p.number({
      default: 0,
      min: -35,
      max: 35,
      hardMin: -45,
      hardMax: 45,
      doc: "俯瞰・煽り角（度）。既定 0。",
    }),
    sideFacing: p.enum({
      default: "right",
      options: ["right", "left"] as const,
      doc: "横視点入力 (side) が向いている方向（right=+90°、left=-90°）。",
    }),
    cheatWindow: p.number({
      default: 18,
      min: 0,
      max: 20,
      hardMin: 0,
      hardMax: 20,
      doc: "q34 の 2D チート残差を適用する角度幅（±度、最大 20°）。",
    }),
    cheatStrength: p.number({
      default: 0.85,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "2D チート残差の反映強度（0..1）。",
    }),
    preserveExactViews: p.bool({
      default: true,
      doc: "true で 0° / 45° / 90° / 180° の基準角付近は元の手描き 2D 入力を 1px 完全一致で返す。",
    }),
    outlineSnap: p.bool({
      default: true,
      doc: "true で回転時の 1px 孤立欠けを自動補修して輪郭連続性を保つ。",
    }),
  },
  example: {
    front: "heroFront",
    side: "heroSide",
    q34: "heroQ34",
    yaw: "round(t * 360)",
    pitch: 0,
    preserveExactViews: true,
  },
  execute(ctx) {
    const front = ctx.requireInput("front");
    const side = ctx.requireInput("side");
    const q34 = ctx.input("q34");
    const back = ctx.input("back");
    const sideFacing = ctx.enumVal("sideFacing") as ProxySideFacing;
    const hull = buildProxyHull({ front, side, q34, back, sideFacing });
    const renderOpts = {
      yaw: ctx.number("yaw"),
      pitch: ctx.number("pitch"),
      cheatWindow: ctx.number("cheatWindow"),
      cheatStrength: ctx.number("cheatStrength"),
      preserveExactViews: ctx.bool("preserveExactViews"),
      outlineSnap: ctx.bool("outlineSnap"),
    };
    if (ctx.onAudit) {
      ctx.onAudit("proxy", buildProxyAuditData(ctx.nodeId, hull, renderOpts));
    }
    return renderProxyAngle(hull, renderOpts);
  },
  executeSequence(ctxs) {
    let prevFront: PixelBuffer | undefined;
    let prevSide: PixelBuffer | undefined;
    let prevQ34: PixelBuffer | undefined;
    let prevBack: PixelBuffer | undefined;
    let prevFacing: ProxySideFacing | undefined;
    let cachedSig = -1;
    let cachedHull: CompiledProxyHull | null = null;
    let auditEmitted = false;
    const outFrames: PixelBuffer[] = [];

    for (const ctx of ctxs) {
      const front = ctx.requireInput("front");
      const side = ctx.requireInput("side");
      const q34 = ctx.input("q34");
      const back = ctx.input("back");
      const sideFacing = ctx.enumVal("sideFacing") as ProxySideFacing;
      const sameRefs =
        cachedHull !== null &&
        front === prevFront &&
        side === prevSide &&
        q34 === prevQ34 &&
        back === prevBack &&
        sideFacing === prevFacing;
      if (!sameRefs) {
        const sig = hashInts(
          hashInts(hashBufferFull(front), hashBufferFull(side)),
          hashBufferFull(q34),
          hashBufferFull(back),
          sideFacing === "right" ? 1 : 2,
        );
        if (!cachedHull || sig !== cachedSig) {
          cachedHull = buildProxyHull({ front, side, q34, back, sideFacing });
          cachedSig = sig;
        }
        prevFront = front;
        prevSide = side;
        prevQ34 = q34;
        prevBack = back;
        prevFacing = sideFacing;
      }
      const renderOpts = {
        yaw: ctx.number("yaw"),
        pitch: ctx.number("pitch"),
        cheatWindow: ctx.number("cheatWindow"),
        cheatStrength: ctx.number("cheatStrength"),
        preserveExactViews: ctx.bool("preserveExactViews"),
        outlineSnap: ctx.bool("outlineSnap"),
      };
      if (ctx.onAudit && !auditEmitted) {
        auditEmitted = true;
        ctx.onAudit("proxy", buildProxyAuditData(ctx.nodeId, cachedHull!, renderOpts));
      }
      outFrames.push(renderProxyAngle(cachedHull!, renderOpts));
    }
    return outFrames;
  },
});
