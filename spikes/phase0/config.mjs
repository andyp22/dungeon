// Paths and names for the spikes. Override the paths with environment variables.
export const APP_DIR = process.env.FOUNDRY_APP_DIR ?? "E:/Foundry/Foundry Virtual Tabletop";
export const DATA_DIR = process.env.FOUNDRY_DATA_DIR ?? "E:/Foundry/UserData";
export const ID = "dungeon-spike"; // the only world and module the spikes ever write
export const PORT = 30013;
export const URL_BASE = `http://127.0.0.1:${PORT}`;
export const BRIDGE_PORT = 3100;
export const BRIDGE_TOKEN = "spike-token-not-a-secret";
export const DM = { name: "Dungeon Master", password: "spike-dm" };
export const PLAYER = { name: "Player", password: "spike-player" };
