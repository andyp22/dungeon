# Phase 6a design: the map generator

Status: **design approved on 2026-12-28 and built** on `feat/map-generator`, with the look approved from the samples. Checked by hand in Foundry on 2026-12-28 ([checklist](../verifications/verification-phase-6a.md)). Where the build differs from or adds to the design is listed under "As built".

## What you get

The DM can draw a dungeon that nobody made in advance, with walls, doors and lights that match the picture exactly. It does this while planning a campaign and during play. It costs no credits and takes seconds.

One style in this phase: a stone dungeon. Caves, buildings and further styles come later, after you have seen this one.

## 1. What Claude describes

Claude says what is there. Code decides where it goes.

| Part | Choices |
|---|---|
| Room | a short key of its own, size (small, medium, large, huge), shape (rectangle, round), contents, light (torches unless it is said to be dark) |
| Link | the two rooms it joins, and open, door, locked or secret |
| Contents | pillars, rubble, water, stairs, table, altar, chest, crates |
| Entrance | the room the party comes in by |

No names or descriptions go into the picture or the scene.

At most 20 rooms and 40 by 40 squares of 5 feet.

## 2. Layout

A new `mapgen/` package: a description and a seed go in, a grid of floor, doors and props comes out. It has no database, network or Foundry code.

Rooms are placed outwards from the entrance, at least one square of rock apart, and joined by corridors. Two rooms joined by a secret door may share a wall instead; a secret passage that closes a circle has a secret door at each end. A description that cannot be laid out is refused with the reason, and Claude changes it.

Tests run many descriptions and seeds and check that:

- every room can be reached from the entrance;
- every described link exists, and no others;
- every door is in a gap in a wall;
- walls are on grid lines and enclose all floor;
- the same input and seed give the same layout.

## 3. Drawing

`mapgen/` draws the layout at 100 pixels a square with `@napi-rs/canvas` (MIT, ready-built for Windows and Linux) and saves it as WebP.

- Floor, rock, wall edges, shadows, doors and props are drawn by code to start with. Textures can replace them later without changing the layout.
- **Wanted later: textures painted with OpenArt** (your wish, 2026-12-28, after seeing the samples). Not part of this phase unless you ask. As for all art, you see the credit cost first.
- A secret door is drawn as plain wall.
- `npm run maps:sample` draws a few made-up dungeons into `data/samples/`. **You approve the look from these before the rest is built.**

## 4. Into Foundry

This uses the path that library maps already take (`MapScene`, `activate_scene`). Changes:

- Two more wall kinds, `secret` and `locked`. The existing `reveal_secret_door` then works on drawn maps.
- A tool `unlock_door`, so that a picked lock does not need you to log in as Game Master.
- A **start square** in the scene. Tokens placed without a position now go to the middle of the map, which on a dungeon can be solid rock.
- Torches become Foundry lights, and a dark room stays dark. Pillars get walls. Other props are picture only.

## 5. The DM's tools

- `create_map`: takes the description and answers with a map id, the squares of each room and the doors, so that the DM knows where to put creatures. The same command id gives the same map.
- `activate_scene`: shows it, as for any map.
- `read_scene`: on a drawn map it also lists the rooms, so that the DM still knows them after a restart.
- Planning: `save_encounter` takes a description (`draw`) as a third choice beside `mapId` and `paint`. A layout that fails is reported to the planner at once.

The prompt changes from "never make up a map" to: use a scene or library map that fits, draw one for indoor places and dungeons, and otherwise play without.

## 6. What is kept

A new table holds each drawn map's description, seed, layout and generator version, keyed by world and DM user. The picture is drawn when the map is first shown and copied into `Data/assets/claude-dungeon-master/maps/`. Nothing is committed.

A map that has been shown is not drawn again, so a later change to the generator does not turn it into a new scene. If its picture is deleted, it is drawn again from the stored layout under the same name.

## Secrets

As for other maps: nothing reaches Foundry until the map is shown, and from then a player who looks with developer tools can read the whole layout, secret doors included. Fog and walls hide it on screen.

## Build order

Each step test first. Branch `feat/map-generator`, one pull request.

1. Description schema and layout.
2. Drawing and `maps:sample`. **Stop for your approval of the look.**
3. Walls, doors, lights and start square; module changes; `unlock_door`.
4. Table, `create_map`, `read_scene` rooms, prompt.
5. Drawn maps in planning.
6. README, `docs/plan.md`, `verifications/verification-phase-6a.md`, end-to-end test in the test world (a token cannot cross a wall or a closed door).

Not in this phase: caves, buildings, more than one floor to a map, editing a map by hand, traps as Foundry objects.

## As built

- `search_maps` lists drawn maps too, by the keys of their rooms, so that one can be found again.
- A planned encounter's map is laid out when `save_encounter` is called, so that the planner hears at once where the rooms are, and is kept when the plan is finished. Maps of a chapter that is planned anew stay in the database.
- A token is never put inside a pillar, even when its square is named. Walking a creature wider than one square past a pillar goes by Foundry's own collision.
- The DM is told what was placed in each room. What found no place is left out.
- A room that is to have torches always has one, over a thing if need be.
- Not guarded: if the DM names a square of solid rock for a creature, it is put there, as on a library map. The DM is told where the rooms are.
- Round rooms are stepped, as walls follow the grid.
