import {
  darkenColor,
  darkenForOutline,
  oklchToRgb,
  rgbToOklch,
  shortestAngleDelta,
} from "../../graph/color";
import { posMod } from "../../graph/hash";
import { SHADE_MATERIALS, SHADE_MATERIAL_TO_ID, type ShadeMaterial } from "../../graph/surface-types";
import { DITHER_MODES, ditherThreshold, type DitherMode } from "../../render/buffer";
import { defineNode, p } from "../define";

export { SHADE_MATERIALS, type ShadeMaterial };

function snapToCandidates(
  tr: number,
  tg: number,
  tb: number,
  candidates: readonly (readonly [number, number, number])[],
): readonly [number, number, number] {
  let bestDist = Infinity;
  let best = candidates[0]!;
  for (const cand of candidates) {
    const dr = cand[0] - tr;
    const dg = cand[1] - tg;
    const db = cand[2] - tb;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

function makeSkinTerminatorRgb(r: number, g: number, b: number): readonly [number, number, number] {
  const [L, C, h] = rgbToOklch(r, g, b);
  const delta = shortestAngleDelta(h, 30);
  const shift = Math.sign(delta) * Math.min(20, Math.abs(delta) * 0.45);
  const nextL = Math.max(0.18, Math.min(0.88, L * 0.94));
  const nextC = Math.min(0.24, Math.max(C * 1.24, C + 0.025));
  return oklchToRgb(nextL, nextC, h + shift);
}

function makeIridescentRgb(r: number, g: number, b: number, band: -1 | 1): readonly [number, number, number] {
  const [L, C, h] = rgbToOklch(r, g, b);
  const hueDelta = band > 0 ? 44 : -44;
  const nextL = Math.max(0.2, Math.min(0.95, L + (band > 0 ? 0.04 : -0.02)));
  const nextC = Math.min(0.26, Math.max(C * 1.18, 0.09));
  return oklchToRgb(nextL, nextC, h + hueDelta);
}

export default defineNode({
  type: "pixel.shade",
  summary:
    "高さプロファイルと統一光源からドット絵の明暗を計算し、各パーツのパレットランプ（ramp）へ割り当てる。1 パス内のランプ別材質マップ（matte/metal/gem/cloth/skin/chrome/velvet/iridescent）・Pixel AO・リムライト・法線連動カラーバウンス・局所点光源・スペキュラに対応し、ramp を持たない明示色画素はそのまま保護する",
  inputs: {
    in: { doc: "陰影を付ける入力画像" },
  },
  params: {
    light: p.vec2({ default: [-1, -1], doc: "光源の向き [lx, ly]。[-1, -1] が左上光源（ドット絵の王道）" }),
    ambient: p.number({
      default: 0.52,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "基本の明るさ（0〜1）。上げると全体的に明るく、下げると影が広くなる",
    }),
    strength: p.number({ default: 1.0, min: 0, max: 3, hardMin: 0, hardMax: 5, doc: "陰影コントラストの強さ" }),
    material: p.enum({
      default: "matte",
      options: SHADE_MATERIALS,
      doc: "既定の材質シェーディング（matte=標準 / metal=金属 / gem=宝石 / cloth=布 / skin=血色SSS肌 / chrome=空・地平・地面の環境反射鋼 / velvet=起毛逆光布 / iridescent=角度色相シフト玉虫色）",
    }),
    materials: p.rampEnumMap({
      options: SHADE_MATERIALS,
      doc: 'ランプ別の材質上書きマップ（例: { "@armor": "chrome", "@cape": "velvet", "@gem": "gem", "@skin": "skin" }）。1 パス内でパーツ間の AO・落ち影を保ったまま部位別に質感シェーディングできる',
    }),
    specular: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 2,
      doc: "追加スペキュラ反射の強さ（0=なし。metal/gem/chrome 以外でも艶を出したいときに指定）",
    }),
    specularPower: p.number({
      default: 8,
      min: 2,
      max: 32,
      hardMin: 1,
      hardMax: 64,
      doc: "スペキュラの鋭さ（値が大きいほどハイライト点が小さくなる）",
    }),
    ao: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "Pixel AO（パーツ接合部・凹みの自動陰影の強さ。0.3〜0.6 で大型キャラや岩・樹木の立体感が締まる）",
    }),
    aoRadius: p.int({
      default: 1,
      min: 1,
      max: 3,
      hardMin: 1,
      hardMax: 4,
      doc: "Pixel AO の探索半径（px）。16〜24px は 1、32〜64px は 2 が目安",
    }),
    rimStrength: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "リムライト（逆光エッジ光）の強さ（0=なし。0.4〜0.8 で暗背景でのシルエットが映える）",
    }),
    rimLight: p.vec2({
      default: [1, 1],
      doc: "リムライトの向き [rx, ry]。既定 [1, 1] は左上主光源の反対側（右下エッジ）を照らす",
    }),
    rimColor: p.color({
      default: "",
      optional: true,
      doc: "リムライトの色（省略時は画素自身のランプ最明段へ寄せるため色数が増えない。冷色/魔法色を入れると強い空気感が出る）",
    }),
    rimSnapToPalette: p.bool({
      default: true,
      doc: "true にすると rimColor 合成後の色を既存パレットまたは rimColor の近い色へスナップし、色数膨張を防ぐ",
    }),
    rimSilhouetteOnly: p.bool({
      default: true,
      doc: "true（既定）にすると外周シルエット端だけにリムライトを適用し、内部パーツ境界の不要な白筋を防ぐ",
    }),
    bounceDir: p.vec2({
      default: [0, 1],
      doc: "法線連動カラーバウンス光（地面反射・横からの環境光等）の向き [bx, by]。既定 [0, 1] は下向き面への地面照り返し",
    }),
    bounceColor: p.color({
      default: "",
      optional: true,
      doc: "法線連動カラーバウンス光の色（空文字なら無効。例: 草原の緑・溶岩の橙・空の青）",
    }),
    bounceStrength: p.number({
      default: 0,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1.5,
      doc: "法線連動カラーバウンスの強さ（0=無効。0.35〜0.75 で正しい向きの面だけに自然な環境照り返しが入る）",
    }),
    pointLight: p.vec2({
      default: [0, 0],
      doc: "法線連動・局所点光源の 2D 座標 [px, py]（松明・魔法コア・発光刃の位置。式やアニメ対応）",
    }),
    pointZ: p.number({
      default: 10,
      min: 2,
      max: 48,
      hardMin: 1,
      hardMax: 128,
      doc: "局所点光源の仮想高さ Z（小さいほど光源を向いた近い面だけが鋭く照らされる）",
    }),
    pointRadius: p.number({
      default: 24,
      min: 4,
      max: 128,
      hardMin: 1,
      hardMax: 256,
      doc: "局所点光源の到達半径（px）",
    }),
    pointColor: p.color({
      default: "",
      optional: true,
      doc: "局所点光源の色（省略時は画素自身のランプ明度を押し上げるため色数が増えない）",
    }),
    pointStrength: p.number({
      default: 0,
      min: 0,
      max: 2,
      hardMin: 0,
      hardMax: 3,
      doc: "法線連動・局所点光源の強さ（0=無効）",
    }),
    snapLightsToPalette: p.bool({
      default: true,
      doc: "true にすると bounceColor / pointColor 合成後の色を既存パレットまたは光源色の近い色へスナップし、色数膨張を防ぐ",
    }),
    dither: p.enum({
      default: "none",
      options: DITHER_MODES,
      doc: "明暗の境界に掛けるディザ（bayer2/bayer4/checker/blueNoise=有機点描/hatch45・hatch135=斜線版画/crosshatch=クロスハッチ/halftone=網点/scanline=横線）",
    }),
    ditherSpread: p.number({
      default: 0.45,
      min: 0,
      max: 1,
      hardMin: 0,
      hardMax: 1,
      doc: "ディザを掛ける境界帯の幅（0〜1）",
    }),
    castShadow: p.bool({ default: true, doc: "true にすると手前・高いパーツから隣り合う低いパーツへ 1px の落ち影を落とす" }),
    ramp: p.ramp({ doc: "省略可。入力画素がランプを持たない場合に代わりに使うフォールバックランプ" }),
    wrap: p.enum({
      default: "auto",
      options: ["auto", "true", "false"],
      doc: "端の高さ参照を折り返すか。auto は canvas.tile に追従する",
    }),
  },
  example: {
    in: "merged",
    light: [-1, -1],
    ambient: 0.52,
    strength: 1.0,
    material: "matte",
    materials: { "@armor": "chrome", "@cape": "velvet", "@gem": "gem" },
    ao: 0.35,
    rimStrength: 0.5,
  },
  execute(ctx) {
    const src = ctx.requireInput("in");
    const w = src.width;
    const h = src.height;
    const out = src.clone();

    const [lxRaw, lyRaw] = ctx.vec2("light");
    const lz = 0.72;
    const lLen = Math.hypot(lxRaw, lyRaw, lz) || 1;
    const lx = lxRaw / lLen;
    const ly = lyRaw / lLen;
    const lzn = lz / lLen;

    // ハーフベクトル H = normalize(L + V), V = (0, 0, 1)
    const hxRaw = lx;
    const hyRaw = ly;
    const hzRaw = lzn + 1;
    const hLen = Math.hypot(hxRaw, hyRaw, hzRaw) || 1;
    const hx = hxRaw / hLen;
    const hy = hyRaw / hLen;
    const hz = hzRaw / hLen;

    const ambient = ctx.number("ambient");
    const strength = ctx.number("strength");
    const defaultMaterial = ctx.enumVal("material") as ShadeMaterial;
    const materialMap = ctx.rampEnumMap("materials");
    const specular = ctx.number("specular");
    const specularPower = ctx.number("specularPower");
    const ao = ctx.number("ao");
    const aoRadius = ctx.int("aoRadius");
    const rimStrength = ctx.number("rimStrength");
    const [rlxRaw, rlyRaw] = ctx.vec2("rimLight");
    const rlLen = Math.hypot(rlxRaw, rlyRaw) || 1;
    const rlx = rlxRaw / rlLen;
    const rly = rlyRaw / rlLen;
    const rimStepX = Math.round(rlx);
    const rimStepY = Math.round(rly);
    const rimColor = ctx.color("rimColor");
    const rimSnap = ctx.bool("rimSnapToPalette");
    const rimSilhouetteOnly = ctx.bool("rimSilhouetteOnly");

    // Phase 17: 法線連動カラーバウンス & 局所点光源
    const [bdxRaw, bdyRaw] = ctx.vec2("bounceDir");
    const bdLen = Math.hypot(bdxRaw, bdyRaw) || 1;
    const bdx = bdxRaw / bdLen;
    const bdy = bdyRaw / bdLen;
    const bounceColor = ctx.color("bounceColor");
    const bounceStrength = ctx.number("bounceStrength");
    const bounceActive = bounceStrength > 0 && bounceColor !== null && bounceColor[3] > 0;

    const [ptX, ptY] = ctx.vec2("pointLight");
    const pointZ = ctx.number("pointZ");
    const pointRadius = Math.max(1, ctx.number("pointRadius"));
    const pointColor = ctx.color("pointColor");
    const pointStrength = ctx.number("pointStrength");
    const pointActive = pointStrength > 0;
    const pointColored = pointActive && pointColor !== null && pointColor[3] > 0;
    const snapLights = ctx.bool("snapLightsToPalette");

    // リムライト用パレットスナップ候補（既存挙動と 0 バイト互換）
    const rimSnapCandidates: Array<readonly [number, number, number]> = [];
    if (rimColor && rimColor[3] > 0 && rimSnap) {
      rimSnapCandidates.push([rimColor[0], rimColor[1], rimColor[2]]);
      for (const c of ctx.palette.colors.values()) {
        if (c[3] > 0) rimSnapCandidates.push([c[0], c[1], c[2]]);
      }
      for (const rm of ctx.palette.ramps.values()) {
        for (const c of rm.colors) {
          if (c[3] > 0) rimSnapCandidates.push([c[0], c[1], c[2]]);
        }
      }
    }

    // バウンス・点光源用パレットスナップ候補
    const lightSnapCandidates: Array<readonly [number, number, number]> = [];
    if (snapLights && (bounceActive || pointColored)) {
      for (const c of ctx.palette.colors.values()) {
        if (c[3] > 0) lightSnapCandidates.push([c[0], c[1], c[2]]);
      }
      for (const rm of ctx.palette.ramps.values()) {
        for (const c of rm.colors) {
          if (c[3] > 0) lightSnapCandidates.push([c[0], c[1], c[2]]);
        }
      }
      if (bounceActive && bounceColor) {
        lightSnapCandidates.push([bounceColor[0], bounceColor[1], bounceColor[2]]);
        const dimB = darkenColor(bounceColor, 0.35);
        lightSnapCandidates.push([dimB[0], dimB[1], dimB[2]]);
      }
      if (pointColored && pointColor) {
        lightSnapCandidates.push([pointColor[0], pointColor[1], pointColor[2]]);
        const dimP = darkenColor(pointColor, 0.35);
        lightSnapCandidates.push([dimP[0], dimP[1], dimP[2]]);
      }
    }

    // skin SSS ターミネータ色キャッシュ（ランプあたり最大 1 色で色数膨張を防止）
    const skinSssCache = new Map<number, readonly [number, number, number]>();
    // iridescent 角度バンド色キャッシュ
    const iridCache = new Map<number, readonly [number, number, number]>();

    const dither = ctx.enumVal("dither") as DitherMode;
    const ditherSpread = ctx.number("ditherSpread");
    const castShadow = ctx.bool("castShadow");
    const fallbackRamp = ctx.ramp("ramp");
    const wrapMode = ctx.enumVal("wrap");
    const wrap = wrapMode === "auto" ? ctx.canvas.tile : wrapMode === "true";

    const cellSize = src.cellSize > 0 ? src.cellSize : 0;
    const normOv = src.normalOverride;

    const sampleHeight = (x: number, y: number, cx0: number, cy0: number, cx1: number, cy1: number): number => {
      let sx = x;
      let sy = y;
      if (cellSize > 0) {
        sx = Math.max(cx0, Math.min(cx1, sx));
        sy = Math.max(cy0, Math.min(cy1, sy));
      } else if (wrap) {
        sx = posMod(x, w);
        sy = posMod(y, h);
      } else if (x < 0 || x >= w || y < 0 || y >= h) {
        return 0;
      }
      const idx = sy * w + sx;
      if (src.rgba[idx * 4 + 3]! === 0) return 0;
      return src.heightMap[idx]!;
    };

    const sampleLayer = (
      x: number,
      y: number,
      cx0: number,
      cy0: number,
      cx1: number,
      cy1: number,
    ): { alpha: number; height: number; layer: number } => {
      let sx = x;
      let sy = y;
      if (cellSize > 0) {
        sx = Math.max(cx0, Math.min(cx1, sx));
        sy = Math.max(cy0, Math.min(cy1, sy));
      } else if (wrap) {
        sx = posMod(x, w);
        sy = posMod(y, h);
      } else if (x < 0 || x >= w || y < 0 || y >= h) {
        return { alpha: 0, height: 0, layer: 0 };
      }
      const idx = sy * w + sx;
      return { alpha: src.rgba[idx * 4 + 3]!, height: src.heightMap[idx]!, layer: src.layerId[idx]! };
    };

    const lightStepX = Math.sign(lxRaw);
    const lightStepY = Math.sign(lyRaw);
    const slopeScale = 52;

    for (let y = 0; y < h; y++) {
      const cy0 = cellSize > 0 ? Math.floor(y / cellSize) * cellSize : 0;
      const cy1 = cellSize > 0 ? Math.min(h - 1, cy0 + cellSize - 1) : h - 1;
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p4 = idx * 4;
        const a = src.rgba[p4 + 3]!;
        if (a === 0) continue;

        const rId = src.rampId[idx]!;
        const ramp = rId > 0 ? ctx.palette.rampsById[rId] : fallbackRamp.ramp;
        if (!ramp || ramp.colors.length === 0) continue;

        const cx0 = cellSize > 0 ? Math.floor(x / cellSize) * cellSize : 0;
        const cx1 = cellSize > 0 ? Math.min(w - 1, cx0 + cellSize - 1) : w - 1;

        const hC = src.heightMap[idx]!;
        let nx: number;
        let ny: number;
        let nz: number;
        if (normOv && normOv[p4 + 3]! > 0) {
          // draw.voxel / draw.sdf 等が供給した厳密 3D 法線を優先使用
          const onx = (normOv[p4]! / 255) * 2 - 1;
          const ony = (normOv[p4 + 1]! / 255) * 2 - 1;
          const onz = (normOv[p4 + 2]! / 255) * 2 - 1;
          const olen = Math.hypot(onx, ony, onz) || 1;
          nx = onx / olen;
          ny = ony / olen;
          nz = onz / olen;
        } else {
          const hL = sampleHeight(x - 1, y, cx0, cy0, cx1, cy1);
          const hR = sampleHeight(x + 1, y, cx0, cy0, cx1, cy1);
          const hT = sampleHeight(x, y - 1, cx0, cy0, cx1, cy1);
          const hB = sampleHeight(x, y + 1, cx0, cy0, cx1, cy1);

          // 勾配から法線ベクトルを算出（左が高いと法線は右を向く）
          const gx = (hR - hL) * 0.5;
          const gy = (hB - hT) * 0.5;
          const nxRaw = -gx / slopeScale;
          const nyRaw = -gy / slopeScale;
          const nzRaw = 1.0;
          const nLen = Math.hypot(nxRaw, nyRaw, nzRaw) || 1;
          nx = nxRaw / nLen;
          ny = nyRaw / nLen;
          nz = nzRaw / nLen;
        }

        // パーツ（ランプ）別の材質決定
        const material: ShadeMaterial =
          ((rId > 0 ? materialMap.get(rId) : undefined) as ShadeMaterial | undefined) ?? defaultMaterial;

        // 法線・光源の内積
        const ndotl = nx * lx + ny * ly + nz * lzn;
        // 基準高による微調整（高い石・パーツが僅かに明るく読める）
        const elev = (hC / 255 - 0.58) * 0.28;
        const curLayer = src.layerId[idx]!;

        // 落ち影（光源側に別レイヤーかつ高い画素があれば影を落とす）
        let shadow = 0;
        if (castShadow && (lightStepX !== 0 || lightStepY !== 0)) {
          const up = sampleLayer(x + lightStepX, y + lightStepY, cx0, cy0, cx1, cy1);
          if (up.alpha > 0 && up.layer !== curLayer && up.layer > curLayer && up.height >= hC - 16) {
            shadow = 0.26;
          }
        }

        // Pixel AO（凹み・パーツ接合部の自動陰影）
        let aoDark = 0;
        if (ao > 0) {
          let occ = 0;
          let weightSum = 0;
          for (let oy = -aoRadius; oy <= aoRadius; oy++) {
            for (let ox = -aoRadius; ox <= aoRadius; ox++) {
              if (ox === 0 && oy === 0) continue;
              const dist = Math.hypot(ox, oy);
              if (dist > aoRadius + 0.45) continue;
              const invD = 1 / dist;
              weightSum += invD;
              const nb = sampleLayer(x + ox, y + oy, cx0, cy0, cx1, cy1);
              if (nb.alpha === 0) continue;
              const dh = nb.height - hC;
              if (dh > 8) {
                occ += invD * Math.min(1, (dh - 4) / 64);
              } else if (nb.layer > curLayer && nb.height >= hC - 20) {
                occ += invD * 0.72;
              }
            }
          }
          if (weightSum > 0) {
            aoDark = ao * Math.min(1, (occ / weightSum) * 2.4) * 0.46;
          }
        }

        // 材質別ベースライティング
        let lit: number;
        const ndoth = Math.max(0, nx * hx + ny * hy + nz * hz);
        if (material === "matte") {
          lit = ambient + (ndotl - lzn) * 0.92 * strength + elev - shadow - aoDark;
        } else if (material === "metal") {
          const specBand = Math.pow(ndoth, Math.max(2, specularPower));
          const skyBounce = Math.max(0, -(nx * lx + ny * ly)) * 0.16;
          lit = ambient - 0.04 + (ndotl - lzn) * 1.15 * strength + specBand * 0.56 + skyBounce + elev - shadow - aoDark;
        } else if (material === "gem") {
          const glint = Math.pow(ndoth, Math.max(4, specularPower * 1.35)) * 0.68;
          const caustic = Math.pow(Math.max(0, -(nx * lx + ny * ly)), 1.8) * 0.42;
          lit = ambient - 0.08 + (ndotl - lzn) * 0.85 * strength + glint + caustic + elev * 0.8 - shadow - aoDark;
        } else if (material === "cloth") {
          // cloth: 柔らかいラップ拡散
          const wrapL = (ndotl + 0.32) / 1.32;
          const wrapBase = (lzn + 0.32) / 1.32;
          lit = ambient + (wrapL - wrapBase) * 0.78 * strength + elev * 0.75 - shadow * 0.8 - aoDark;
        } else if (material === "skin") {
          // skin: 柔らかいラップ拡散＋ターミネータ帯 SSS 持ち上げ＋ほのかな皮脂艶
          const wrapL = (ndotl + 0.38) / 1.38;
          const wrapBase = (lzn + 0.38) / 1.38;
          const softSpec = Math.pow(ndoth, Math.max(4, specularPower * 1.3)) * 0.16;
          lit = ambient + 0.02 + (wrapL - wrapBase) * 0.82 * strength + softSpec + elev * 0.65 - shadow * 0.72 - aoDark * 0.85;
        } else if (material === "chrome") {
          // chrome: 空の明帯＋鋭い地平暗帯＋地面照り返しの 2 段環境反射＋鏡面スペキュラ
          const refY = 2 * nz * ny;
          const skyBand = refY < -0.14 ? Math.min(1, (-refY - 0.14) / 0.45) * 0.42 : 0;
          const zenithGlint = refY < -0.46 ? 0.2 : 0;
          const horizonPinch = Math.exp(-Math.pow((refY - 0.08) * 5.2, 2)) * 0.42;
          const groundBand = refY > 0.24 ? Math.min(1, (refY - 0.24) / 0.42) * 0.32 : 0;
          const specSharp = Math.pow(ndoth, Math.max(4, specularPower * 1.15)) * 0.58;
          lit =
            ambient -
            0.06 +
            (ndotl - lzn) * 0.92 * strength +
            skyBand +
            zenithGlint -
            horizonPinch +
            groundBand +
            specSharp +
            elev * 0.6 -
            shadow -
            aoDark;
        } else if (material === "velvet") {
          // velvet: 深い芯影＋視線斜め（外周・ひだ稜線）で起毛が柔らかく立ち上がるフレネル反射
          const wrapL = (ndotl + 0.22) / 1.22;
          const wrapBase = (lzn + 0.22) / 1.22;
          const fresnel = Math.pow(Math.max(0, 1 - nz), 1.65) * 0.62;
          lit = ambient - 0.1 + (wrapL - wrapBase) * 0.68 * strength + fresnel + elev * 0.55 - shadow * 0.85 - aoDark;
        } else {
          // iridescent: 玉虫色・魔法甲殻（鋭い光沢＋後段の角度離散色相シフト）
          const glint = Math.pow(ndoth, Math.max(3, specularPower)) * 0.54;
          lit = ambient - 0.02 + (ndotl - lzn) * 0.96 * strength + glint + elev * 0.85 - shadow - aoDark;
        }

        if (specular > 0) {
          lit += Math.pow(ndoth, specularPower) * specular * 0.62;
        }

        // 法線連動・局所点光源（明度ブースト＋後段カラー照り返し）
        let pointWeight = 0;
        if (pointActive) {
          const pdx = ptX - x;
          const pdy = ptY - y;
          const dist2D = Math.hypot(pdx, pdy);
          if (dist2D < pointRadius) {
            const dist3D = Math.hypot(pdx, pdy, pointZ) || 1;
            const pDot = Math.max(0, (nx * pdx + ny * pdy + nz * pointZ) / dist3D);
            const atten = Math.pow(1 - dist2D / pointRadius, 1.3);
            pointWeight = pDot * atten * pointStrength;
            lit += pointWeight * 0.48;
          }
        }

        // リムライト判定（逆光エッジ）
        let isRim = false;
        if (rimStrength > 0) {
          const rimDot = nx * rlx + ny * rly;
          if (rimDot > -0.15) {
            const nbMain = sampleLayer(x + rimStepX, y + rimStepY, cx0, cy0, cx1, cy1);
            const nbX = rimStepX !== 0 ? sampleLayer(x + rimStepX, y, cx0, cy0, cx1, cy1) : nbMain;
            const nbY = rimStepY !== 0 ? sampleLayer(x, y + rimStepY, cx0, cy0, cx1, cy1) : nbMain;
            const touchesRimEdge = (nb: { alpha: number; height: number; layer: number }) =>
              nb.alpha === 0 || (!rimSilhouetteOnly && nb.layer < curLayer && nb.height < hC - 32);
            if (touchesRimEdge(nbMain) || touchesRimEdge(nbX) || touchesRimEdge(nbY)) {
              isRim = true;
              if (!rimColor) {
                lit = Math.max(lit, Math.min(1, 0.52 + rimStrength * 0.48));
              }
            }
          }
        }

        if (dither !== "none" && ramp.colors.length > 1) {
          lit += (ditherThreshold(dither, x, y) * ditherSpread) / (ramp.colors.length - 1);
        }
        lit = Math.max(0, Math.min(1, lit));

        const ci = Math.min(ramp.colors.length - 1, Math.max(0, Math.round(lit * (ramp.colors.length - 1))));
        const col = ramp.colors[ci]!;
        let rOut = col[0];
        let gOut = col[1];
        let bOut = col[2];
        let offRampRecolored = false;

        // skin ターミネータ帯の温かみ SSS シフト（1 ランプにつき 1 色の規律ある暖中間色）
        if (
          material === "skin" &&
          ramp.colors.length >= 3 &&
          ci > 0 &&
          ci < ramp.colors.length - 1 &&
          ndotl > 0.22 &&
          ndotl < 0.62 &&
          lit < 0.56
        ) {
          let sssCol = skinSssCache.get(ramp.id);
          if (!sssCol) {
            const ref = ramp.colors[1]!;
            sssCol = makeSkinTerminatorRgb(ref[0], ref[1], ref[2]);
            skinSssCache.set(ramp.id, sssCol);
          }
          rOut = sssCol[0];
          gOut = sssCol[1];
          bOut = sssCol[2];
          offRampRecolored = true;
        } else if (material === "iridescent" && ci > 0) {
          // 角度離散バンドによる玉虫色シフト（最暗影 ci=0 は安定させ、中明〜明部の傾斜面を ±44° シフト）
          const iridPhase = nx * 0.72 - ny * 0.48 + (1 - nz) * 0.52;
          const iridBand: -1 | 0 | 1 = iridPhase > 0.34 ? 1 : iridPhase < -0.26 ? -1 : 0;
          if (iridBand !== 0) {
            const cacheKey = (ramp.id << 8) | (ci << 2) | (iridBand > 0 ? 1 : 2);
            let iridCol = iridCache.get(cacheKey);
            if (!iridCol) {
              iridCol = makeIridescentRgb(rOut, gOut, bOut, iridBand);
              iridCache.set(cacheKey, iridCol);
            }
            rOut = iridCol[0];
            gOut = iridCol[1];
            bOut = iridCol[2];
            offRampRecolored = true;
          }
        }

        // 法線連動カラーバウンス光（向きの合う面だけへ照り返しを合成）
        if (bounceActive && bounceColor) {
          const bDot = nx * bdx + ny * bdy + nz * 0.12;
          if (bDot > 0.08) {
            const blend = Math.min(0.85, bDot * bounceStrength * 0.72);
            const tr = Math.round(rOut * (1 - blend) + bounceColor[0] * blend);
            const tg = Math.round(gOut * (1 - blend) + bounceColor[1] * blend);
            const tb = Math.round(bOut * (1 - blend) + bounceColor[2] * blend);
            if (snapLights && lightSnapCandidates.length > 0) {
              const best = snapToCandidates(tr, tg, tb, lightSnapCandidates);
              rOut = best[0];
              gOut = best[1];
              bOut = best[2];
            } else {
              rOut = tr;
              gOut = tg;
              bOut = tb;
            }
          }
        }

        // 法線連動・局所点光源のカラー照り返し
        if (pointColored && pointColor && pointWeight > 0.1) {
          const blend = Math.min(0.85, pointWeight * 0.65);
          const tr = Math.round(rOut * (1 - blend) + pointColor[0] * blend);
          const tg = Math.round(gOut * (1 - blend) + pointColor[1] * blend);
          const tb = Math.round(bOut * (1 - blend) + pointColor[2] * blend);
          if (snapLights && lightSnapCandidates.length > 0) {
            const best = snapToCandidates(tr, tg, tb, lightSnapCandidates);
            rOut = best[0];
            gOut = best[1];
            bOut = best[2];
          } else {
            rOut = tr;
            gOut = tg;
            bOut = tb;
          }
        }

        if (isRim && rimColor && rimColor[3] > 0) {
          const blend = Math.min(1, rimStrength * 0.85);
          const tr = Math.round(rOut * (1 - blend) + rimColor[0] * blend);
          const tg = Math.round(gOut * (1 - blend) + rimColor[1] * blend);
          const tb = Math.round(bOut * (1 - blend) + rimColor[2] * blend);
          if (rimSnap && rimSnapCandidates.length > 0) {
            const best = snapToCandidates(tr, tg, tb, rimSnapCandidates);
            rOut = best[0];
            gOut = best[1];
            bOut = best[2];
          } else {
            rOut = tr;
            gOut = tg;
            bOut = tb;
          }
        }

        out.rgba[p4] = rOut;
        out.rgba[p4 + 1] = gOut;
        out.rgba[p4 + 2] = bOut;
        out.rgba[p4 + 3] = a === 255 ? col[3] : a;
        // 元のランプ ID は保持（後段の pixel.outline selective / pixel.weather で参照できるようにする）
        out.rampId[idx] = ramp.id;
        if (ctx.recordSurface) {
          out.ensureSurfaceChannels();
          out.materialId![idx] = SHADE_MATERIAL_TO_ID[material];
          const recolored = offRampRecolored || rOut !== col[0] || gOut !== col[1] || bOut !== col[2];
          out.rampStep![idx] = recolored ? 0 : Math.min(65535, ci + 1);
        }
        // Phase 9/17 HD-2D スペキュラマップ自動出力（RGBA には一切影響しない）
        const matBase =
          material === "chrome"
            ? 235
            : material === "gem" || material === "iridescent"
              ? 220
              : material === "metal"
                ? 185
                : material === "skin"
                  ? 62
                  : material === "velvet"
                    ? 26
                    : material === "cloth"
                      ? 24
                      : 42;
        const specBoost = Math.round(
          Math.pow(ndoth, Math.max(2, specularPower)) *
            (material === "gem" || material === "metal" || material === "chrome" || material === "iridescent"
              ? 65
              : 50 * specular) +
            pointWeight * 36,
        );
        const specVal = Math.max(out.specularMap[idx]!, Math.min(255, matBase + specBoost));
        out.specularMap[idx] = specVal;
      }
    }
    return out;
  },
});

export { darkenForOutline };
