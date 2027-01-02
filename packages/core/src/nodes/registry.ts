// 全ノードの登録表（設計の柱 4: ノード定義は 1 か所）。

import compositeLayers from "./composite/layers";
import type { NodeDef, ParamDef } from "./define";
import drawArc from "./draw/arc";
import drawArch from "./draw/arch";
import drawBezier from "./draw/bezier";
import drawCapsule from "./draw/capsule";
import drawCloud from "./draw/cloud";
import drawCrystal from "./draw/crystal";
import drawCursor from "./draw/cursor";
import drawDialogue from "./draw/dialogue";
import drawDrape from "./draw/drape";
import drawEllipse from "./draw/ellipse";
import drawEye from "./draw/eye";
import drawFloodFill from "./draw/floodFill";
import drawFlora from "./draw/flora";
import drawGradient from "./draw/gradient";
import drawGrid from "./draw/grid";
import drawHair from "./draw/hair";
import drawIconFrame from "./draw/iconFrame";
import drawIsoBox from "./draw/isoBox";
import drawLine from "./draw/line";
import drawMetaball from "./draw/metaball";
import drawMountain from "./draw/mountain";
import drawNineSlice from "./draw/nineSlice";
import drawPath from "./draw/path";
import drawPolygon from "./draw/polygon";
import drawProgressBar from "./draw/progressBar";
import drawProxyRig from "./draw/proxyRig";
import drawRect from "./draw/rect";
import drawRibbon from "./draw/ribbon";
import drawRock from "./draw/rock";
import drawRoof from "./draw/roof";
import drawSdf from "./draw/sdf";
import drawSky from "./draw/sky";
import drawText from "./draw/text";
import drawTree from "./draw/tree";
import drawVine from "./draw/vine";
import drawVoxel from "./draw/voxel";
import drawWater from "./draw/water";
import drawWing from "./draw/wing";
import imageLoad from "./image/load";
import outputGif from "./output/gif";
import outputSequence from "./output/sequence";
import outputSheet from "./output/sheet";
import patternAutotile from "./pattern/autotile";
import patternBrick from "./pattern/brick";
import patternChecker from "./pattern/checker";
import patternFoliage from "./pattern/foliage";
import patternIsoTile from "./pattern/isoTile";
import patternNoise from "./pattern/noise";
import patternOrnament from "./pattern/ornament";
import patternStone from "./pattern/stone";
import patternWeave from "./pattern/weave";
import patternWood from "./pattern/wood";
import pixelAa from "./pixel/aa";
import pixelAutoNormal from "./pixel/autoNormal";
import pixelBloom from "./pixel/bloom";
import pixelCastShadow from "./pixel/castShadow";
import pixelCaustics from "./pixel/caustics";
import pixelChromatic from "./pixel/chromatic";
import pixelCleanup from "./pixel/cleanup";
import pixelClusterShade from "./pixel/clusterShade";
import pixelCrease from "./pixel/crease";
import pixelDither from "./pixel/dither";
import pixelDropShadow from "./pixel/dropShadow";
import pixelGlow from "./pixel/glow";
import pixelGrade from "./pixel/grade";
import pixelInline from "./pixel/inline";
import pixelLook from "./pixel/look";
import pixelOutline from "./pixel/outline";
import pixelPaletteSwap from "./pixel/paletteSwap";
import pixelPatch from "./pixel/patch";
import pixelReflect from "./pixel/reflect";
import pixelResolve from "./pixel/resolve";
import pixelRimlight from "./pixel/rimlight";
import pixelShade from "./pixel/shade";
import pixelStack from "./pixel/stack";
import pixelStylize from "./pixel/stylize";
import pixelWeather from "./pixel/weather";
import vfxAfterimage from "./vfx/afterimage";
import vfxAura from "./vfx/aura";
import vfxBeam from "./vfx/beam";
import vfxCloth from "./vfx/cloth";
import vfxDissolve from "./vfx/dissolve";
import vfxExplosion from "./vfx/explosion";
import vfxFlame from "./vfx/flame";
import vfxFractureEngrave from "./vfx/fractureEngrave";
import vfxGodray from "./vfx/godray";
import vfxImpact from "./vfx/impact";
import vfxLightning from "./vfx/lightning";
import vfxLiquid from "./vfx/liquid";
import vfxParticles from "./vfx/particles";
import vfxRipple from "./vfx/ripple";
import vfxRune from "./vfx/rune";
import vfxSlash from "./vfx/slash";
import vfxSmear from "./vfx/smear";
import vfxSmoke from "./vfx/smoke";
import vfxTrail from "./vfx/trail";
import vfxWaterfall from "./vfx/waterfall";
import vfxWeather from "./vfx/weather";
import xformDeform from "./xform/deform";
import xformDisplace from "./xform/displace";
import xformMirror from "./xform/mirror";
import xformRotsprite from "./xform/rotsprite";
import xformShear from "./xform/shear";
import xformSquash from "./xform/squash";
import xformSubpixel from "./xform/subpixel";
import xformSway from "./xform/sway";
import xformTile from "./xform/tile";
import xformTransform from "./xform/transform";
import xformWave from "./xform/wave";

export const ALL_NODES: readonly NodeDef[] = [
  drawRect,
  drawEllipse,
  drawLine,
  drawPolygon,
  drawBezier,
  drawCapsule,
  drawPath,
  drawMetaball,
  drawSdf,
  drawArc,
  drawGradient,
  drawTree,
  drawCloud,
  drawMountain,
  drawVine,
  drawDrape,
  drawArch,
  drawWater,
  drawEye,
  drawHair,
  drawWing,
  drawSky,
  drawRock,
  drawFlora,
  drawIsoBox,
  drawText,
  drawDialogue,
  drawRibbon,
  drawCrystal,
  drawRoof,
  drawGrid,
  drawFloodFill,
  drawNineSlice,
  drawProgressBar,
  drawIconFrame,
  drawCursor,
  drawVoxel,
  drawProxyRig,
  patternNoise,
  patternBrick,
  patternStone,
  patternWeave,
  patternChecker,
  patternWood,
  patternFoliage,
  patternOrnament,
  patternAutotile,
  patternIsoTile,
  imageLoad,
  xformTransform,
  xformMirror,
  xformRotsprite,
  xformShear,
  xformDeform,
  xformDisplace,
  xformSquash,
  xformTile,
  xformWave,
  xformSway,
  xformSubpixel,
  pixelShade,
  pixelClusterShade,
  pixelStylize,
  pixelWeather,
  pixelGlow,
  pixelBloom,
  pixelRimlight,
  pixelReflect,
  pixelCaustics,
  pixelOutline,
  pixelCrease,
  pixelInline,
  pixelDither,
  pixelAa,
  pixelCleanup,
  pixelDropShadow,
  pixelCastShadow,
  pixelPaletteSwap,
  pixelLook,
  pixelGrade,
  pixelChromatic,
  pixelAutoNormal,
  pixelPatch,
  pixelStack,
  pixelResolve,
  vfxSmear,
  vfxAfterimage,
  vfxFlame,
  vfxParticles,
  vfxWaterfall,
  vfxLightning,
  vfxSmoke,
  vfxRipple,
  vfxGodray,
  vfxCloth,
  vfxLiquid,
  vfxDissolve,
  vfxSlash,
  vfxImpact,
  vfxWeather,
  vfxRune,
  vfxBeam,
  vfxAura,
  vfxExplosion,
  vfxTrail,
  vfxFractureEngrave,
  compositeLayers,
  outputSheet,
  outputGif,
  outputSequence,
];

export const NODE_MAP: ReadonlyMap<string, NodeDef> = new Map(ALL_NODES.map((n) => [n.type, n]));

export function getNodeDef(type: string): NodeDef | undefined {
  return NODE_MAP.get(type);
}

function formatParamType(def: ParamDef): string {
  switch (def.kind) {
    case "int":
    case "number": {
      const bounds: string[] = [];
      if (def.hardMin !== undefined || def.hardMax !== undefined) {
        bounds.push(`制限 ${def.hardMin ?? ""}..${def.hardMax ?? ""}`);
      }
      if (def.min !== undefined || def.max !== undefined) {
        bounds.push(`目安 ${def.min ?? ""}..${def.max ?? ""}`);
      }
      return bounds.length > 0 ? `${def.kind} (${bounds.join(", ")})` : def.kind;
    }
    case "enum":
      return `enum (${def.options.map((o) => JSON.stringify(o)).join(" | ")})`;
    case "rampEnumMap":
      return `map<@ramp, ${def.options.map((o) => JSON.stringify(o)).join(" | ")}>`;
    default:
      return def.kind;
  }
}

function formatDefault(def: ParamDef): string {
  return JSON.stringify(def.default);
}

export function formatNodesList(): string {
  const byCat = new Map<string, NodeDef[]>();
  for (const node of ALL_NODES) {
    const cat = node.type.split(".")[0]!;
    const list = byCat.get(cat) ?? [];
    list.push(node);
    byCat.set(cat, list);
  }
  const lines: string[] = [`pxgraph ノード一覧（全 ${ALL_NODES.length} 種）`, ""];
  for (const [cat, list] of byCat) {
    lines.push(`[${cat}]`);
    for (const node of list) {
      lines.push(`  ${node.type.padEnd(18)} ${node.summary}`);
    }
    lines.push("");
  }
  lines.push("詳細を見る: pxgraph nodes <type> [<type>...] または pxgraph nodes --all");
  return lines.join("\n");
}

const VALUE_NOTE = [
  "--- 共通の書き方注記 ---",
  "- 座標は左上 [0, 0]、右が +x、下が +y の整数 px です。",
  "- int / number / vec2 は定数のほか式文字列（例: \"$w - 2\", \"round(sin(t * TAU) * 2)\"）や tween / keys、トップレベル vars の \"$変数名\" を書けます。",
  "- color は #rrggbb、@パレット名、@ランプ名[i]、$パラメータ、色式（darken/lighten/hue/saturate/mix/alpha）、\"transparent\" が使えます。",
  "- ramp に \"@名前\" を指定して描いた画素だけが pixel.shade の陰影対象になり、color 指定画素（目・白点・目地等）は保護されます。",
].join("\n");

export function formatNodeDetail(nodes: readonly NodeDef[]): string {
  const blocks: string[] = [];
  for (const node of nodes) {
    const lines: string[] = [];
    lines.push(`=== ${node.type} ===`);
    lines.push(node.summary);
    const inputEntries = Object.entries(node.inputs);
    if (inputEntries.length > 0) {
      lines.push("入力:");
      for (const [name, spec] of inputEntries) {
        lines.push(`  - ${name}${spec.optional ? " (任意)" : " (必須)"}: ${spec.doc}`);
      }
    }
    const paramEntries = Object.entries(node.params);
    if (paramEntries.length > 0) {
      lines.push("パラメータ:");
      for (const [name, spec] of paramEntries) {
        const anim = "animatable" in spec && !spec.animatable ? " [アニメ不可]" : "";
        lines.push(`  - ${name}: ${formatParamType(spec)} = ${formatDefault(spec)}${anim}`);
        lines.push(`      ${spec.doc}`);
      }
    }
    const exampleObj: Record<string, unknown> = { type: node.type, ...node.example };
    lines.push(`例: ${JSON.stringify(exampleObj)}`);
    blocks.push(lines.join("\n"));
  }
  blocks.push(VALUE_NOTE);
  return blocks.join("\n\n");
}

export function formatNodesMarkdown(): string {
  const lines: string[] = [
    "# pxgraph ノード一覧",
    "",
    "このファイルは `pnpm docs:nodes` でノード定義から自動生成されます。手で編集しないでください。",
    "",
    `全 ${ALL_NODES.length} 種。`,
    "",
  ];
  for (const node of ALL_NODES) {
    lines.push(`## \`${node.type}\``);
    lines.push("");
    lines.push(node.summary);
    lines.push("");
    const inputs = Object.entries(node.inputs);
    if (inputs.length > 0) {
      lines.push("### 入力");
      lines.push("");
      lines.push("| 名前 | 必須 | 説明 |");
      lines.push("|---|---|---|");
      for (const [name, spec] of inputs) {
        lines.push(`| \`${name}\` | ${spec.optional ? "" : "○"} | ${spec.doc} |`);
      }
      lines.push("");
    }
    const params = Object.entries(node.params);
    if (params.length > 0) {
      lines.push("### パラメータ");
      lines.push("");
      lines.push("| 名前 | 型 | 既定 | 説明 |");
      lines.push("|---|---|---|---|");
      for (const [name, spec] of params) {
        lines.push(`| \`${name}\` | ${formatParamType(spec)} | \`${formatDefault(spec)}\` | ${spec.doc} |`);
      }
      lines.push("");
    }
    lines.push("### 例");
    lines.push("");
    lines.push("```json");
    lines.push(JSON.stringify({ type: node.type, ...node.example }, null, 2));
    lines.push("```");
    lines.push("");
  }
  return lines.join("\n");
}
