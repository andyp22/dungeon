# Phase 0 spikes: findings

Run on 2026-12-26 on this PC, against a disposable world. Code: [spikes/phase0](../../spikes/phase0).

**Verdict: the design works and nothing blocks phase 1.** One finding tightens a design rule (secrets), and two shape the keeper (canvas and reconnect).

## Versions

| Part | Version |
|---|---|
| Foundry VTT | 13.351 (bundled Node 20.18.3) |
| `dnd5e` | 5.2.5 |
| Rules | `dnd5e.rulesVersion = "legacy"` (2014). It is a world setting and defaults to `"modern"`. |
| SRD 5.1 packs | `dnd5e.monsters`, `heroes`, `items`, `spells`, `classes`, `classfeatures`, `races` (not the `*24` packs) |

**Recommendation:** stay on Foundry 13 and `dnd5e` 5.2.5. `dnd5e` 6.x needs Foundry 14, and upgrading would migrate the existing worlds.

## Results

| Question | Result |
|---|---|
| Headless DM login stays connected | Yes, for 30 minutes. Two GM clients (canvas on and off) each completed a Foundry round trip in all 6 samples, the last near minute 25, and logged no disconnect errors. Separately, the canvas-on client answered all 179 bridge pings. |
| Module reaches the local service | Yes. WebSocket to `127.0.0.1`, origin `http://127.0.0.1:30013`. Reconnected 1 s after the service dropped it. |
| Rolls and damage from code | Yes, with no dialogs: skill, ability check, save, advantage, attack, damage, item use (a weapon), damage with resistance, condition, token move, initiative and turns. |
| Player's click on a roll card | Yes. A skill check; the total reached the service. |
| Player's whisper to the DM | Yes. The DM client receives it. |
| What a Player client can read | **Everything tested.** See below. |

## What a Player client receives

Each item carried a unique marker, and the Player's browser was searched for it. All of these were present, readable from developer tools:

- journals the player has no permission for, hidden pages, and `<section class="secret">` blocks
- **whispers between GMs, and blind rolls including the total**
- monsters the player cannot see (HP, AC, items), their flags, unowned items
- hidden tokens, and every other scene with its name and tokens
- hidden combatants, world settings, folders, macros, roll tables, playlists
- **documents in a world compendium set to `NONE` for players** (`getDocuments()` returns them)

Foundry's own permission checks were run on three of these (the private compendium, a hidden journal and the GM whisper) and all said "not visible", so hiding is on screen only.

**Consequences.** These are stricter than the plan's "secrecy limit" paragraph:

1. Nothing unrevealed is created in Foundry. GM notes, NPC agendas and plot stay in Postgres. A whisper is not private storage.
2. **Hidden DM attacks and damage must not use the `dnd5e` activity rolls, even with `{ create: false }`.** They post no message but still update the weapon, and the Player receives that update: which weapon, its attack mode and its damage type. Evaluating a plain `Roll` from the formula sent nothing. Ability checks and saves with `{ create: false }` were not checked for side effects.
3. Monsters, scenes and maps are created when they are about to be used. Whatever is in them is then readable.
4. Phase 8 imports go to Postgres first and become Foundry documents at reveal. Phase 7 cannot hide an installed module's content from a player who looks.
5. The bridge token is a client-scoped setting, injected into the DM browser. A client setting stays in that browser's local storage; a world setting would be sent to players.

## Canvas: keep it enabled

| | Canvas off | Canvas on |
|---|---|---|
| Headless browser memory (one rough sample each) | 649 MB | 856 MB (on the GTX 1660 Ti) |
| Delete a token, wall or light | **Deletes, then throws** `Cannot read properties of null (reading 'clipboard')` | Works |

The throw is the dangerous kind: the change applied but the command looks failed. It matches [issue 14663](https://github.com/foundryvtt/foundryvtt/issues/14663), reported against 14.365 and closed under the 14.369 milestone, and it happens on 13.351 too. The memory saved is not worth it.

With the canvas on, `token.x` reads the old position while the token animates. Read `token._source.x`, or wait for the movement.

## For the keeper (phase 2)

- **A server crash with a long outage strands the headless client.** After a kill and more than 12 s down, the browser was on its own error page (`chrome-error://`), which never recovers. A fresh login worked. The keeper must notice the silence and log in again. Short outages and graceful shutdowns were not tested.
- Killing the server leaves a lock on the data folder that goes stale after about 10 s.
- Launch Chromium with `channel: "chromium"`, `--enable-gpu` and `--use-angle=d3d11` to get the real GPU on Windows. A Linux host needs different flags.

## For phase 4

- `applyDamage` called twice damages twice, as expected. The module's applied-command record is needed.
- A roll result is a chat message written by the player's client, so it can be forged. The DM module should check the author, the request id and actor ownership, and accept each id once.

## Not tested

- Spells and slot or use consumption, saves and attacks from a roll card, concentration, death saves.
- Targeting, area templates, movement blocked by walls.
- Connections longer than 30 minutes, or across PC sleep.
- Short server outages and graceful shutdowns.
- The desktop app as host. The spikes ran the same server headless on port 30013.

## Left on this PC

- `Data/worlds/dungeon-spike` and `Data/modules/dungeon-spike` in the Foundry data folder. The world is listed as "Dungeon Spike (disposable)" and both folders can be deleted. Its `Gamemaster` user has no password and the server listens on all network interfaces, so delete the world or do not launch it on an untrusted network.
- Existing worlds and Foundry's `Config` folder are unchanged (SHA-256 of all 447 files compared before and after the main probes. Server logs gained entries.)