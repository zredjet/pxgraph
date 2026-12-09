// examples/ のレシピ原本を skills/pxgraph/recipes/ へ、
// samples/ のプリセット原本を skills/pxgraph/presets/ へ同期する。
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const examplesDir = join(root, "examples");
const recipesOut = join(root, "skills/pxgraph/recipes");
const samplesDir = join(root, "samples");
const presetsOut = join(root, "skills/pxgraph/presets");

const RECIPE_MAP = [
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
];

mkdirSync(recipesOut, { recursive: true });
for (const existing of readdirSync(recipesOut)) {
  if (existing.endsWith(".px.json") || existing === "pxgraph.style.json") rmSync(join(recipesOut, existing));
}
for (const [src, dst] of RECIPE_MAP) {
  copyFileSync(join(examplesDir, src), join(recipesOut, dst));
}
if (existsSync(join(examplesDir, "pxgraph.style.json"))) {
  copyFileSync(join(examplesDir, "pxgraph.style.json"), join(recipesOut, "pxgraph.style.json"));
}
console.log(`Synced ${RECIPE_MAP.length} recipes to skills/pxgraph/recipes/`);

if (existsSync(samplesDir)) {
  mkdirSync(presetsOut, { recursive: true });
  for (const existing of readdirSync(presetsOut)) {
    if (existing.endsWith(".px.json") || existing === "pxgraph.style.json") rmSync(join(presetsOut, existing));
  }
  const sampleFiles = readdirSync(samplesDir)
    .filter((f) => f.endsWith(".px.json"))
    .sort((a, b) => (a < b ? -1 : 1));
  for (const f of sampleFiles) {
    copyFileSync(join(samplesDir, f), join(presetsOut, f));
  }
  if (existsSync(join(samplesDir, "pxgraph.style.json"))) {
    copyFileSync(join(samplesDir, "pxgraph.style.json"), join(presetsOut, "pxgraph.style.json"));
  }
  console.log(`Synced ${sampleFiles.length} presets to skills/pxgraph/presets/`);
}
