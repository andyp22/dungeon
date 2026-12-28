# Phase 6 design: generated campaigns

Status: **approved on 2026-12-28.** Nothing is built yet. Work goes on `feat/campaigns`, in the order under "Build order".

## What you get

In a world with no campaign, you talk with the DM about what you want to play. It then plans the campaign in secret, with Opus, and opens the first scene. It runs the game from that plan and can put maps on the table: your Dungeondraft maps, or ones that you have painted with OpenArt from Claude Code.

## 1. Session zero

In Foundry chat, as ordinary play. The DM asks, a few questions at a time: setting and tone, what kind of play you enjoy (fighting, talking, exploring, puzzles), what to leave out, how long the campaign should be, your character, and whether you want companions.

When it has enough, it sums up the agreement in chat and waits for your yes. Then it calls a new tool, `start_campaign`, which stores the agreement and asks for planning. Make your character in Foundry before that, so that the plan can fit it.

Skipping is allowed: "surprise me" gives it licence to choose. One campaign per world: for another, use another world. A world where you have already been playing can get a campaign the same way, and the plan then builds on the story so far.

## 2. Planning

A turn of a new kind, `plan`, runs right after the reply that started the campaign. The DM first says in chat that it needs a few minutes. What you type meanwhile is answered afterwards. You run nothing.

It uses the same provider as play, with the model in `PLAN_MODEL` (default `claude-opus-5-6`), its own instructions and its own tools: the compendium searches, which then also give a monster's challenge rating, and tools that save the plan. Nothing it writes is posted, logged or shown. The service window shows only that planning is under way, and its token use.

| Part | Holds | When it is written |
|---|---|---|
| Goal | What the campaign is for and how it can be won or lost, whether the party is told, and if not, how they can work it out | At the start |
| Outline | What is really going on, the opponent and their aim, and every chapter: its purpose, place and how it leads to the goal | At the start |
| Chapter | Places, clues, what happens if the party does nothing, ways onward, rewards | The first at the start, each next one when the previous ends |
| Encounter | Monsters by compendium entry and number, the ground, what they want, when they give up, a map | With its chapter |
| People | Into the existing `npcs` table | With their chapter |

The goal is fixed at the start and does not change later. If the players are not told it, at least three clues lead to it, as to every other important conclusion. Later chapters may be revised to follow what you did.

A plan is saved whole or not at all. An interrupted planning turn starts again and finds what it had saved.

## 3. Playing from the plan

Each turn's context gets the goal, the outline and the current chapter, in the cached part so that it is cheap. Encounters are read with a tool, `read_encounter`, only when needed.

The plan is a guide, not a script: the DM follows you where you go. It records what changed with `add_gm_note`, marks clues as found, and ends a chapter with `complete_chapter`, which starts a planning turn for the next one.

## 4. Encounter difficulty

Opus picks the monsters; code adds up the experience points, applies the 2014 adjustment for their number, and compares the result with the party, companions included. An encounter may be up to 25% over the deadly threshold: at or above the threshold it is rated deadly, and the saving tool refuses one only when its adjusted experience is above 1.25 times the party's deadly total. It tells the model the rating of every other. The encounters are weighed again when the plan is finished.

The thresholds by level are in the Basic Rules and the Dungeon Master's Guide, not in the SRD. Checked on 2026-12-28: `dnd5e` 5.2.5 has only the 2024 experience budgets (`CONFIG.DND5E.ENCOUNTER_DIFFICULTY`), so you approved putting the 2014 thresholds by character level in the code.

## 5. Maps

There are two sources in this phase. The DM searches both with `search_maps` and shows one with `activate_scene`, which makes the scene in Foundry at that moment.

**Your Dungeondraft maps.** Export them as Universal VTT (`.dd2vtt` or `.uvtt`) into `data/maps/` (gitignored). Picture, grid, walls, doors and lights all come along. Plain pictures (`.png`, `.jpg`, `.webp`) also work, with a small file beside each giving tags, a description and the size in squares; they have no walls. `npm run maps:check` reports how many maps are usable and what is wrong with the others, by file name only.

**Painted by OpenArt.** When a plan wants a map that you do not have, it records the wish and the DM tells you in chat that maps can be painted. `/prepare-session` in Claude Code does that: it shows the number of maps and the credit cost, and spends nothing without your yes. Before the first one you approve a test picture for the style. The descriptions of the wanted maps are story text, so the command reads and generates them in subagents and prints only counts. Skipping it is fine: the DM then uses another map or plays without one.

Painted maps are for outdoor places and set pieces. Image generators do not keep walls and grid squares aligned, so these have **no walls**, and Foundry lays its own grid over them. They are committed, as other generated art is, under names that say nothing; their descriptions stay in Postgres. The OpenArt server has to be enabled with `/mcp`.

Dungeons and building interiors with exact walls are the drawn generator of phase 6a, which can use textures made with OpenArt.

The service copies a map into `Data/assets/claude-dungeon-master/maps/` of your Foundry data folder, under a random name, when it is first used. So `FOUNDRY_DATA_PATH` is then needed to play, not only to install and test. This folder is added to what `CLAUDE.md` allows outside the repository.

## Secrets

- The plan stays in Postgres, keyed by world and DM user, and never goes to Foundry.
- Planned monsters and maps are created in Foundry only when they appear.
- Planning happens in the service, and neither its window nor `/prepare-session` prints plan text. Tests use made-up plans and the fake DM.
- Your OpenArt library will show the painted maps and their prompts, so do not open that folder.
- Recaps and summaries are built as now, from what you have seen, never from the plan.

## Build order

Each step test first. One branch, `feat/campaigns`, one pull request.

1. Tables, `start_campaign`, session zero instructions.
2. `PLAN_MODEL`, the planning turn and its tools, with the difficulty check.
3. The plan in the context, `read_encounter`, `complete_chapter`, the next chapter.
4. Map library: reading the files, `maps:check`, `search_maps`, the scene command.
5. Wanted maps and the `/prepare-session` command that paints them.
6. README, `.env.example`, `docs/plan.md`, verification checklist.

Not in this phase: drawing interior maps (6a), other art and audio (8a), more than one campaign in a world, editing a plan by hand.
