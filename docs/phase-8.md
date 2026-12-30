# Phase 8 design: adventures from PDFs

Status: **approved on 2026-12-29**, after step 1 studied the files ([spikes/phase-8.md](spikes/phase-8.md)).

## What you get

In a world with no campaign, the DM also offers the book adventure you imported. It studies it in secret and runs it as it runs an installed adventure ([phase-7.md](phase-7.md)): the story as written, adapted to what you do and to the size of your party, with maps.

First target: Storm King's Thunder, from your own files.

## What is in `reference/`

Gitignored, about 352 MB. File names and contents are spoilers: do not repeat them to the user. Details: [spikes/phase-8.md](spikes/phase-8.md).

| What | Measured | Role |
|---|---|---|
| The book | 258 pages, scanned with OCR, 87 bookmarks | The adventure |
| A guide to running it | 64 pages of text, 46 bookmarks | Advice for the DM |
| Text documents | 7, 66 pages, two columns, no bookmarks | Optional additions |
| Picture documents with a text version | 3 | Not imported; the text version is |
| Picture documents with no text version | 4, 35 pages | Read as images |
| Map images | 36 | Scenes |
| Character sheets | 7, blank templates | Not imported |
| Other | 1 text file of numbers | Not imported |

## Design

### 1. Import
`npm run adventure:import -- <folder>`, run by you, once. It reads the PDFs on this PC, splits them into sections (by bookmarks, or by headings where there are none) and stores them in Postgres. It prints counts and failures only, never names or text. Running it again replaces what it imported, and keeps what a model already read from a file that has not changed. Derived files go in `data/`.

- Text is extracted with `pdfjs-dist`. Text sections need no model.
- OCR mistakes in numbers and dice (`l` for `1`, `O` for `0`) are put right by rule.
- Pages that are read as images go through the existing providers, which need image input added. What they read is checked against a schema. Tests use the fake.
- The imported adventure is a library for the whole PC, like the maps: its tables have no world or user (an exception to that rule, approved and recorded in `CLAUDE.md`). A game reaches it only through its own campaign record, which has both.
- Importing again renumbers the sections, so a campaign plan refers to a section by its file and place in it, not by its row.
- Cost, estimated: about 170,000 input and 65,000 output tokens, plus instructions, once.

### 2. Reading it in play
Two look tools, `search_adventure` and `read_adventure`, in the manner of the compendium ones. The guides are attached to the part of the book they are about. Random tables stay text; the DM rolls their die with `roll_npc` and a formula.

### 3. Choosing and preparing
As phase 7: offered in session zero, then a planning turn per chapter. The plan, places and fight ratings work as they do now.

### 4. Maps
The service copies a map to `Data/assets/claude-dungeon-master/maps/` when it is first shown, and Foundry makes a scene from it. Walls and doors are added to maps with an inside when you ask for it (step 6a).

- **Only a map the player may see is ever shown.** `npm run adventure:maps`, run after the import, has the model look at each image once and record whether it is for players, which place it is and how many feet a square is, if the map tells. Every map is then checked once more, as a whole and in its four quarters, before it can be shown.
- **Image files:** every version that players may see is offered to the DM, the gridless ones first, with Foundry's grid at the size that code measures on the map and its other versions, and cut so that the grid lies on the drawn lines.
- **Places whose only map is printed in the book:** the marks for the DM are painted out. A model finds them, code paints over them, and the check finds what is left, which is painted out too, up to three checks. The map is only used if the last one found nothing. A marked map is left alone if the same map is surely there without marks; floors of one house are told apart by comparing the pictures themselves. It is first tried on two or three maps, and the build session checks the results itself, so the user does not see them.
- **What the model or the measuring misses** can be put right by hand in `data/adventure-corrections.json`: marks to paint over, the size of the squares, and that a map is to have no walls (`walls: false`, which counts for all versions that share its answer), for each picture by its hash. `adventure:maps` applies it on each run without the model. The marks are stored with the map as well, so losing the file does not bring them back; the rest is only in the file.
- **Where painting out does not give a clean map:** a new one is drawn, with OpenArt tried first and the map generator (`create_map`) otherwise. Each OpenArt run needs its cost shown and a yes. Uploading a book map to OpenArt as a reference needs its own yes, since it sends the publisher's art to another service.
- A map that is none of these is not shown.
- **Walls and doors** (`adventure:maps -- <folder> --walls`): in one ask a map, of the version with its marks, a model gives the outline and number of each room and the ends of each door. The answer is stored and serves all versions that are surely the same picture; each keeps which answer that is (`adventure_maps.plan_of`), so none is paid for twice. Code moves the sides to the drawn edges, opens rooms that touch, puts the doors in and checks the result: at least 70% of the sides of the rooms as given, by length, near an edge in the drawing; of a map with 4 rooms or more, at most half closed off each by itself with all doors and ways open, at most 1% reached outside them, every door with a room on both sides (others are dropped, at most a quarter; one in the wall of a room with none behind it leads out of the drawing, so the wall stays solid there and it does not count). A map that fails is shown without walls.
- **Ways that the map does not show.** Where rooms of one plan are closed off from each other, code finds the shortest straight way between them (at most 2 squares, a square wide or as wide as the narrower room, through no other room) until all that can be are joined. Each is kept as a secret door is, with the labels of its rooms, and `read_scene` gives them apart as `unmarkedWays`: a gate, a stair, an opening, or no way at all. A first run over the real maps showed the need: gates and bridges are no doors, and two floors can get one number. Parts further apart are left so. An outdoors room of less than a square that nothing leads to is ignored.
- **Secret doors** are not in Foundry until they are found: the walls are exactly those the map would have without them (`shown.walls.secrets` in Postgres has the rest). What finding one does, where to cut the walls, which to add and where the door is, is kept with the name of the scene's picture (`map_files.known`), and only the DM of the campaign that runs the adventure is told of them. `reveal_secret_door` sends that to the module, which makes the new walls and the door first and then deletes the cut ones, so it can be done again after a stop. A way that would touch other walls or doors is not made, and that door is left out. If there are secret doors and the rooms are not all in one part while those are shut, no place to begin is set, as nothing tells which part is hidden, and the DM is told to say where everyone stands. Without secret doors the start is not in a part to which only an unmarked way leads, unless that has the most rooms. The DM is told the rooms by their numbers in the same way.

### 5. Monsters
SRD ones come from your compendiums by name. Ones only in the book are read from the page images (their text is shuffled) into a checked schema, and created as actors when they are about to be met.

## Secrets

- Book text, book maps and everything derived from them stays in `reference/`, `data/`, Postgres and Foundry's assets folder. Nothing of it is committed, including names, in code, tests, documents or commit messages.
- Tests use small made-up PDFs built for the purpose.
- Build sessions print no names or text to the user. Tool output can be expanded, so say so before a step that shows any.
- Unlike an installed module, an imported adventure is not sent to the player's browser until something is shown.

## Build order

Each step test first. Branch `feat/pdf-import`, one pull request.

1. Study the files. *Done.*
2. Text extraction, number repair and sections, on made-up PDFs. *Done.*
3. Storage, the import command, README. *Done.*
4. `search_adventure` and `read_adventure`. *Done.* Sections of the other documents are attached to the book's by their titles and headings.
5. Session zero, preparation and play instructions. *Done.*
6. Image input for the providers; maps as scenes, including the trial of painting out. *Built; not yet run on the real files.*
6a. Trial of walls and doors on the maps, asked for on 2026-12-29: code traces the walls, a model says where the doors, locked doors and secret doors are, and code puts them on the walls. Tried on one dungeon map first, checked by drawing the walls over the map and by reaching every room. Building it for all maps is decided after the trial, with its token cost. A map that fails the checks is shown without walls. *Trial done on 2026-12-30: it works, with the outlines of the rooms from the model too ([spikes/phase-8.md](spikes/phase-8.md)). Built on 2026-12-30 for the maps with an inside. Run on all 45 of them: 40 have walls and doors, the figures are in the same file. First tried in Foundry on 2026-12-30: see 6b.*
6b. **Later, needs a plan first:** go through the maps of a book one by one until each is right to play on. Asked for on 2026-12-30 after the first hand check. See "Maps: what the plan has to solve" below.
7. Monsters from the book.
8. Guides, text documents and picture documents.
9. `docs/plan.md`, `verifications/verification-phase-8.md`, end-to-end test.

Steps 2 to 7 give a playable adventure.

**Where it stands (2026-12-30):** the user counts the phase as done for now. Steps 6b, 7, 8 and 9 are not done and are taken up later.

## Maps: what the plan has to solve

The first hand check showed two maps of the book. The one with walls was right. The other had the wrong scale and no walls round its buildings.

- **Cause:** both faults were one. The squares drawn on that map could not be measured, so a square was guessed at 72 pixels. Without a sure scale a map is not asked about for walls either.
- **How many:** 8 of the 83 maps that can be shown have an unknown scale, 5 of them with buildings or a settlement by their description. 20 more have a scale fit for a fight but no walls, as their description names no inside or nothing was asked. Whether those need walls has to be looked at. Of the rest, a scale that was measured can still be wrong: only some were checked by eye.
- **The DM is told that the scale is a guess, and shows the map all the same.** To decide: hold such maps back, or show them as a picture only.
- **To decide:** who looks at each map without spoiling the game for the player; whether a model may give the size of the squares where code cannot; how a corrected map is checked in Foundry; what each round may cost. A new book has to go through the same steps, so corrections by hand cannot be the main way.

## Not in this phase

- Adventures that are not in PDF form.
- Pre-generated characters: the sheets found are blank. Session zero could later offer them as ideas for a character.
- Walls around pillars and furniture on the maps of a book, and locks that only the text tells of.
- Art and audio (phase 8a), except the OpenArt maps above.
