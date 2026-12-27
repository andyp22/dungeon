// Creates the disposable world and copies the spike module into the Foundry data folder.
// Writes only to Data/worlds/dungeon-spike and Data/modules/dungeon-spike.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, ID } from "./config.mjs";

const worldDir = path.join(DATA_DIR, "Data", "worlds", ID);
const moduleDir = path.join(DATA_DIR, "Data", "modules", ID);

fs.mkdirSync(moduleDir, { recursive: true });
fs.cpSync(path.join(import.meta.dirname, "module"), moduleDir, { recursive: true });

const manifest = path.join(worldDir, "world.json");
if (!fs.existsSync(manifest)) {
  fs.mkdirSync(worldDir, { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({
    id: ID,
    title: "Dungeon Spike (disposable)",
    system: "dnd5e",
    version: "1.0.0",
    coreVersion: "13.351",
    systemVersion: "5.2.5",
    compatibility: { minimum: "13", verified: "13" },
  }, null, 2));
}
console.log(`world:  ${worldDir}\nmodule: ${moduleDir}`);
