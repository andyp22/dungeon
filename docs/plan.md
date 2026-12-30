# Plan: Claude as D&D 5e Dungeon Master in FoundryVTT

## Context
A sibling of the Paranoia GM app (`E:\Git\paranoia`) on the same premise: Claude runs the game, with AI companions, typed tools, test-first development and secrets kept from the player. Here the game is D&D 5e and it is played inside FoundryVTT.

Your decisions: 2014 rules (SRD 5.1 plus books you own); solo now, multiplayer later; everything happens inside FoundryVTT; our own Foundry module; Foundry is owned and runs on this PC; adventures are Claude-generated, imported from PDFs, or installed Foundry modules.

## What differs from Paranoia
- **No rules engine and no web app.** Foundry and its `dnd5e` system already provide sheets, dice, combat, maps, SRD compendiums and users. The new code is the DM and the bridge.
- **"Code owns the facts" becomes "Foundry owns the mechanics."** Claude changes them only through typed tools and never invents a roll.
- **Multiplayer is mostly Foundry's job.** Our part is keying data by Foundry user and queuing several players' messages.

## Project design

### Parts
```
shared/    Zod schemas for every message between service and module
service/   Node + TypeScript: turn loop, Claude providers, tools, Postgres (Drizzle), importers
module/    Foundry module: chat relay, roll requests, executes tool commands through dnd5e
keeper     in service/: a headless browser (Playwright) logged in as the DM user
```

- **Two Foundry users.** The DM is a GM-role user that only the headless browser uses. You play as a Player-role user. Without this you would see the DM's secrets.
- **Why the headless browser:** modules run inside a logged-in client and Foundry has no official server API.
- **The keeper keeps the canvas on** (with it off, deletes apply and then throw) and logs in again when the module's heartbeat stops (after a server crash the browser does not recover by itself).
- Only the DM's client connects to the service (WebSocket on 127.0.0.1, shared token). Your browser never talks to it.
- **Chat is the interface.** You type in Foundry chat; a whisper to the DM is the private note. The DM narrates as chat messages.
- **Your rolls:** the DM posts a roll request card, you click it, the result returns to the waiting turn.

### Who holds what
- **Foundry:** actors, HP, items, spells, conditions, initiative, tokens, scenes, revealed journals.
- **Postgres:** event log, turns, summaries, GM notes, NPC agendas, companion secrets, unrevealed plot.
- **Secrecy limit:** Foundry sends world data to every client and hides it only on screen: journals, GM whispers, blind rolls, hidden tokens, other scenes, world settings and private compendiums can all be read with browser developer tools ([phase 0](spikes/phase-0.md)). So nothing unrevealed is created in Foundry. Monsters, scenes and maps are created when about to be used, and what is in them is then readable; accept that for friends.
- **Hidden DM rolls** are plain `Roll`s from the formula. `dnd5e` attack and damage rolls update the weapon, which players receive, even when no chat message is posted.

### DM tools (first set)
`read_scene`, `search_compendium`, `request_roll`, `roll_npc`, `use_item`, `apply_damage`, `set_condition`, `move_token`, `start_combat`, `next_turn`, `activate_scene`, `spawn_tokens`, `reveal_journal`, `grant_reward`, `add_gm_note`, `update_npc`. No arbitrary script execution. Phase 6 added `start_campaign`, `plan_campaign`, `read_encounter`, `find_clue`, `complete_chapter` and `search_maps`, and the planning turn has saving tools of its own ([phase-6.md](phase-6.md)). Phase 6a added `create_map` and `unlock_door` ([phase-6a.md](phase-6a.md)). Phase 7 added `roll_table`, `save_place`, `rate_encounter`, `read_place` and `reveal_label` ([phase-7.md](phase-7.md)).

**Retries:** every command carries an id. The module records applied ids and returns the stored result, so a retried turn cannot damage, spawn or reward twice.

### Claude
Same as Paranoia: one provider interface with Agent SDK (local, your sign-in), Messages API (needed once friends play), and a fake for tests. `GM_MODEL` in `.env`.

### Content
- SRD 5.1 is CC-BY-4.0: include the attribution. Its data comes from the `dnd5e` compendiums, so nothing is retyped.
- Books and adventure PDFs stay in `reference/` and `data/`, never committed, rewritten by import commands as in Paranoia, and gated to you by default.
- Generated adventures use generated maps (below) or a tagged library of maps you supply.

### Battle maps
| Kind | How it is made | Walls and doors | When |
|---|---|---|---|
| **Dungeons, buildings, caves** | Claude describes rooms, links and features; code lays them out on the grid and draws them with floor, wall and prop textures | Exact, created from the same data as the picture | During play, no credits |
| **Outdoor and set pieces** | OpenArt paints a top-down image in `/prepare-session` | Few or none; grid size set on import | Ahead of play |
| **Your own** | Map library, including Dungeondraft exports | From the export | Any time |

- A `mapgen/` package does layout and drawing: same input and seed give the same map, checked by tests (every room reachable, doors on walls, grid aligned).
- Textures are generated once with OpenArt or taken from asset packs whose licence allows it.
- New DM tool `create_map`. Unexplored rooms stay hidden by Foundry's fog and walls.
- Image generators do not reliably keep walls and grid squares aligned, so they are not used for dungeon layouts.
- Expect a clean, tidy look, not hand-crafted cartography. A painted pass over a generated layout can be tried later.

### Art and audio (your openart.ai and sfxengine.com accounts)
- **Made ahead of play, in Claude Code, through their MCP servers.** The running DM never generates; it picks from a tagged library. A missing file shows a placeholder or stays silent.
- **The servers are added but kept disabled.** Enable them through `/mcp` when art or audio work starts; `/prepare-session` asks for that if they are off. Setup commands are in `README.md`.
- **Art:** style guide and one test image for your approval first, then scene pictures, NPC and companion portraits, monster tokens and handouts. Battle maps: see below.
- **Audio:** ambient loops, combat and mood music, effects. Played through Foundry playlists so everyone at the table hears them.
- **DM tools:** `show_picture`, `set_ambience`, `play_sound`; `spawn_tokens` uses the prepared token art.
- **`/prepare-session` skill:** plans what the next session needs, reuses what exists, shows the credit cost, waits for your yes, saves each file as it is ready, and imports it into the Foundry data folder.
- **Lists and prompts** are kept in `docs/asset-list.md`. Files made from books stay in gitignored `data/`.
- **The repo is private,** so generated audio and art are committed with it (SFX Engine does not allow sharing its sounds as standalone files). Book-derived files are still never committed. Your OpenArt account includes a commercial usage licence.

## Patterns to copy from Paranoia
| Need | Source |
|---|---|
| Turn loop, retry safety | `src/gm/turn.ts`, `src/gm/execute.ts` |
| Waiting for the player mid-turn (roll cards) | `src/gm/question.ts` |
| Claude providers and fake | `src/gm/providers/` |
| Tool definitions | `src/gm/tools/define.ts` |
| Prompt and context rebuild from the database | `src/gm/prompt.ts` |
| PDF import with a `generate(prompt, schema)` interface | `src/import/` |
| Prepare skill with cost confirmation | `.claude/skills/prepare-mission/SKILL.md`, `src/prepare/` |
| Sound catalogue | `src/content/sounds.ts` |

## Phases (one branch and pull request each: build, verifier, fixes)
0. **Spikes, before any design is trusted.** *Done: Foundry 13.351 and `dnd5e` 5.2.5, [findings](spikes/phase-0.md).* Record Foundry and `dnd5e` versions (current `dnd5e` 6.x needs Foundry 14) and set 2014 rules. Prove: the headless DM login stays connected (disabling its canvas saves memory but has a reported bug with deleting tokens); a module reaches the local service; rolls and damage can be driven from code; what a Player client can actually read. Report before going on.
1. Scaffold, test tooling, Docker, shared protocol.
2. Module bridge and keeper, with reconnect.
3. Database, turn loop, providers: talk to the DM in chat.
4. Roll requests, state tools, event log, recap.
5. Scenes, combat, AI companions.
6. Generated campaigns: session zero, plot and encounter planning, map library. Design: [phase-6.md](phase-6.md). `/prepare-session` starts here, for painting maps only; 8a extends it. *Built; hand check: [checklist](../verifications/verification-phase-6.md).*
6a. Map generator: layout, drawing, walls, `create_map`. Starts with one dungeon style, approved from samples before more are added. Design: [phase-6a.md](phase-6a.md). *Built; hand check: [checklist](../verifications/verification-phase-6a.md).*
7. Run an installed Foundry adventure module (read its journals and scenes). Its content cannot be hidden from a player who looks. Design: [phase-7.md](phase-7.md). *Built; hand check: [checklist](../verifications/verification-phase-7.md).*
8. Import adventure PDFs into Postgres; journals, actors and encounters are created in Foundry at reveal. Design: [phase-8.md](phase-8.md). *Done for now: adventures can be imported and played. Still open: going through the maps one by one, monsters from the book, guides and other documents, end-to-end test.*
8a. Art and audio: style guide, `/prepare-session`, asset library, picture and sound tools. Needs only phase 4, so it can be moved earlier.
9. Later, on request: multiplayer, using 3rd-party modules, then hosting for friends (API key; Anthropic does not allow serving others on your subscription).

## Verification
- Of the kit: files exist, `git status` shows only them, ignored paths (`.env`, `data/`, `reference/`) are ignored.
- Of the project, per phase: unit tests with a fake Foundry adapter and fake DM; integration against real Postgres; Playwright against a disposable world in your licensed Foundry (local only, not CI); one manual session with real Claude.

## Sources
- [Foundry license](https://foundryvtt.com/article/license/)
- [dnd5e package listing](https://forge-vtt.com/bazaar/package/dnd5e)
- [Foundry no-canvas deletion bug](https://github.com/foundryvtt/foundryvtt/issues/14663)
- [Existing Claude bridge using a headless GM browser](https://github.com/bcw3075/foundry-claude-bridge)
