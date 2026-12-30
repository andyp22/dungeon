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
