# Phase 8, step 1: the adventure files

Run on 2026-12-29 on the files in `reference/`, with `pdfjs-dist` 6.5.438. Code: [spikes/phase8](../../spikes/phase8/). This page gives structure only. No names or text of the adventure are in it.

**Verdict: the import can work. The book is a scan with OCR, which is good enough for reading but not for monster statistics. Those, and the pages saved as pictures, need a model that can read images.**

## The book

- 258 pages, about 280,000 tokens of text. The text layer was made by OCR (Adobe Paper Capture), not by the publisher.
- **Two columns are stored in the right order** (checked by eye on two pages; 230 of 258 pages have two columns).
- **Words come out well:** 0.6% look damaged.
- **Numbers and dice are often damaged:** `1` is read as `l`, and `0` as `O`. The mistakes follow a pattern, so they can be put right where a number or a die is expected.
- **Bookmarks:** 87, three levels, in page order, over all 258 pages. 79 of their titles are found on their page when OCR mistakes are allowed for. Their position on the page is rough, so a section is cut at its title, or at the top of the page when the title is not found.
- **Section size:** about 3 pages between bookmarks, at most 10. Long ones can be cut again at headings, which are in capitals and can be told from body text. Their size does not reliably give their level.
- The page number printed on a page is the PDF page number less one. The guides cite printed numbers.
- **Random tables** come out one row a line, in order.
- **Monster statistics** are all in one appendix of 17 pages (about 30 blocks). The labels and lines can be read, but where two blocks stand side by side their ability scores are shuffled into each other.

## The other documents

| Kind | Count | Notes |
|---|---|---|
| Guide to running it | 1, 64 pages | Text, one column, 46 bookmarks, 44 of them found on their page |
| Text documents | 7, 66 pages | Two columns, made in Word, no bookmarks |
| Picture documents with a text version | 3 | The same text, plus maps and monster blocks. The text version is enough |
| Picture documents with no text version | 4, 35 pages | Typeset pages saved as pictures, clear to read. They say which map is which place |
| Character sheets | 7, 14 pages | **Blank templates:** race, background, class and features are filled in. No name, ability scores or hit points |
| Text file | 1, 278 bytes | A list of numbers, apparently rolled ability scores |

## Maps

36 images.

- **Every gridded battle map is 72 pixels a square.** A gridless version of the same map has the same pixel size, with one exception, so the grid size of both is known. A map is gridded when both directions repeat every 72 pixels.
- 16 different battle maps have a version that players may see. Many also have a version marked with letters for the DM.
- 4 images are DM maps only (keyed or annotated), and never go to Foundry.
- The battle maps cover only some places. **The opening and most of the later adventure have none**, only DM maps in the book.
- The scale is assumed to be 5 feet a square. Check it in Foundry.
- The pictures inside the text and picture documents are copies of these images. They add no new map.

### Maps printed in the book

- The book's contents list about 37 maps: regions, settlements, and places to explore, including places in the parts that have no player map.
- **They are the DM's versions.** Area numbers and similar marks are part of the scanned picture.
- They are soft but readable. One sampled map has about 20 pixels a square.
- Their squares are often 10 or 20 feet, so the scene's grid distance has to be read from each map's legend.
- Showing one to players would need its marks painted out. That has not been tried.

## What this changes in the design

1. **The providers need image input.** Neither has it now. Pages are read once, at import, through a tool with a checked schema.
2. **Monsters are read from the page pictures**, not from the OCR text.
3. **Text sections need no model.** OCR number mistakes are put right by rule.
4. **Maps:** the gridless, unmarked version is shown where there is one, with Foundry's grid at 72 pixels. The model looks at each image once to say whether players may see it and which place it is.
5. **Places with no map** use the map generator (`create_map`) or no map.
6. **Step 9 (pre-generated characters) as designed does not apply.**

## Import cost (estimate)

| What | Images | Input tokens | Output tokens |
|---|---|---|---|
| Monster appendix | 17 pages | 35,000 | 20,000 |
| Picture documents | 35 pages | 70,000 | 40,000 |
| Maps | 36 | 60,000 | 5,000 |
| Total | 88 | about 170,000 | about 65,000 |

This is worked out from page and image sizes, not measured. Instructions sent with each request add to it. It is paid once; running the import again pays it again unless results are kept.

## Open questions, with proposed answers

- **Turn random tables into `roll_table` tables?** No. They read cleanly, and the DM has `roll_dice`.
- **Read pages as images?** Yes for the four picture documents and the monster appendix. No for the character sheets.
- **Character templates?** Drop step 9. Later, session zero could offer them as ideas for a character; some of their choices may not be in the SRD compendiums.

## Trial of painting out (step 6)

Run on 2026-12-29 on two maps printed in the book, one a dungeon and one outdoors, with `crop.mjs`, `layers.mjs` and `paint-out.mjs`. The results were looked at by the build session only.

**Verdict: it works. Neither of the two needs OpenArt or a redrawn map.**

- **The maps are in the PDF as pictures of their own**, about three times as fine as the page: 3660 x 2584 and 2037 x 2807 pixels on these two pages. They are taken from there, not from a drawing of the page.
- **How it is done:** a model says where the marks are, as circles, rectangles and lines. Code fills each with the patch within about 420 pixels whose surroundings are most alike, and spreads the difference at the edge over it. Nothing is copied from another mark.
- **All numbers, labels, titles and legends went.** Grid lines carry on through most of the filled places. A few small smudges are left where a mark covered a detail: they tell a player nothing.
- **A mark must be given about a fifth larger than it looks**, or its dark outline is taken for its surroundings and leaves a ring.
- **One look is not enough.** Dashed lines, which show hidden ways, were partly missed at first and went in a second pass. So the import looks again at what it painted, and shows the map only once nothing is found.
- **Time:** 10 to 30 seconds a map and pass.
- The squares are 10 and 20 feet on these two, read from the legend before it is painted out.
- Two of 37 were tried. A map with marks crowded together may still fail, and is then not shown.

## Trial of walls and doors (step 6a)

Run on 2026-12-30 on one dungeon map printed in the book (one plan, squares of 10 feet), with `walls-original.ts`, `walls-trace.mjs`, `walls-ask.ts` and `walls-build.mjs`. A second map, with secret doors, was asked about as well, because the first has none. Only the build session looked at the results.

**Verdict: it works, if the model gives the outlines of the rooms too. Code alone cannot trace the walls.**

- **Code alone** (light floor, dark rock) follows bare rooms well, but takes large objects and dark floors for walls, and patches of bare rock for rooms. It gave 1,410 walls and cut rooms in pieces.
- **What was done instead:** in one ask, the model gives the outline of each room and the ends of each door. Code moves each long side to the drawn edge near it, opens the rooms to each other where their outlines touch, and puts the doors in the gaps.
- **The model sees the map as it is printed**, whole and in four quarters, with the marks for the DM.

| | First map | Second map |
|---|---|---|
| Rooms and corridors given | 25 | 61 |
| Doors | 10, all that are drawn | 9: 5 plain, 2 locked, 2 secret |
| Walls made | 245 | 627 |
| Sides that code moved to the drawn edge | 147 of 171, half of them by less than 0.10 squares | 281 of 283, half by less than 0.07 |
| Rooms that can be reached with all doors open | **25 of 25** | 50 of 61 |
| Reached outside the rooms | 0.06% (the thickness of the lines) | 0.11% |

- **First map:** drawn over the map, the walls lie on the edges of the rooms. A wall by the one slanting door is a little off. With all doors shut there are 10 separate parts. One door parts nothing, which is right: there is another way round.
- **Second map:** both secret doors that were known from before were found and put in the right walls. At least two of its plans are drawn apart from the rest, so not every room can be reached; whether that explains all 11 was not checked. The last version of its walls was tested by code only, not looked at.
- **Not tried:** caves, maps with buildings in the open, and Foundry itself.

### What building it would need

- **The reaching test has to know plans that are drawn apart**, or it would refuse good maps. The model could name the plan that each room is on.
- **Locked doors:** a map seldom shows them. Which doors are locked is mostly in the text, so the DM has to lock them in play.
- **Secret doors must not be sent as such.** Foundry sends every wall, with its kind, to each player's browser. So the scene gets a plain wall there, the service keeps the place, and the DM has it made a door once it is found.
- **Things in a room** (pillars, large objects) get no walls. They do not block sight.
- **One answer serves all versions of a map**, moved by how much each copy was cut.

### Cost

Measured, with `claude-opus-5-6`, one ask of five images for each map:

| | Input tokens | Output tokens | Time |
|---|---|---|---|
| First map | 12,765 | 6,081 | 63 s |
| Second map | 13,045 | 13,361 | 114 s |

The estimate before was 14,300 input for each, and 4,000 and 2,000 output. The output was well over it, most of all on the second map, which was estimated for its doors only but gave all its rooms. The output grows with the number of rooms. No answer was refused and no ask was repeated.

Of the 83 maps that can be shown, 67 have squares of at most 20 feet. They are 43 different maps, and 32 of these have a word for an inside in their description (counted by code, so rough).

| Worked out for | Input tokens | Output tokens |
|---|---|---|
| 32 maps with an inside | about 410,000 | about 310,000 (190,000 to 430,000) |
| All 43 | about 560,000 | about 420,000 (260,000 to 570,000) |

Answers that are refused or have to be repeated come on top. The two answers of the trial are kept in `data/phase8/walls/` and need not be paid for again.

### Run over all maps (2026-12-30)

*The code for this was taken out on 2027-01-01, as the user now draws the walls ([phase-8-maps.md](../phase-8-maps.md)).*

Built and run with `adventure:maps --walls`, with `claude-opus-5-6`. 43 maps were asked about, in two runs of 8 and 35, besides the two of the trial.

| | Input tokens, all told | Output tokens |
|---|---|---|
| First 8 | 139,543 | 60,269 |
| Other 35 | 327,774 | 122,217 |
| **All 43** | **467,317** | **182,486** |
| Estimate before | 559,000 | 430,000 |

- **The first check was too strict.** It wanted 90% of the rooms to be reachable and refused 6 of 7 good maps: a drawing has gates, bridges, floors with one number and doors that the model misses. Now the DM is told of ways that the map does not show, and only a map with most of its rooms closed off fails.
- **Whether the rooms lie where they are drawn can be measured.** Outlines that are right meet a drawn edge along 85 to 100% of their length on nine maps. The same outlines moved or scaled meet one along 10 to 56%. The limit is 70%. A drawn grid with thick lines can hide a wrong answer.
- **A model's outlines are good on built rooms and most caves.** On one ragged cave, drawn at only 22 pixels a square, they cut across the floor, though they passed the check. So the results are worth a look by eye.
- **Result:** 40 of the 83 maps that can be shown have walls and doors. 18 of them have ways that only the DM is told of. 4 are open places with houses seen from the roof and fail the check, 2 have no use for walls, and the ragged cave has its walls turned off by hand.
- **Looked at by the build session** as overlays of the painted copies: every new map once, at about 650 pixels, and one larger. Small faults can have been missed. One outdoor map (four versions) has a wall over open ground near an edge, because its outline stops there.
- **Not tried yet:** any of it in Foundry.

## Trial of large scenes (step 6b)

Run with `spikes/phase8/large-scene.ts` in Foundry 13.351 with `dnd5e` 5.2.5, on a Ryzen 7 2700X with a GTX 1660 Ti. Each scene has squares of 50 pixels, 200 walls and a made-up picture of 4000 pixels on its long side. The times are from one run, so the smaller differences say nothing.

| Squares | Made and drawn for the DM | Ready for the player | Drawn once more | Sight worked out | Middle and slowest frame while panning |
|---|---|---|---|---|---|
| 100 x 100, first | 755 ms | 940 ms | 180 ms | 0.6 ms | 16.7 and 20.6 ms |
| 230 x 300 | 511 ms | 2,097 ms | 136 ms | 0.5 ms | 16.7 and 24.7 ms |
| 320 x 320 | 515 ms | 895 ms | 155 ms | 0.4 ms | 16.7 and 19.1 ms |
| 100 x 100, again | 468 ms | 2,473 ms | 167 ms | 0.5 ms | 16.6 and 18.7 ms |

A scene of 320 squares on a side is as quick as one of 100, so the limit went from 200 to 320 and no further. Nothing larger was tried, nor a slower PC.
