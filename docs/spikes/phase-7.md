# Phase 7, step 1: installed adventures in the test world

Run on 2026-12-28 with Foundry 13.351 and `dnd5e` 5.2.5, on the disposable world, against `the-island-adventure`, `jail-break-adventure` and `cult-of-the-marsh-dragon-adventure`. Code: [spikes/phase7](../../spikes/phase7/probe.ts). No names or text of the adventures were printed.

**Verdict: the existing commands work with all three. Nothing blocks the design; five things need fixing.**

## What works

| Tried | Result |
|---|---|
| `activate_scene` from the Adventure compendium | All 31 scenes copied, every picture found, no page errors |
| `read_compendium` | All 24 journal pages, all actors and a table |
| `spawn` and `create_companion` | Monsters and character-built actors, on a map and without |
| Hex map coordinates | Every hex goes to a point and back. All labels lie on the map |
| Table formulas | All 56 are valid |

## What needs fixing

1. **Most scenes are dark.** 25 of the 31 have token vision on, no global light and no lights, as their authors left them. A player would see nothing past darkvision. Proposed: a copied scene with none of the three is lit.
2. **Monsters give no experience value.** Actors inside an Adventure compendium have a challenge rating but no `details.xp.value`, so the planner would refuse all 33 monsters as "not a monster with a challenge rating". An imported one has it. Fix: work it out from the rating, as `dnd5e` does.
3. **Part of the hex map cannot be reached.** The module counts columns as picture width over grid size: 40 on a hex map that has 46. `move_token` and `spawn` treat the last six as off the map.
4. **Tables have a face without a row.** In 46 of the 55 island tables one face of the die has no result. `roll_table` must roll again.
5. **A character's experience points are reported as its worth.** `read_compendium` gives `xp` for a character-built actor, which is what it has earned.

## Notes

- Dice in table results are written `[[1d4]]`, with 14 results of another form and 2 that Foundry does not accept. Those are left as written.
- A table of the island adventure can run to 81 pages of `read_compendium`, so rolling it in the module is needed, not only cheaper.
- A copied scene has none of the text labels, as intended. There are 12 on the island's hex map and 23 on the marsh dragon's.
- A copied scene keeps the adventure's folder id, which the world does not have. No harm was seen.
- Distance on the hex map matched Foundry's measurement for the one move tried. The module counts as on squares, which is not right for every hex path, so the design's change stands.
- Not tried: what a player sees on screen.

## After the step 2 fixes

Checked on 2026-12-29 with the same probe.

- Finding 2 was only part of it. Actors inside an Adventure are Foundry's plain `BaseActor`, so nothing `dnd5e` works out was there: **no armour class, saves or attack bonuses either**, and the DM's stat block showed them as unknown. The module now builds a `dnd5e` actor in memory from the same data, which has all of them and saves nothing. All 33 monsters are now read with an experience value.
- No copied scene is dark now, and no character is read with an experience value.

## Rolling the tables (step 3)

`roll_table` was run five times on every table of the island and jail break adventures on 2026-12-29: 280 rolls, none failed or came back empty, and no dice were left unrolled. The longest result was 1,043 characters.

## Hex maps (step 4)

Checked on 2026-12-29 on the island's and the marsh dragon's hex maps. Both have 46 columns and 51 rows, and the far corner can be reached. A move of 3 across and 2 down is 9 miles, as Foundry measures it. The labels reach the DM with their hexes, all on the map: 12 and 20. (The 23 above counted drawings, of which 3 have no text.)

## Finding an adventure (step 6)

Checked on 2026-12-29: a search of type `Adventure` finds all three, and each is read as an `Adventure`. The island's list of what it holds is 2 pages long.

## Revealing labels (step 7)

Checked on 2026-12-29 on the island's and the marsh dragon's hex maps, with the same probe. All 12 and 20 labels were drawn with `reveal_label`, one of each a second time without adding anything, with no page errors. A player's client has them all and shows them. They are drawn above the fog of war, as the adventures made them, so a revealed label is seen even where no character can see the map.

## Table links (after the verifier)

No table of the three adventures has a result that links to another entry, so whether `roll_table` can follow one inside an Adventure was not tried.
