// MCP RPG ツクール MZ ツール群
// (px_rpgmaker_tiles / px_rpgmaker_chars / px_rpgmaker_icons / px_rpgmaker_faces / px_rpgmaker_window / px_rpgmaker_sv_actor / px_rpgmaker_tier4)。

import {
  RPGMAKER_ICON_SIZES,
  RPGMAKER_SHEET_KINDS,
  RPGMAKER_TILE_SIZES,
  RPGMAKER_WINDOW_PATTERNS,
  RPGMAKER_WINDOW_THEMES,
  VALID_DIRECTIONS,
  VALID_LIGHTING_PRESETS,
  isDirection4,
  isRpgMakerIconSize,
  isRpgMakerSheetKind,
  isRpgMakerTileSize,
  isRpgMakerWindowPattern,
  isRpgMakerWindowTheme,
  isSceneLightingPreset,
  type JsonValue,
  type RpgMakerBattlebackFit,
  type RpgMakerBattlebackLayer,
  type RpgMakerEnemyView,
  type RpgMakerIconSize,
  type RpgMakerObjectAnimation,
  type RpgMakerSheetKind,
  type RpgMakerWindowPattern,
  type RpgMakerWindowTheme,
  type SceneLightingPreset,
} from "@pxgraph/core";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  parseRpgMakerCharEntries,
  parseRpgMakerFaceEntries,
  parseRpgMakerIconEntries,
  runRpgMakerCharsJob,
  runRpgMakerFacesJob,
  runRpgMakerIconsJob,
} from "../../features/rpgmaker/sheets";
import { runRpgMakerSvActorJob, runRpgMakerWindowJob } from "../../features/rpgmaker/tier3";
import {
  parseRpgMakerEnemyEntries,
  parseRpgMakerRowAnimEntries,
  parseRpgMakerWeaponEntries,
  runRpgMakerBattlebackJob,
  runRpgMakerEnemiesJob,
  runRpgMakerRowAnimJob,
  runRpgMakerWeaponsJob,
} from "../../features/rpgmaker/tier4";
import { parseRpgMakerSheetEntries, runRpgMakerTilesetJob, type RpgMakerTilesetConfigEntry } from "../../features/rpgmaker/tiles";
import {
  checkAllowedKeys,
  defineMcpTool,
  errResult,
  readOptBool,
  readOptInt,
  readOptStr,
  type McpContent,
  type McpToolSpec,
} from "../define";

export const RPGMAKER_MCP_TOOLS: readonly McpToolSpec[] = [
  defineMcpTool({
    name: "px_rpgmaker_tiles",
    description:
      "RPG ツクール MZ 48px タイルセット（A1〜A5・B〜E）を一括生成し、実機オートタイル継ぎ目検証シート PNG（base64）と任意の data/Tilesets.json 通行フラグ・MZ プロジェクト非破壊パッチを返す。",
    inputSchema: {
      type: "object",
      required: ["sheets", "outDir"],
      properties: {
        name: { type: "string", description: "出力シート接頭辞（既定 Tileset）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        tileSize: { type: "number", enum: [...RPGMAKER_TILE_SIZES], description: "目標タイルサイズ（既定 48）" },
        scale: { type: "integer", description: "B〜E 既定整数拡大倍率（1〜16）" },
        allVariants: { type: "boolean", description: "バリアント全展開するか" },
        sheets: {
          type: "object",
          description: "シート種別（A1〜A5/B〜E）ごとのエントリ配列マップ（各エントリに flags 通行ルール指定可）",
        },
        tilesetJson: { type: "boolean", description: "true で <name>.tileset.json を出力する" },
        tilesetId: { type: "integer", description: "data/Tilesets.json ターゲット ID（1〜9999）" },
        tilesetMode: { type: "integer", enum: [0, 1], description: "0=フィールド / 1=エリア（既定 1）" },
        tilesetNote: { type: "string", description: "MZ タイルセットのメモ欄" },
        patchMzProject: { type: "string", description: "既存 MZ プロジェクトルート（data/Tilesets.json を非破壊更新）" },
        initMzDb: { type: "boolean", description: "patchMzProject 先に data/Tilesets.json が未存在のとき新規作成を許可" },
      },
    },
    run(args) {
      const name = "px_rpgmaker_tiles";
      const outDirRes = readOptStr(args, name, "outDir");
      if (!outDirRes.ok) return outDirRes.err;
      if (!outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_tiles: outDir を指定してください。");
      if (!args.sheets || typeof args.sheets !== "object" || Array.isArray(args.sheets)) {
        return errResult("ERROR [E_CLI] px_rpgmaker_tiles: sheets オブジェクト（A1〜A5/B〜E）を指定してください。");
      }
      const nameRes = readOptStr(args, name, "name");
      if (!nameRes.ok) return nameRes.err;
      if (args.tileSize !== undefined && (typeof args.tileSize !== "number" || !isRpgMakerTileSize(args.tileSize))) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: tileSize (${String(args.tileSize)}) は ${RPGMAKER_TILE_SIZES.join(" / ")} のいずれかを指定してください。`);
      }
      const scaleRes = readOptInt(args, name, "scale", 1, 16);
      if (!scaleRes.ok) return scaleRes.err;
      const allVarRes = readOptBool(args, name, "allVariants");
      if (!allVarRes.ok) return allVarRes.err;
      const tilesetJsonRes = readOptBool(args, name, "tilesetJson");
      if (!tilesetJsonRes.ok) return tilesetJsonRes.err;
      const tilesetIdRes = readOptInt(args, name, "tilesetId", 1, 9999);
      if (!tilesetIdRes.ok) return tilesetIdRes.err;
      if (args.tilesetMode !== undefined && args.tilesetMode !== 0 && args.tilesetMode !== 1) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: tilesetMode (${String(args.tilesetMode)}) は 0 または 1 を指定してください。`);
      }
      const tilesetNoteRes = readOptStr(args, name, "tilesetNote", true);
      if (!tilesetNoteRes.ok) return tilesetNoteRes.err;
      const patchMzRes = readOptStr(args, name, "patchMzProject");
      if (!patchMzRes.ok) return patchMzRes.err;
      const initDbRes = readOptBool(args, name, "initMzDb");
      if (!initDbRes.ok) return initDbRes.err;

      const baseDir = process.cwd();
      const sheets: Partial<Record<RpgMakerSheetKind, RpgMakerTilesetConfigEntry[]>> = {};
      try {
        for (const [k, v] of Object.entries(args.sheets as Record<string, unknown>)) {
          const up = k.toUpperCase();
          if (!isRpgMakerSheetKind(up)) {
            return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: 未知のシート種別 "${k}" です（${RPGMAKER_SHEET_KINDS.join(", ")}）。`);
          }
          if (sheets[up] !== undefined) {
            return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: シート種別 "${up}" が重複指定されています。`);
          }
          sheets[up] = parseRpgMakerSheetEntries(v as JsonValue, baseDir, `sheets.${k}`, up);
        }
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: ${err instanceof Error ? err.message : String(err)}`);
      }
      const tileSize = (args.tileSize as number | undefined) ?? 48;
      const tilesetMode = args.tilesetMode as 0 | 1 | undefined;
      try {
        const summary = runRpgMakerTilesetJob({
          name: nameRes.value ?? "Tileset",
          outDir: resolve(outDirRes.value),
          tileSize: tileSize as 16 | 24 | 32 | 48,
          ...(scaleRes.value !== undefined ? { defaultScale: scaleRes.value } : {}),
          defaultAllVariants: allVarRes.value === true,
          baseDir,
          sheets,
          ...(tilesetJsonRes.value === true ? { tilesetJson: true } : {}),
          ...(tilesetIdRes.value !== undefined ? { tilesetId: tilesetIdRes.value } : {}),
          ...(tilesetMode !== undefined ? { tilesetMode } : {}),
          ...(tilesetNoteRes.value !== undefined ? { tilesetNote: tilesetNoteRes.value } : {}),
          ...(patchMzRes.value ? { patchMzProject: resolve(patchMzRes.value) } : {}),
          ...(initDbRes.value === true ? { initMzDb: true } : {}),
        });
        const content: McpContent[] = [];
        for (const s of summary.sheets.slice(0, 3)) {
          if (s.simDark && existsSync(s.simDark)) {
            content.push({ type: "image", mimeType: "image/png", data: readFileSync(s.simDark).toString("base64") });
          }
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...summary }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_tiles: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_rpgmaker_chars",
    description:
      "最大 8 体の 4 方向キャラまたは '!' オブジェクト（step4 宝箱/扉含む）を RPG ツクール MZ 12×8 シートへ結合し、確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["entries", "outDir"],
      properties: {
        name: { type: "string", description: "出力シート名（既定 Actors）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "ファイルパスまたはエントリ設定の配列（最大 8 件）" },
        object: { type: "boolean", description: "true で '!' オブジェクトシートとして出力" },
        objectAnimation: { type: "string", enum: ["loop", "step4"], description: "オブジェクトアニメ方式" },
        tileSize: { type: "number", enum: [...RPGMAKER_TILE_SIZES], description: "目標タイルサイズ（既定 48）" },
        scale: { type: "integer", description: "整数拡大倍率（1〜16）" },
        clip: { type: "string", description: "優先クリップ名" },
        allVariants: { type: "boolean" },
      },
    },
    run(args) {
      const name = "px_rpgmaker_chars";
      const outDirRes = readOptStr(args, name, "outDir");
      if (!outDirRes.ok) return outDirRes.err;
      if (!outDirRes.value || !Array.isArray(args.entries)) {
        return errResult("ERROR [E_CLI] px_rpgmaker_chars: entries 配列と outDir を指定してください。");
      }
      const nameRes = readOptStr(args, name, "name");
      if (!nameRes.ok) return nameRes.err;
      const objRes = readOptBool(args, name, "object");
      if (!objRes.ok) return objRes.err;
      if (args.objectAnimation !== undefined && args.objectAnimation !== "loop" && args.objectAnimation !== "step4") {
        return errResult(`ERROR [E_CLI] px_rpgmaker_chars: objectAnimation (${String(args.objectAnimation)}) は loop / step4 を指定してください。`);
      }
      if (objRes.value === false && args.objectAnimation !== undefined) {
        return errResult("ERROR [E_CLI] px_rpgmaker_chars: object: false と objectAnimation は同時に指定できません。");
      }
      if (args.tileSize !== undefined && (typeof args.tileSize !== "number" || !isRpgMakerTileSize(args.tileSize))) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_chars: tileSize (${String(args.tileSize)}) は ${RPGMAKER_TILE_SIZES.join(" / ")} を指定してください。`);
      }
      const scaleRes = readOptInt(args, name, "scale", 1, 16);
      if (!scaleRes.ok) return scaleRes.err;
      const clipRes = readOptStr(args, name, "clip");
      if (!clipRes.ok) return clipRes.err;
      const allVarRes = readOptBool(args, name, "allVariants");
      if (!allVarRes.ok) return allVarRes.err;

      const baseDir = process.cwd();
      try {
        const entries = parseRpgMakerCharEntries(args.entries as JsonValue, baseDir, "entries");
        const res = runRpgMakerCharsJob({
          name: nameRes.value ?? "Actors",
          outDir: resolve(outDirRes.value),
          baseDir,
          entries,
          ...(objRes.value === true ? { object: true } : {}),
          ...(args.objectAnimation ? { objectAnimation: args.objectAnimation as RpgMakerObjectAnimation } : {}),
          ...(args.tileSize !== undefined ? { tileSize: args.tileSize as 16 | 24 | 32 | 48 } : {}),
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          ...(clipRes.value ? { clip: clipRes.value } : {}),
          allVariants: allVarRes.value === true,
        });
        const content: McpContent[] = [];
        if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_chars: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_rpgmaker_icons",
    description:
      "アイコン群を RPG ツクール MZ img/system/IconSet.png（16 列固定・既定 32px・index 0 透過保護・--base 非破壊追記対応）へパッキングし、番号付き確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["entries", "outDir"],
      properties: {
        name: { type: "string", description: "出力名（既定 IconSet）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "アイコンファイルパスまたはエントリ定義の配列" },
        iconSize: { type: "number", enum: [...RPGMAKER_ICON_SIZES], description: "アイコンサイズ（既定 32）" },
        basePngPath: { type: "string", description: "追記元の既存 IconSet.png パス" },
        allowOverwriteBase: { type: "boolean" },
        reserveZero: { type: "boolean" },
        startIndex: { type: "integer" },
        scale: { type: "integer" },
        allVariants: { type: "boolean" },
      },
    },
    run(args) {
      const name = "px_rpgmaker_icons";
      const outDirRes = readOptStr(args, name, "outDir");
      if (!outDirRes.ok) return outDirRes.err;
      if (!outDirRes.value || !Array.isArray(args.entries)) {
        return errResult("ERROR [E_CLI] px_rpgmaker_icons: entries 配列と outDir を指定してください。");
      }
      const nameRes = readOptStr(args, name, "name");
      if (!nameRes.ok) return nameRes.err;
      if (args.iconSize !== undefined && (typeof args.iconSize !== "number" || !isRpgMakerIconSize(args.iconSize))) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_icons: iconSize (${String(args.iconSize)}) は ${RPGMAKER_ICON_SIZES.join(" / ")} を指定してください。`);
      }
      const basePngRes = readOptStr(args, name, "basePngPath");
      if (!basePngRes.ok) return basePngRes.err;
      const overwriteRes = readOptBool(args, name, "allowOverwriteBase");
      if (!overwriteRes.ok) return overwriteRes.err;
      const reserveZeroRes = readOptBool(args, name, "reserveZero");
      if (!reserveZeroRes.ok) return reserveZeroRes.err;
      const startIdxRes = readOptInt(args, name, "startIndex", 0, 4095);
      if (!startIdxRes.ok) return startIdxRes.err;
      const scaleRes = readOptInt(args, name, "scale", 1, 16);
      if (!scaleRes.ok) return scaleRes.err;
      const allVarRes = readOptBool(args, name, "allVariants");
      if (!allVarRes.ok) return allVarRes.err;

      const baseDir = process.cwd();
      try {
        const entries = parseRpgMakerIconEntries(args.entries as JsonValue, baseDir, "entries");
        const res = runRpgMakerIconsJob({
          name: nameRes.value ?? "IconSet",
          outDir: resolve(outDirRes.value),
          baseDir,
          entries,
          ...(args.iconSize !== undefined ? { iconSize: args.iconSize as RpgMakerIconSize } : {}),
          ...(basePngRes.value ? { basePngPath: resolve(basePngRes.value) } : {}),
          ...(overwriteRes.value === true ? { allowOverwriteBase: true } : {}),
          ...(reserveZeroRes.value !== undefined ? { reserveZero: reserveZeroRes.value } : {}),
          ...(startIdxRes.value !== undefined ? { startIndex: startIdxRes.value } : {}),
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          allVariants: allVarRes.value === true,
        });
        const content: McpContent[] = [];
        if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_icons: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_rpgmaker_faces",
    description:
      "最大 8 枠の顔グラフィックを RPG ツクール MZ img/faces/（4×2 = 576×288 @ 144px）へパッキングし、メッセージ枠プレビュー確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["entries", "outDir"],
      properties: {
        name: { type: "string", description: "出力名（既定 Faces）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "ポートレートパスまたはエントリ定義の配列" },
        faceSize: { type: "integer", description: "1 枠サイズ（既定 144）" },
        scale: { type: "integer" },
        bgColor: { type: "string", description: "背景塗りつぶし色 #RRGGBB" },
        allClips: { type: "boolean" },
        allVariants: { type: "boolean" },
      },
    },
    run(args) {
      const name = "px_rpgmaker_faces";
      const outDirRes = readOptStr(args, name, "outDir");
      if (!outDirRes.ok) return outDirRes.err;
      if (!outDirRes.value || !Array.isArray(args.entries)) {
        return errResult("ERROR [E_CLI] px_rpgmaker_faces: entries 配列と outDir を指定してください。");
      }
      const nameRes = readOptStr(args, name, "name");
      if (!nameRes.ok) return nameRes.err;
      const faceSizeRes = readOptInt(args, name, "faceSize", 16, 512);
      if (!faceSizeRes.ok) return faceSizeRes.err;
      const scaleRes = readOptInt(args, name, "scale", 1, 16);
      if (!scaleRes.ok) return scaleRes.err;
      const bgRes = readOptStr(args, name, "bgColor");
      if (!bgRes.ok) return bgRes.err;
      const allClipsRes = readOptBool(args, name, "allClips");
      if (!allClipsRes.ok) return allClipsRes.err;
      const allVarRes = readOptBool(args, name, "allVariants");
      if (!allVarRes.ok) return allVarRes.err;

      const baseDir = process.cwd();
      try {
        const entries = parseRpgMakerFaceEntries(args.entries as JsonValue, baseDir, "entries");
        const res = runRpgMakerFacesJob({
          name: nameRes.value ?? "Faces",
          outDir: resolve(outDirRes.value),
          baseDir,
          entries,
          ...(faceSizeRes.value !== undefined ? { faceSize: faceSizeRes.value } : {}),
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          ...(bgRes.value ? { bgColor: bgRes.value } : {}),
          allClips: allClipsRes.value === true,
          allVariants: allVarRes.value === true,
        });
        const content: McpContent[] = [];
        if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_faces: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_rpgmaker_window",
    description:
      "RPG ツクール MZ img/system/Window.png（192×192px）を 6 テーマまたは draw.nineSlice から生成し、実機ウィンドウプレビュー確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["outDir"],
      properties: {
        name: { type: "string", description: "出力名（既定 Window）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        theme: { type: "string", enum: [...RPGMAKER_WINDOW_THEMES], description: "テーマ名" },
        frameFile: { type: "string", description: "枠取り込み元 draw.nineSlice *.px.json パス" },
        pattern: { type: "string", enum: [...RPGMAKER_WINDOW_PATTERNS], description: "背景タイル模様" },
        pixelScale: { type: "integer", enum: [1, 2, 3], description: "ドット拡大倍率" },
        variant: { type: "string" },
      },
    },
    run(args) {
      const name = "px_rpgmaker_window";
      const outDirRes = readOptStr(args, name, "outDir");
      if (!outDirRes.ok) return outDirRes.err;
      if (!outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_window: outDir を指定してください。");
      const nameRes = readOptStr(args, name, "name");
      if (!nameRes.ok) return nameRes.err;
      if (args.theme !== undefined && (typeof args.theme !== "string" || !isRpgMakerWindowTheme(args.theme))) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_window: theme (${String(args.theme)}) は ${RPGMAKER_WINDOW_THEMES.join(" / ")} を指定してください。`);
      }
      if (args.pattern !== undefined && (typeof args.pattern !== "string" || !isRpgMakerWindowPattern(args.pattern))) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_window: pattern (${String(args.pattern)}) は ${RPGMAKER_WINDOW_PATTERNS.join(" / ")} を指定してください。`);
      }
      if (args.pixelScale !== undefined && args.pixelScale !== 1 && args.pixelScale !== 2 && args.pixelScale !== 3) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_window: pixelScale (${String(args.pixelScale)}) は 1 / 2 / 3 の整数で指定してください。`);
      }
      const frameFileRes = readOptStr(args, name, "frameFile");
      if (!frameFileRes.ok) return frameFileRes.err;
      const varRes = readOptStr(args, name, "variant");
      if (!varRes.ok) return varRes.err;

      try {
        const res = runRpgMakerWindowJob({
          name: nameRes.value ?? "Window",
          outDir: resolve(outDirRes.value),
          baseDir: process.cwd(),
          ...(args.theme ? { theme: args.theme as RpgMakerWindowTheme } : {}),
          ...(frameFileRes.value ? { frameFile: resolve(frameFileRes.value) } : {}),
          ...(args.pattern ? { pattern: args.pattern as RpgMakerWindowPattern } : {}),
          ...(args.pixelScale !== undefined ? { pixelScale: args.pixelScale as 1 | 2 | 3 } : {}),
          ...(varRes.value ? { variant: varRes.value } : {}),
        });
        const content: McpContent[] = [];
        if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_window: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_rpgmaker_sv_actor",
    description:
      "RPG ツクール MZ img/sv_actors/（9×6 列優先・18 モーション × 3 コマ）を自動クリップ割当＆補完で生成し、確認シート PNG（base64）を返す。",
    inputSchema: {
      type: "object",
      required: ["file", "outDir"],
      properties: {
        file: { type: "string", description: "対象キャラクター *.px.json パス" },
        name: { type: "string", description: "出力名（既定 Actor1_1）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        cellSize: { type: "integer", description: "セルサイズ（既定 64）" },
        scale: { type: "integer" },
        direction: { type: "string", enum: [...VALID_DIRECTIONS] },
        flipX: { type: "boolean" },
        variant: { type: "string" },
        allVariants: { type: "boolean" },
      },
    },
    run(args) {
      const name = "px_rpgmaker_sv_actor";
      const fileRes = readOptStr(args, name, "file");
      if (!fileRes.ok) return fileRes.err;
      const outDirRes = readOptStr(args, name, "outDir");
      if (!outDirRes.ok) return outDirRes.err;
      if (!fileRes.value || !outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_sv_actor: file と outDir を指定してください。");
      const nameRes = readOptStr(args, name, "name");
      if (!nameRes.ok) return nameRes.err;
      const cellSizeRes = readOptInt(args, name, "cellSize", 16, 512);
      if (!cellSizeRes.ok) return cellSizeRes.err;
      const scaleRes = readOptInt(args, name, "scale", 1, 16);
      if (!scaleRes.ok) return scaleRes.err;
      if (args.direction !== undefined && (typeof args.direction !== "string" || !isDirection4(args.direction))) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_sv_actor: direction (${String(args.direction)}) は ${VALID_DIRECTIONS.join(" / ")} を指定してください。`);
      }
      const flipXRes = readOptBool(args, name, "flipX");
      if (!flipXRes.ok) return flipXRes.err;
      const varRes = readOptStr(args, name, "variant");
      if (!varRes.ok) return varRes.err;
      const allVarRes = readOptBool(args, name, "allVariants");
      if (!allVarRes.ok) return allVarRes.err;

      try {
        const res = runRpgMakerSvActorJob({
          file: resolve(fileRes.value),
          name: nameRes.value ?? "Actor1_1",
          outDir: resolve(outDirRes.value),
          baseDir: process.cwd(),
          ...(cellSizeRes.value !== undefined ? { cellSize: cellSizeRes.value } : {}),
          ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
          ...(args.direction ? { direction: args.direction as "down" | "left" | "right" | "up" } : {}),
          ...(flipXRes.value !== undefined ? { flipX: flipXRes.value } : {}),
          ...(varRes.value ? { variant: varRes.value } : {}),
          allVariants: allVarRes.value === true,
        });
        const content: McpContent[] = [];
        if (res.sheets[0]?.contactDarkPath && existsSync(res.sheets[0].contactDarkPath)) {
          content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.sheets[0].contactDarkPath).toString("base64") });
        }
        content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
        return { content };
      } catch (err) {
        return errResult(`ERROR [E_CLI] px_rpgmaker_sv_actor: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }),

  defineMcpTool({
    name: "px_rpgmaker_tier4",
    description:
      "RPG ツクール MZ Tier 4 素材（weapons / states / balloon / enemies / battleback）を生成し、確認シート PNG（base64）とメタ JSON を返す。",
    inputSchema: {
      type: "object",
      required: ["kind", "outDir"],
      properties: {
        kind: { type: "string", enum: ["weapons", "states", "balloon", "enemies", "battleback"] },
        name: { type: "string", description: "出力名（省略時は規格既定名）" },
        outDir: { type: "string", description: "出力先フォルダ" },
        entries: { type: "array", description: "weapons / states / balloon / enemies 用の入力パス・設定配列" },
        file: { type: "string", description: "battleback 用の *.px.json または *.scene.px.json パス" },
        view: { type: "string", enum: ["front", "sv"], description: "enemies 用（front=img/enemies/, sv=img/sv_enemies/）" },
        layer: { type: "integer", enum: [1, 2], description: "battleback 用（1=床, 2=壁/遠景）" },
        fit: { type: "string", enum: ["cover", "contain", "tile"], description: "battleback フィット方式" },
        scenePreset: { type: "string", enum: [...VALID_LIGHTING_PRESETS], description: "battleback がシーン時の時間帯プリセット" },
        basePngPath: { type: "string", description: "states / balloon 非破壊追記用の既存 PNG パス" },
        allowOverwriteBase: { type: "boolean" },
        scale: { type: "integer" },
        flipX: { type: "boolean" },
        shadow: { type: "boolean" },
        allVariants: { type: "boolean" },
      },
    },
    run(args) {
      const name = "px_rpgmaker_tier4";
      const kindRes = readOptStr(args, name, "kind");
      if (!kindRes.ok) return kindRes.err;
      const outDirRes = readOptStr(args, name, "outDir");
      if (!outDirRes.ok) return outDirRes.err;
      if (!kindRes.value || !outDirRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_tier4: kind と outDir を指定してください。");
      const kind = kindRes.value;
      const nameRes = readOptStr(args, name, "name");
      if (!nameRes.ok) return nameRes.err;
      const scaleRes = readOptInt(args, name, "scale", 1, 16);
      if (!scaleRes.ok) return scaleRes.err;
      const flipXRes = readOptBool(args, name, "flipX");
      if (!flipXRes.ok) return flipXRes.err;
      const shadowRes = readOptBool(args, name, "shadow");
      if (!shadowRes.ok) return shadowRes.err;
      const allVarRes = readOptBool(args, name, "allVariants");
      if (!allVarRes.ok) return allVarRes.err;
      const overwriteRes = readOptBool(args, name, "allowOverwriteBase");
      if (!overwriteRes.ok) return overwriteRes.err;
      const basePngRes = readOptStr(args, name, "basePngPath");
      if (!basePngRes.ok) return basePngRes.err;

      const baseDir = process.cwd();
      const content: McpContent[] = [];

      if (kind === "weapons") {
        const badKey = checkAllowedKeys(args, "px_rpgmaker_tier4(weapons)", new Set(["kind", "name", "outDir", "entries", "scale", "flipX", "allVariants"]));
        if (badKey) return badKey;
        if (!Array.isArray(args.entries)) return errResult("ERROR [E_CLI] px_rpgmaker_tier4(weapons): entries 配列を指定してください。");
        try {
          const res = runRpgMakerWeaponsJob({
            name: nameRes.value ?? "Weapons",
            outDir: resolve(outDirRes.value),
            baseDir,
            entries: parseRpgMakerWeaponEntries(args.entries as JsonValue, baseDir, "entries"),
            ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
            ...(flipXRes.value !== undefined ? { flipX: flipXRes.value } : {}),
            allVariants: allVarRes.value === true,
          });
          if (res.pages[0]?.contactDarkPath && existsSync(res.pages[0].contactDarkPath)) {
            content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.pages[0].contactDarkPath).toString("base64") });
          }
          content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
          return { content };
        } catch (err) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(weapons): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (kind === "states" || kind === "balloon") {
        const badKey = checkAllowedKeys(
          args,
          `px_rpgmaker_tier4(${kind})`,
          new Set(["kind", "name", "outDir", "entries", "basePngPath", "allowOverwriteBase", "scale", "allVariants"]),
        );
        if (badKey) return badKey;
        if (!Array.isArray(args.entries)) return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(${kind}): entries 配列を指定してください。`);
        try {
          const res = runRpgMakerRowAnimJob({
            kind,
            name: nameRes.value ?? (kind === "states" ? "States" : "Balloon"),
            outDir: resolve(outDirRes.value),
            baseDir,
            entries: parseRpgMakerRowAnimEntries(args.entries as JsonValue, baseDir, "entries"),
            ...(basePngRes.value ? { basePngPath: resolve(basePngRes.value) } : {}),
            ...(overwriteRes.value === true ? { allowOverwriteBase: true } : {}),
            ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
            allVariants: allVarRes.value === true,
          });
          if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
            content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
          }
          content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
          return { content };
        } catch (err) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(${kind}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (kind === "enemies") {
        const badKey = checkAllowedKeys(
          args,
          "px_rpgmaker_tier4(enemies)",
          new Set(["kind", "name", "outDir", "entries", "view", "scale", "flipX", "shadow", "allVariants"]),
        );
        if (badKey) return badKey;
        if (!Array.isArray(args.entries)) return errResult("ERROR [E_CLI] px_rpgmaker_tier4(enemies): entries 配列を指定してください。");
        if (args.view !== undefined && args.view !== "front" && args.view !== "sv") {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(enemies): view (${String(args.view)}) は front または sv を指定してください。`);
        }
        const view: RpgMakerEnemyView = args.view === "sv" ? "sv" : "front";
        try {
          const res = runRpgMakerEnemiesJob({
            ...(nameRes.value ? { name: nameRes.value } : {}),
            outDir: resolve(outDirRes.value),
            baseDir,
            view,
            entries: parseRpgMakerEnemyEntries(args.entries as JsonValue, baseDir, "entries"),
            ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
            ...(flipXRes.value !== undefined ? { flipX: flipXRes.value } : {}),
            ...(shadowRes.value !== undefined ? { shadow: shadowRes.value } : {}),
            allVariants: allVarRes.value === true,
          });
          if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
            content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
          }
          content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
          return { content };
        } catch (err) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(enemies): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (kind === "battleback") {
        const badKey = checkAllowedKeys(
          args,
          "px_rpgmaker_tier4(battleback)",
          new Set(["kind", "name", "outDir", "file", "layer", "fit", "scenePreset", "scale"]),
        );
        if (badKey) return badKey;
        const fileRes = readOptStr(args, name, "file");
        if (!fileRes.ok) return fileRes.err;
        if (!fileRes.value) return errResult("ERROR [E_CLI] px_rpgmaker_tier4(battleback): file を指定してください。");
        if (args.layer !== undefined && args.layer !== 1 && args.layer !== 2) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): layer (${String(args.layer)}) は 1 または 2 を指定してください。`);
        }
        if (args.fit !== undefined && args.fit !== "cover" && args.fit !== "contain" && args.fit !== "tile") {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): fit (${String(args.fit)}) は cover / contain / tile を指定してください。`);
        }
        if (args.scenePreset !== undefined && (typeof args.scenePreset !== "string" || !isSceneLightingPreset(args.scenePreset))) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): scenePreset (${String(args.scenePreset)}) は ${VALID_LIGHTING_PRESETS.join(" / ")} を指定してください。`);
        }
        const layer: RpgMakerBattlebackLayer = args.layer === 2 ? 2 : 1;
        const fit: RpgMakerBattlebackFit = (args.fit as RpgMakerBattlebackFit | undefined) ?? "cover";
        try {
          const res = runRpgMakerBattlebackJob({
            file: resolve(fileRes.value),
            ...(nameRes.value ? { name: nameRes.value } : {}),
            outDir: resolve(outDirRes.value),
            baseDir,
            layer,
            fit,
            ...(scaleRes.value !== undefined ? { scale: scaleRes.value } : {}),
            ...(args.scenePreset ? { scenePreset: args.scenePreset as SceneLightingPreset } : {}),
          });
          if (res.contactDarkPath && existsSync(res.contactDarkPath)) {
            content.push({ type: "image", mimeType: "image/png", data: readFileSync(res.contactDarkPath).toString("base64") });
          }
          content.push({ type: "text", text: JSON.stringify({ ok: true, ...res }, null, 2) });
          return { content };
        } catch (err) {
          return errResult(`ERROR [E_CLI] px_rpgmaker_tier4(battleback): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      return errResult(`ERROR [E_CLI] px_rpgmaker_tier4: 未知の kind "${kind}" です（weapons / states / balloon / enemies / battleback）。`);
    },
  }),
];
