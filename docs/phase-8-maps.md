# Phase 8, step 6b: a book's maps, prepared by the user in Foundry

*Approved by the user on 2026-12-31. It takes the place of the plan of 2026-12-30, in which the service made the walls (see "What came before" at the end). Status: steps 1 to 6 are built, and the guide of step 9 is in the README. The user prepared the first map, number 360, on 2027-01-01, and `maps:collect` took it. What came of that is step 6c, which is built. The trial in play (step 7) worked on 2027-01-01, and step 8 was built after it. What the DM could do by itself when a token stops somewhere is recorded under "For later".*

Maps are named here by their number in the database, so that nothing is given away.

## Context

The service generated walls for the maps of an imported book. The user's round 1 check found the scale right, but the walls not good enough: buildings and other things that should be seen past their walls, pillars one can walk through, ladders and areas shut off, a missing secret door. These need a person's judgement.

So the user draws walls, doors and lights in Foundry. The code supplies the pictures with the right grid, reads the finished scenes back, and knows **which room is which in the book**. It replaces steps 5 and 6 and the rounds of the plan before this one. No model is asked at any point of building it or of preparing maps, so there is no token cost.

**Decided by the user:** maps start without walls; the original lies in the scene as a hidden layer, which the user switches on when needed; a map that is not prepared is shown as a picture only; the user gives the book page for every map.

## How the user prepares a map

1. Close Foundry. `npm run maps:prepare -- "<adventure>" --maps=12,22` puts those maps as scenes into a **lasting** world, "Book maps to prepare". Without `--maps` it adds all that are for play. It never changes or deletes a scene that is there.
2. Start Foundry and open that world. Each scene has the clean picture and the grid. The original, with room numbers and secret doors, lies over it as a hidden tile that cannot be seen. Key 1 (a macro in the hotbar) shows it, and hides it again.
3. Draw walls, terrain walls, windows, doors, secret and locked doors, and lights. Pillars: a closed ring of walls.
4. In each room put a **text label** (Foundry's drawing tool) with the book's number, such as `12`. Where the book has no number, use a word. Special labels: `-` for a corridor or yard that is no room, `start` for where the party arrives.
5. When it is finished, add the book pages to the scene's name: `Map 12 p71-79`, as the PDF viewer counts pages. For text from another PDF than the book: `Map 12 p3-5 f6` (the command lists the files with their numbers). With no text in the book: `Map 12 ready`. **This is also the sign that the map is finished.**
6. Close Foundry. `npm run maps:collect -- "<adventure>"` reads the finished scenes, checks them and says by number what is wrong. Repeat until it is clean.

What the check says, by map and room number only:

| Not taken until fixed | Taken, with a remark |
|---|---|
| The label `start` used twice | A number in the book's pages that has no label |
| A page or file that does not exist | A label that is not in the book's pages |
| The picture was moved, resized or replaced | Two labels in one open space (each square goes to the nearest) |
| | One label in several places: they are one room, as books print one number on several places of a map |
| Squares that are not square, or not 5 feet | A closed-off space without a label |
| More walls or lights than the limits | Things that are not taken: tokens, sounds, notes, regions, tiles |

A map that was taken before and now fails keeps its earlier version, and the command says so.

## What the DM gets

- `search_maps` offers a prepared map for play. Others are `lookOnly`: shown, but no tokens or fights. The DM then uses another map or draws one.
- `read_scene` gives, for each creature, the **room** it is in; for each room, where its text is in the book (`section`, `page`) and which rooms it leads to, by door, locked door, secret door or open way.
- Labels, secret doors and book links stay in the service. Foundry is sent only what players may have: a secret door is plain wall until it is found.
- A map that is prepared again becomes a new scene the next time it is shown. The old one stays as it is.

## Build

Each step test first, on made-up maps; build and verifier agents for application code. Real files stay in the main session.

1. **Record the decision.** Rewrite this file; commit the user's round 1 notes in `verifications/verification-phase-8.md`; add the lasting world to the approved exceptions in `CLAUDE.md`. Set map 34 to `"use": "picture"` in `data/adventure-corrections.json`, for which `service/src/adventure/corrections.ts` gets `use`.
2. **Carry what the user can draw.** `mapSceneSchema` in `shared/src/map.ts`: walls get their own movement, sight, light, sound, direction and distance settings (terrain walls among them); lights get dim, bright, angle, rotation, animation and the like, all from a fixed list of fields; the scene gets darkness. `sceneOfMap` in `module/src/scenes.ts` passes them on. The protocol number goes up. The existing kinds stay, for drawn maps and Universal VTT files.
3. **`maps:prepare`**, new `service/src/prepare/`, built on `service/src/review/{foundry,world,store}.ts` (start and stop Foundry, sign in, closed check, lock).
   - One scene for each distinct map. Versions that are surely the same picture are one, the clearest first (`planOf`, `sameMap` in `service/src/adventure/same.ts`). Those that only look alike are all made, and named by number so that the user can skip one.
   - The hidden layer is that map's own original, cut and scaled like its copy (`area`, `shown.crop`, `mapIn`), read again from `reference/`, also out of the PDF (`openPictures`). If that one has no marks, the marked version is used where it is surely the same.
   - Pictures go into that world's own folder under random names. The world has a random password for the user and another for the service, both kept in `data/prepared-maps/` (gitignored). The command says where.
4. **`maps:collect`.**
   - Opens that world, reads the scenes, and changes nothing in it.
   - Rooms: squares that can be reached from a label without crossing a wall or door, by way of `walkable` in `service/src/review/review.ts`, moved to a file of its own. Several labels in one space: the nearest by walking.
   - Secret doors become `open` / `add` / `door` as `KnownOfMap` in `service/src/maps/known.ts` has them, joined with the wall on both sides where they lie in line, so that nothing marks the place. `reveal_door` stays as it is, but for keeping a lock.
   - Stored in a new column `prepared` of `adventure_maps`, which `adventure:maps` and a new import never overwrite. Each scene is also saved as a file in `data/prepared-maps/` that Foundry can import, as a backup of the user's work.
5. **Link to the book.** Pages to sections by `page`/`lastPage` of `adventure_sections`; the numbered paragraph gives the exact section and page of each room. The file and pages are kept, not the section, as a new import can cut sections differently. Numbers that the scan garbled fall back to the first section of those pages, with a remark. The number of rooms found is measured on the real book first, printing counts only.
6. **The DM.** `bookMaps` in `service/src/maps/library.ts` takes `prepared` for play and gives everything else as `lookOnly`. `KnownOfMap` gets the squares of the rooms, what they lead to and their place in the book; `read_scene` in `service/src/dm/fight-tools.ts` adds them. `FROM_BOOK` in `service/src/dm/prompt.ts`: read a room's text before the party enters, and put its creatures in that room. Planner: an unprepared map is not a map for a fight.
7. **Trial with maps 12 and 373, and stop.** The user prepares it and plays on it. What is awkward is changed before more maps are done. One idea waits for this: empty labels placed ahead where marks were painted out (about 570 on 36 maps), if typing them turns out slow.
8. **Take out what is not needed any more**, only after the trial works: `adventure:maps --walls` and the code behind it (`walls-run.ts`, `floor-plan.ts`, most of `walls.ts`), and `walls` in the corrections file. The answers that were paid for stay in the database. `maps:review` stays, as the way to see a prepared map as a player would. *Built on 2027-01-01. Also gone is `unmarkedWays`, which only those walls had: no scene of any game has one. A file with corrections that still has `walls` is taken, and the field does nothing. `plan_of` stays, as `maps:prepare` tells by it which pictures are one map.*
9. **Documents.** `README.md`: the whole process from start to finish, as a guide to follow for each map (prepare, draw in Foundry, label the rooms, name the scene, collect, fix what the check says, look at it as a player, play), with both commands, the labels, the scene names, what each message of the check means and what to do about it, how to change a map later, and how to get a scene back from its backup. The old text on generated walls and review rounds goes with step 8. The README is written along with steps 3 to 6, so that the guide is there for the trial with map 12, and is put right after it. `.env.example` (`FOUNDRY_APP_PATH` is needed), and the checklist.

## Step 6c: what else the user puts in a scene

Decided by the user on 2027-01-01, after the first map was taken: they had marked places with **regions** and named them. So regions, notes, sounds and tiles are taken too, and a floor that the import had left out is added.

**Regions and notes are places, and for the DM alone.** They stay in the service; Foundry and players are never sent them.

- A region's name is its text. Its squares are those whose middle lies in its shapes, without the holes. A region without a name is left out, with a remark.
- A note is a place of one square. Its text is its own label, or else the name of its journal entry, with the plain text of its page (at most 1,000 characters).
- A label of a room at the front (`2A Tables`) ties it to that room. Without one it is in the room in which it lies. The name is given to the DM as it was written.
- `to` and a label at the end (`2A Stairs to 2C`) makes it a way to that room: on this map if the label is there, else on another prepared map of the same adventure, one that is linked to the same pages first. `read_scene` and `show_scene` give the id of that map and the square at which one comes out: the region there that leads back, or else the middle of the room. Without such a map the DM is told that there is none yet.
- The party arrives at the label `start`; without one at a region called `start`, then `main entrance`, then the only one with `entrance` in its name. It can lie outside, before a door that is no more than 6 steps away. The command says which it took.
- `read_scene` tells for each creature in which of these places it stands.

**Tiles and sounds are for players**, so what is hidden in Foundry is not taken, with a remark, and the DM cannot bring it out later.

- Their files are copied under random names, as the pictures of maps are, as a path can tell what something is. `maps:collect` keeps its own copy, so that a file that is moved later does no harm.
- Only files of the user's Foundry (its data folder or those that come with it), never an address on the internet. Pictures: png, jpg, webp, svg, gif, avif. Videos as tiles: webm, mp4. Sounds: mp3, ogg, wav, flac, m4a, webm, opus. Anything else is left out with a remark.
- No names, flags or macros of them are sent.

**Numbers without a label** are said only for the numbers of this map: with 2A and 2B on it, 2C is said and 4D is not. Those that another prepared map has, or to which a region leads, are not said. The rest are said as possibly on another map.

**The floor that was left out** was 952 pixels long, and the import took pictures from 1,000. It takes them from 900. `adventure:maps --page=<n>` has the model look at one page of the book only, so that a missing map does not cost a look at every other new picture. Its marks could not be painted over well by code, so the file with corrections can also say from where a part is to be copied (`copies`), and that the marks by hand take the place of the model's (`instead`), after which the map is checked anew. The 7 maps that were not made fit before can be put right in the same way.

## For later: the DM reacts to where tokens stop

*Asked about and recorded on 2027-01-01, after the trial in play. Not approved for building yet.*

**Today:** outside a fight the module does not report moves (`watchActions` in `module/src/actions.ts`), and a move that is reported in a fight does not start a reply by itself outside of one. The DM sees where tokens stand when it calls `read_scene`. It always reads the active scene.

**The options:**

1. **Rooms.** When a party token stops in a room for the first time, the DM describes what can be seen from there, without a message of the player. The squares of the rooms are known already, so no regions are needed.
2. **Doors.** A region in a doorway has the DM describe the view from the door, before the party goes in. Optional for the user, for doors where it matters.
3. **Stairs.** When a party token stops on a region that leads to another prepared map (`2C Stairs to 2A`), the DM shows that map, puts the whole party at the other end and describes it. Walking across does nothing.
4. **Teleports of the user's own.** Foundry's Teleport Token behaviour on a region makes the token anew on the other scene. The DM would notice a party token on another scene and follow. Option 3 is preferred: the behaviour moves only the token that stepped in, `maps:collect` does not take behaviours, so it has to be set up again in the campaign world, and its question to the player can show the names of the region and the scene.

**Limits:** only party tokens that a player moves, not in a fight; a few seconds of quiet first, so that one walk gets one reply; a room that was described is not described again unless something changed; a setting turns it off, as every such description is a normal reply and costs tokens. What stands in a region stays with the service: the module reports squares, and the service compares.

## Not in this step

- The 7 maps with DM marks still on them stay out. They can be painted over by hand later.
- Tokens, templates, weather, music and drawings without text in the user's scenes.
- Your own maps in `data/maps/` and maps the DM draws: unchanged.
- Monsters and guides of the book (phase 8, steps 7 to 9).

## Checks

- **Tests:** unit and integration for each step. Among them: a second `maps:prepare` leaves a drawn-on scene untouched; nothing sent to Foundry holds a label, page or secret door, or a wall end that gives one away; terrain walls and lights arrive as drawn; a room behind a secret door is only reached through it; a new import and a new `adventure:maps` keep the prepared maps; every query stays scoped by world and user.
- **In the real Foundry, with it closed by the user:** `maps:prepare` for map 12, a made-up set of walls and labels in a copy of the world, `maps:collect`, then `maps:review`, looking at it as player and Game Master. I say so before I open pictures, and delete them after.
- **At the end:** typecheck, lint, full unit, full integration and end-to-end, which was not run on the latest code yet.
- **By the user:** map 12 from start to finish, then a short game on it: does the DM know which room you are in, does it describe that room, is the secret door wall until found?

## What came before

The plan of 2026-12-30 is in the history of this file (`git log -- docs/phase-8-maps.md`). Its steps 1 to 4 are built and stay, but for the solid buildings of step 4:

- A Foundry square is always 5 feet, so drawn squares of 10, 15 or 20 feet become 2 x 2, 3 x 3 or 4 x 4 of them.
- A map is for play or a picture that is only to look at.
- No scale is guessed: a map whose scale is not known is held back, and the user is asked. A model does not give the size of the squares.

Its steps 5 (asking a model about walls outdoors), 6 and 7, and the rounds of checking, are dropped. The user looked at round 1 on 2026-12-31: ten maps, with the notes in `verifications/verification-phase-8.md`. The scale was right, and the walls were not good enough on most.
