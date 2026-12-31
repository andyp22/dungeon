# Phase 8, step 6b: making a book's maps right to play on

*Approved by the user on 2026-12-30, with the decisions below. Steps 1 to 4 are built. The maps are gone through in rounds with `npm run maps:review`; round 1 is with the user. Steps 5 and 6 are open, and so is the record of step 7.*

Goal: every map that the DM puts on the table has the right scale, has walls where something blocks the way or the view, or is plainly shown as a picture only. A new book gets there with as little work by hand as possible.

Maps are named here by their number in the database, so that nothing is given away.

## What is wrong

Looked at on 2026-12-30: 64 of the 83 maps that can be shown, with their squares drawn over them: 40 whole, the others only as a cut-out of seven squares. Of the maps without walls, five were left out that are versions of others. No model was asked.

| Fault | Maps | Cause |
|---|---|---|
| Characters are drawn 2 or 4 times too large | 12: eleven with squares of 10 feet, one with 20 | A drawn square becomes one square in Foundry, and a character fills one square. Distances are right, but a person is as wide as 10 or 20 feet. This includes maps that have good walls |
| The squares are far off | 1: number 34, the first map of the hand check | Its squares are about 10.5 pixels wide, and code looks for 17 or more. It guessed 72, so everything on the map is about 7 times too small. It has squares of 10 feet as well |
| Regions, towns and landmarks are used like battle maps | 15: 7 without a known scale, 8 with squares of 50 feet | Nothing tells a map to look at from a map to play on |
| Buildings seen from the roof have no walls | 6 | The model's outlines are there for 4 of them, but the check wants rooms that can be reached. The other 2 are versions of the same places, for which the model said that walls make no sense |
| Never asked about walls, but needs them | About 12 pictures: a hall and three ships, and the versions of four grounds with a castle or building at the edge | Their descriptions have no word for an inside |
| Cannot be shown at all, though made for play | 4: numbers 300, 308, 357, 378 | Marks for the DM were still found after three checks. Number 300 is probably the printed, three times sharper picture of number 34 |

**What is right:** where squares were measured or given by hand, they lie on the drawn lines in every cut-out where lines can be seen. A few cut-outs showed none. The maps that are left without walls and are not in the table are open ground.

## What is built

Each step test first, on made-up maps. Steps 1 to 4 ask the model nothing.

1. **Characters in the right size.** On a map for play a Foundry square is always 5 feet: a drawn square of 10 feet becomes 2 by 2, one of 20 feet 4 by 4. Walls, doors, hidden ways and the place to begin move along. The largest map then has about 300 squares on a side, and the limit is 200. So first a trial in the test world: does Foundry stay quick with a scene that large? If not, those few maps keep their squares and the characters are made smaller.
2. **Maps to look at.** Each map is for play or a picture. A picture is a map with squares of more than 20 feet, or without drawn squares and with no known scale. It is shown without a grid; no characters or monsters are put on it, and no fight starts there. The DM is told so and takes another map, or draws one, when it comes to a fight.
3. **No guessed scale.** If a map has squares drawn on it that code cannot measure, it is held back, and the command says how many those are. Code also learns to measure squares down to 8 pixels. That is close to the pattern of JPEG blocks, which misled it before, so in doubt it still says that it does not know.
4. **Buildings as solid blocks.** A building seen from its roof gets walls all round and no inside. The stored answers are used again, so the 4 maps cost nothing. Versions of the same place share an answer even if one was said to have no inside, when code can tell that they are the same.
5. **Ask about what blocks the way outdoors.** The question to the model gets a second part: solid things such as buildings seen from above, castle walls and hedges, with their gates. It is asked for maps for play whose description names one, and for those I pick by number.
6. **The four maps that cannot be shown.** What is left on them is looked at and painted over by hand in the corrections file. Then each has to pass its check again.
7. **A record of what was looked at.** `adventure:maps --review` says for each map, by number only: for play or a picture, its scale and how it is known, walls or why not, and whether the build session and the user have looked at it since it last changed. The corrections file can also say `"use": "play"`, `"picture"` or `"never"`.

Then the maps are gone through in rounds of about ten, those of the early chapters first. Each is opened in the test world with a character and looked at by the build session: size, squares, walls, doors. What is wrong is put right in code if it is likely in another book as well, and else in the corrections file. After each round the user gets the same maps in a test world, under their numbers, with a short list of what to check. A map that either finds broken is held back until it is right.

Order: 1 to 4 in one go, as they put right most of the maps at no cost. Then a hand check, then 5 to 7 and the rounds.

## Cost

| | Input tokens | Output tokens |
|---|---|---|
| Steps 1 to 4, 7 | none | none |
| Step 5: up to 14 asks, by the average of the 43 before (10,900 in, 4,200 out) | about 150,000 | about 60,000 |
| Step 6: 4 to 12 checks of five images | about 20,000 to 80,000 | under 10,000 |

Shown again with the exact number, and asked for, before each run. No OpenArt credits. Looking at the maps uses the tokens of the build session, not those of the DM's model.

## Decided by the user (2026-12-30)

1. **Who looks at the maps:** the build session first, in a test world. Then the user looks at every map as well, before it is needed in play: no broken map is to turn up in the middle of a session. The user accepts seeing the maps for that. What they are called and what happens there is still not told.
2. **The DM never shows a map whose scale is a guess.** It is held back until the scale is known.
3. **A model does not give the size of the squares.** Where code cannot measure it, the build session works it out from the picture, and asks the user to take a look when in doubt. It then goes into the corrections file.
4. **Buildings seen from the roof are solid.** The DM shows another map for the inside.

## Not in this step

- Sheets with several floors or a side view stay one scene. Where there are walls, the other floors are dark until somebody is there. Cutting them apart is possible later, as the model already said which room is on which plan.
- Sharper pictures. Number 34 stays coarse unless number 300 can take its place.
- Walls round trees, rocks and furniture.
- Scenes already made in a world. The DM gets a new one the next time it shows the map.

## Done when

- No map for play has a guessed scale, and a character is 5 feet wide on all of them.
- Every map for play has walls, or is noted as open ground or as failed with its reason.
- All maps were looked at in the test world by the build session and by the user, among them at least one with squares of 10 feet and one with solid buildings.
- `README.md` and `verifications/verification-phase-8.md` are up to date.
