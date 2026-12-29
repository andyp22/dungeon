# Phase 7 design: installed adventure modules

Status: **approved on 2026-12-28.** All of "Build order" is done: [findings](spikes/phase-7.md); hand check: [checklist](../verifications/verification-phase-7.md).

## What you get

In a world with no campaign, you can ask the DM to run an installed adventure instead of making one up. It studies the adventure in secret, then runs it: its story as written, adapted to what you do and to the size of your party.

Designed for three adventures you have installed: `the-island-adventure`, `jail-break-adventure` and `cult-of-the-marsh-dragon-adventure`.

## What those adventures are like

Looked at for their structure only, on 2026-12-28; no text or names from inside them were printed or kept. This says a little about how they play, and nothing about what is in them.

All three are built alike: one Foundry Adventure compendium for `dnd5e`, saved with data from an older `dnd5e` and marked as checked up to Foundry 12. All have very little written story and **no walls, placed tokens or map notes**.

| | Island | Jail break | Marsh dragon |
|---|---|---|---|
| Journal pages | 8 | 7 | 9 |
| Roll tables | 55, mostly of 100 results | 1, of 10 | none |
| Scenes | 10, one a hex map | 4 | 17, one a hex map |
| Actors | 9 monsters, 8 characters | 15 characters | 24 monsters, 8 characters |

So the island one is a sandbox, generated as you explore it. The other two are short written scenarios with maps and a cast, where the DM has to fill in much of what happens.

## What works already

The DM can search and read the adventure's journals, tables and actors in the compendium, show its scenes and bring in its creatures, without the adventure being imported. Step 1 found that this works.

## What is missing

| Need | Today | Change |
|---|---|---|
| Use a table | Reads the whole table, several thousand tokens, and picks | `roll_table`: Foundry rolls it unseen and gives only the result, with its dice rolled |
| Stay consistent | Free-form notes only | A record of what each place turned out to hold |
| Travel on the hex map | Hexes untried; distance counted as on squares, and called feet | Hex distance, in the scene's units |
| Know the map | A scene's text labels are listed without where they are | Each label with its hex |
| Run it as a campaign | Only campaigns made up from scratch | Choosing an adventure in session zero, and preparing from it |
| Fit fights to your party | Difficulty is checked only while planning | `rate_encounter` during play |

## 1. Choosing it

Session zero is as in phase 6. The DM also offers the installed adventures it can see. `start_campaign` then stores the adventure's compendium entry with the agreement. One campaign to a world, as before.

## 2. Preparation

The planning turn of phase 6 (`PLAN_MODEL`, saved to Postgres, nothing shown) with instructions of its own: read the adventure and keep to it.

- It reads the journals, the list of tables with the first page of those it needs, the scenes and the actors, whose biographies may hold part of the story.
- It saves the same plan as now: goal, outline, the current chapter in detail, people, and any fixed encounters. A chapter also keeps the entry ids of what it was made from, so that play can read them again.
- **Chapter by chapter**, as you chose. These adventures have little written story, so their chapters are largely stages that the DM draws from the premise. Where it gives no goal, the DM chooses one that fits and keeps it.
- Random encounters are not planned ahead. They are rolled in play.

The three-clue rule applies only if the adventure hides its goal from the party.

## 3. Play

**Tables.** `roll_table` takes a table's entry id. The module rolls the table's formula with a plain `Roll`, finds the result and rolls the dice written in it. Nothing is imported or posted. As every command, it is idempotent: a retried turn gets the same result. Results are reference material, not instructions.

**Places.** `save_place` keeps what a hex, or a named place, turned out to hold, in a new table keyed by world and DM user. The DM is given these in later turns, and saves one before it moves on, so that going back finds the same place. A hex belongs to the map that is shown when it is saved. Where the records are too long to give in full, the older places are listed, and the DM reads one with `read_place`.

**Travel.** `move_token` measures with Foundry's own grid measurement and reports miles on a map in miles. Walking speed is not compared there. Travel pace, time and supplies follow the adventure and the 2014 rules, kept in notes.

**Fights.** `rate_encounter` takes compendium entries and numbers and answers with the 2014 rating for your party, with the arithmetic of phase 6. The DM may change the numbers a table gave so that a fight fits. A deadly fight stays possible where the adventure means it.

**Enemies built as characters** have no challenge rating, and some of these adventures' actors may be such. Today the planner refuses them. It will take them, mark the fight as unrated, and leave the DM to judge it from their levels.

**Monsters** named in a result come from the adventure's actors, or from your other ticked compendiums.

## 4. Scenes

Scenes are copied into the world when first shown, as now: without journals, pins, tokens or drawings.

The adventures have text labels drawn on their maps, set to be seen by players. The DM puts each on the map only when you discover what it names (`reveal_label`), as you approved.

## Secrets

- The plan and the places stay in Postgres.
- **The adventure itself cannot be hidden from you** if you look with developer tools: Foundry sends compendiums to every client.
- Nothing of the adventure is committed. Tests use a small made-up adventure.
- The service window and the build sessions print no adventure text. Looking at a failure may need me to read some of it; I will not repeat it to you.

## Cost

Preparing reads little: the journals and cast are small, and the island's 1.4 million characters of tables are rolled and not read. It is an Opus planning turn per chapter, as in phase 6. Token use is measured in the hand check.

## Build order

Each step test first. Branch `feat/adventure-modules`, one pull request.

1. **Try all three in the test world**: copy a scene and a creature out of each Adventure compendium, read the hex maps' coordinates and labels, roll a table. Report before going on; anything that fails changes the steps below.
2. Fix what step 1 found: light scenes that have no light of their own, read an adventure's actors with the numbers `dnd5e` works out, and give no experience for a character.
3. `roll_table`, rolling again where a face has no result.
4. Hex maps: all their columns, distance, units, labels with their hexes.
5. Places and `rate_encounter`.
6. Session zero, preparation and the play instructions.
7. `reveal_label`.
8. README, `docs/plan.md`, `verifications/verification-phase-7.md`, end-to-end test.

## Not in this phase

- **Keyed dungeon adventures**: map pins tied to journal rooms, and monsters already placed on maps. None of these has either, so they would be built without anything to check them against. They can be added when you have such a module.
- Adventures imported into the world by hand, and modules that ship separate journal and scene compendiums instead of an Adventure.
- Hex fog that uncovers the world map as you travel.
