// examples/ のレシピ原本を skills/pxgraph/recipes/ へ、
// samples/ のプリセット原本を skills/pxgraph/presets/ へ同期する。
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RECIPE_MAP = [
  ["sword.px.json", "sword.px.json"],
  ["potion.px.json", "potion.px.json"],
  ["recipe-chest.px.json", "chest.px.json"],
  ["recipe-slime.px.json", "slime.px.json"],
  ["recipe-hero.px.json", "hero.px.json"],
  ["knight-clips.px.json", "knight-clips.px.json"],
  ["brick-wall.px.json", "brick-wall.px.json"],
  ["recipe-grass-tile.px.json", "grass-tile.px.json"],
  ["grass-autotile.px.json", "grass-autotile.px.json"],
  ["ui-panel.px.json", "ui-panel.px.json"],
  ["runeblade.px.json", "runeblade.px.json"],
  ["cave-stone.px.json", "cave-stone.px.json"],
  ["ancient-tree.px.json", "ancient-tree.px.json"],
  ["wyvern-boss.px.json", "wyvern-boss.px.json"],
  ["campfire-vfx.px.json", "campfire-vfx.px.json"],
  ["dash-slash-knight.px.json", "dash-slash-knight.px.json"],
  ["explosion-vfx.px.json", "explosion-vfx.px.json"],
  ["waving-banner.px.json", "waving-banner.px.json"],
  ["cliff-island-autotile.px.json", "cliff-island-autotile.px.json"],
  ["iso-castle-block.px.json", "iso-castle-block.px.json"],
  ["parallax-horizon.px.json", "parallax-horizon.px.json"],
  ["rpg-sign-banner.px.json", "rpg-sign-banner.px.json"],
  ["modular-hero.px.json", "modular-hero.px.json"],
  ["crystal-shrine.px.json", "crystal-shrine.px.json"],
  ["waterfall-cliff.px.json", "waterfall-cliff.px.json"],
  ["rpg-cottage.px.json", "rpg-cottage.px.json"],
  ["rpg-portrait-heroine.px.json", "rpg-portrait-heroine.px.json"],
  ["storm-obelisk.px.json", "storm-obelisk.px.json"],
  ["fountain-plaza.px.json", "fountain-plaza.px.json"],
  ["rpg-hud-jp.px.json", "rpg-hud-jp.px.json"],
  ["hero-base.px.json", "hero-base.px.json"],
  ["hero-mage.px.json", "hero-mage.px.json"],
  ["hero-rogue.px.json", "hero-rogue.px.json"],
  ["voxel-tank.px.json", "voxel-tank.px.json"],
  ["voxel-chest-stack.px.json", "voxel-chest-stack.px.json"],
  ["hero-4dir.px.json", "hero-4dir.px.json"],
  ["alchemy-flask-banner.px.json", "alchemy-flask-banner.px.json"],
  ["rpg-dialogue-i18n.px.json", "rpg-dialogue-i18n.px.json"],
  ["ancient-golem.px.json", "ancient-golem.px.json"],
  ["ember-paladin.px.json", "ember-paladin.px.json"],
  ["gothic-cathedral-knight.px.json", "gothic-cathedral-knight.px.json"],
  ["engraved-relic.px.json", "engraved-relic.px.json"],
  ["dragon-crest-shield.px.json", "dragon-crest-shield.px.json"],
  ["voxel-mech-walker.px.json", "voxel-mech-walker.px.json"],
  ["phoenix-slash-dissolve.px.json", "phoenix-slash-dissolve.px.json"],
  ["sky-citadel-clouds.px.json", "sky-citadel-clouds.px.json"],
  ["neon-cyber-blade.px.json", "neon-cyber-blade.px.json"],
  ["stained-relic-lantern.px.json", "stained-relic-lantern.px.json"],
  ["valkyrie-cape-portrait.px.json", "valkyrie-cape-portrait.px.json"],
  ["alpine-vine-overlook.px.json", "alpine-vine-overlook.px.json"],
  ["cathedral-rose-sanctum.px.json", "cathedral-rose-sanctum.px.json"],
  ["sakura-pond-shrine.px.json", "sakura-pond-shrine.px.json"],
  ["arcane-summon-beam.px.json", "arcane-summon-beam.px.json"],
  ["breathing-valkyrie-subpixel.px.json", "breathing-valkyrie-subpixel.px.json"],
  ["seraph-portrait-expressive.px.json", "seraph-portrait-expressive.px.json"],
  ["crimson-dragon-wings.px.json", "crimson-dragon-wings.px.json"],
  ["baroque-aegis-filigree.px.json", "baroque-aegis-filigree.px.json"],
  ["cyber-holo-portal.px.json", "cyber-holo-portal.px.json"],
  ["aurora-floating-citadel.px.json", "aurora-floating-citadel.px.json"],
  ["bioluminescent-mushroom-grove.px.json", "bioluminescent-mushroom-grove.px.json"],
  ["supernova-aura-paladin.px.json", "supernova-aura-paladin.px.json"],
  ["arcade-pixel-explosion.px.json", "arcade-pixel-explosion.px.json"],
  ["valkyrie-surface-resolve.px.json", "valkyrie-surface-resolve.px.json"],
  ["sentinel-proxy-turnaround.px.json", "sentinel-proxy-turnaround.px.json"],
  ["relic-fracture-shatter.px.json", "relic-fracture-shatter.px.json"],
  ["dialogue-acting-blade.px.json", "dialogue-acting-blade.px.json"],
  ["redline-harmony-duelist.px.json", "redline-harmony-duelist.px.json"],
];

function isManagedSkillAsset(name) {
  return name.endsWith(".px.json") || name === "pxgraph.style.json";
}

function normalizeEntryPath(p) {
  let abs = resolve(p);
  try {
    abs = realpathSync.native(abs);
  } catch {
    try {
      abs = realpathSync(abs);
    } catch {
      // ignore
    }
  }
  return process.platform === "win32" || process.platform === "darwin" ? abs.toLowerCase() : abs;
}

/**
 * 同期対象のスキル資産（recipes / presets）の期待ファイルマップをメモリ上で構築する（純粋・読み取り専用）。
 * @param {string} root
 */
export function computeExpectedSkillAssets(root) {
  const examplesDir = join(root, "examples");
  const samplesDir = join(root, "samples");
  const recipes = new Map();
  const presets = new Map();

  for (const [src, dst] of RECIPE_MAP) {
    recipes.set(dst, readFileSync(join(examplesDir, src)));
  }
  const exampleStyle = join(examplesDir, "pxgraph.style.json");
  if (existsSync(exampleStyle)) {
    recipes.set("pxgraph.style.json", readFileSync(exampleStyle));
  }

  let presetCount = 0;
  if (existsSync(samplesDir)) {
    const sampleFiles = readdirSync(samplesDir)
      .filter((f) => f.endsWith(".px.json"))
      .sort((a, b) => (a < b ? -1 : 1));
    presetCount = sampleFiles.length;
    for (const f of sampleFiles) {
      presets.set(f, readFileSync(join(samplesDir, f)));
    }
    const sampleStyle = join(samplesDir, "pxgraph.style.json");
    if (existsSync(sampleStyle)) {
      presets.set("pxgraph.style.json", readFileSync(sampleStyle));
    }
  }

  return {
    recipeCount: RECIPE_MAP.length,
    presetCount,
    hasSamplesDir: existsSync(samplesDir),
    recipes,
    presets,
  };
}

function diffDirAssets(dirPath, relPrefix, expectedMap) {
  const diffs = [];
  const existing = existsSync(dirPath) ? readdirSync(dirPath).filter(isManagedSkillAsset) : [];
  const existingSet = new Set(existing);

  for (const [name, expectedBuf] of expectedMap) {
    const full = join(dirPath, name);
    if (!existingSet.has(name)) {
      diffs.push(`MISSING ${relPrefix}/${name}`);
      continue;
    }
    let lst;
    try {
      lst = lstatSync(full);
    } catch {
      diffs.push(`MISSING ${relPrefix}/${name}`);
      continue;
    }
    if (lst.isSymbolicLink() || !lst.isFile()) {
      diffs.push(`SYMLINK_OR_NONFILE ${relPrefix}/${name}`);
      continue;
    }
    const actualBuf = readFileSync(full);
    if (!actualBuf.equals(expectedBuf)) {
      diffs.push(`MODIFIED ${relPrefix}/${name}`);
    }
  }
  for (const name of existing.sort()) {
    if (!expectedMap.has(name)) {
      diffs.push(`STALE ${relPrefix}/${name}`);
    }
  }
  return diffs;
}

function writeDirAssets(dirPath, expectedMap) {
  mkdirSync(dirPath, { recursive: true });
  for (const existing of readdirSync(dirPath)) {
    if (isManagedSkillAsset(existing) && !expectedMap.has(existing)) {
      rmSync(join(dirPath, existing), { force: true });
    }
  }
  let tmpSeq = 0;
  for (const [name, buf] of expectedMap) {
    const full = join(dirPath, name);
    let needsWrite = true;
    try {
      const lst = lstatSync(full);
      if (lst.isSymbolicLink()) {
        // シンボリックリンク越しにリンク先を上書きしないようリンク自体を除去して差し替える
        rmSync(full, { force: true });
      } else if (lst.isFile() && readFileSync(full).equals(buf)) {
        needsWrite = false;
      }
    } catch {
      // 未存在
    }
    if (!needsWrite) continue;
    const tmpFile = join(dirPath, `.tmp-sync-${process.pid}-${++tmpSeq}-${name}`);
    writeFileSync(tmpFile, buf, { flag: "wx" });
    try {
      renameSync(tmpFile, full);
    } catch (err) {
      rmSync(tmpFile, { force: true });
      throw err;
    }
  }
}

/**
 * スキル資産（skills/pxgraph/recipes・presets）を同期または読み取り専用チェックする。
 * @param {string} root
 * @param {{ check?: boolean; quiet?: boolean }} [options]
 */
export function syncSkillAssets(root, options = {}) {
  const check = options.check ?? false;
  const quiet = options.quiet ?? false;
  const expected = computeExpectedSkillAssets(root);
  const recipesOut = join(root, "skills/pxgraph/recipes");
  const presetsOut = join(root, "skills/pxgraph/presets");
  const checkPresets = expected.hasSamplesDir || existsSync(presetsOut);

  if (check) {
    const diffs = [
      ...diffDirAssets(recipesOut, "skills/pxgraph/recipes", expected.recipes),
      ...(checkPresets ? diffDirAssets(presetsOut, "skills/pxgraph/presets", expected.presets) : []),
    ];
    return { ok: diffs.length === 0, diffs, recipeCount: expected.recipeCount, presetCount: expected.presetCount };
  }

  writeDirAssets(recipesOut, expected.recipes);
  if (!quiet) console.log(`Synced ${expected.recipeCount} recipes to skills/pxgraph/recipes/`);
  if (checkPresets) {
    writeDirAssets(presetsOut, expected.presets);
    if (!quiet) console.log(`Synced ${expected.presetCount} presets to skills/pxgraph/presets/`);
  }
  return { ok: true, diffs: [], recipeCount: expected.recipeCount, presetCount: expected.presetCount };
}

const isMain = Boolean(
  process.argv[1] && normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)),
);

if (isMain) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const check = process.argv.includes("--check");
  const res = syncSkillAssets(root, { check });
  if (check && !res.ok) {
    for (const d of res.diffs) console.error(`  ${d}`);
    console.error("sync-skill: drift detected. Run `pnpm skill:sync` or `pnpm sync`.");
    process.exitCode = 1;
  }
}
