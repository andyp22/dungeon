# Phase 8: checking adventures from PDFs by hand

Phase 8 is done for now, with parts left for later. This list covers only the maps of an imported book: their walls and doors (step 6a), their scale and what they are for (steps 1 to 4 of phase-8-maps.md). The rest is added when it is built.

**First check, 2026-12-30:** section 1 passed on a map with walls. Another map of the book had the wrong scale and no walls. The cause is known and maps are to be gone through later ([phase-8.md](../docs/phase-8.md), step 6b).

Nothing here names a place or a person of the adventure. Do not open the files in `data/adventures`, `data/phase8` or `reference`, and do not expand Claude's image outputs: they are spoilers.

Never sign in to Foundry as the DM user, and do not look at the maps with your Game Master user: it sees all of a map.

**What costs what:** what you say in chat costs tokens on `GM_MODEL`, and planning costs more, on `PLAN_MODEL`. No step costs OpenArt credits.

## Setup

- [x] With Foundry closed, run `npm run db:up` (Docker Desktop must be running), then `npm run db:migrate`. It should end without an error.
- [x] Run `npm run module:install -- E:/Foundry/UserData`. This is needed: the module and the service speak a newer protocol.
- [x] Start Foundry and launch a **new** `dnd5e` world: a world holds one campaign. Make the DM user and your Player user, and enable the module as usual.
- [x] Make your character, owned by your Player user. Run `npm start` and join as your Player user.
- [x] Type "What shall we play?" and choose the book adventure you imported. Say yes when the DM has summed up, and wait for the planning.

## 1. A map with walls

Do these as your Player user.

- [x] Play until the DM shows a map of an inside: a building, a cave or a dungeon. If you do not want to wait for one, ask as a private note: `/w [Dungeon Master] For a test, show me a map of an inside that we would reach early. Tell me nothing about it.`
- [x] You should see only what your character could see from where they stand. The rest is dark.
- [x] Walk along a wall and into it. Your token should stop, and the wall should be where it is drawn, give or take a quarter of a square.
- [x] Open a door that you can see by clicking on it. You should then see into the next room and be able to walk in.
- [x] Close the door again. The room behind it should be out of sight.
- [x] The party should not have been put inside rock, or in a room by itself with no way out.

## 2. Ways that look shut

- [ ] If you come to a gate, stair or opening that is drawn but stops you, say that you go through. The DM should open it or tell you why not. It should not need to be told how the map works.
- [ ] The DM should never say by itself that a wall hides something, or that "the map" shows or does not show a way.

## 3. Secret doors

- [ ] When you search a place, the DM should ask for a roll or decide by your passive Perception. If you find a secret door, an ordinary door should appear in the wall and open when you click on it.
- [ ] Before you find one, nothing in the wall should give it away: no gap, niche or odd piece of wall.
- [ ] Reload the browser after a secret door was found. The door should still be there, once.

## 4. Fights on such a map

- [ ] Monsters behind a closed door should stay out of your sight.
- [ ] When the DM moves a token, it should go around walls and not through them.

## 5. A map without walls

- [ ] Open country has no walls, nor have villages, unless somebody said by hand that their buildings are solid. All of such a map should be in sight, as before.

## 6. The scale of the maps, and maps to look at

Added with steps 1 to 4 of [phase-8-maps.md](../docs/phase-8-maps.md). Before you begin, close Foundry and run `npm run module:install -- E:/Foundry/UserData` again, as the module and the service speak a newer protocol. Then set `GM_PROVIDER=fake` in the terminal and run `npm run adventure:maps -- <folder>` with the folder of the adventure: it asks the model nothing. Let it run to its end, without `--images-only`: until then the DM is not offered maps that an earlier version stored, and after a run that was stopped some can still have their old scale. Close that terminal afterwards, start Foundry and run `npm start` in a new one. A new world is best. In one where the DM has shown maps of the book before, first delete those scenes as Game Master (right-click the scene in the sidebar, Delete): they keep the scale they were made with, which may have been guessed, and the DM can still show them by name. They are called `Map` and six letters or digits.

- [ ] The end of that run may say `Held back:` with numbers. Those maps are not shown until somebody gives their squares: no scale is guessed any more, so there can be more of them than before. Note the numbers.
- [ ] For lines that only code found it also says what it measured, such as `number 12: "grid": {...}`. Whoever checks the maps looks whether those are the squares of that map, and if so copies that part into `data/adventure-corrections.json` ("Correcting a map by hand" in the README) and runs the command again. The map should then no longer be held back. The picture can hold spoilers: leave this step out if you do not want to see it.
- [ ] Ask for a map of an inside as in section 1. A door should be about one square wide and your token should fit into a corridor, also if the squares drawn on the map are larger than those of Foundry.
- [ ] Measure with the ruler along one side of a drawn square. It should give what the map says a square is (5, 10, 15 or 20 feet).
- [ ] Ask as a private note: `/w [Dungeon Master] For a test, show me the map of the region that players may see.` You should see all of it, without a grid of Foundry over it and with no token on it.
- [ ] While that map is shown, ask the DM to put your character on it. It should not do that, and should tell you why or take another map.
- [ ] While it is shown, start a fight that needs no map, such as with one bandit on the road. The DM should be able to run it, with nobody on the picture.
- [ ] Buildings are solid only on maps for which somebody wrote `"walls": "solid"` in the file with corrections. If the DM shows one of those, a village or a castle from above, its buildings should stop your token and your sight like solid blocks. There should be no door in them to click on.
- [ ] Say that you go into one of those buildings. The DM should show another map for the inside, or play it without a map.

## 7. Going through the maps, round by round

The maps are checked in rounds in a Foundry world of their own, first by the build session and then by you, so that no broken one turns up in play. You see maps before their time there, but no names and nothing of the story. No step costs tokens, and the service is not needed.

**Round 1: maps 34, 7, 27, 33, 23, 22, 5, 12, 18 and 1.** Found by the build session: 34 has no walls yet and is blurred when you zoom in, as the picture is small. On 5 the character begins on the edge of the large dark shape, which has no walls.

- [x] Before you open the world of round 1: it has no passwords, and Foundry can ask your router to open its port to the internet. Start Foundry and stay on the setup screen. Open Configure Settings (the cogs), switch off UPnP, save, and let Foundry restart. You can switch it on again afterwards. If you forward the port in your router by hand, stop that for as long as this world is open.
- [x] Open the world "Maps to check (disposable)". Join as Checker, without a password, and press the space bar if the game is paused. Click on a scene at the top, "Map 34" and so on, and then on the character "Tester" to see what it sees.
- [x] On every map: does Tester have a sensible size next to doors, beds, tables and houses?
- [x] Do the squares of Foundry lie on those drawn on the map, in the middle and near the edges? Up to half a square off near an edge is known.
- [x] Walk along walls, into rooms and round the houses. Do walls stop you where they are drawn, and are there no walls where there should be none?
- [x] Click on the doors. Do they open, and can you walk through?
- [x] Is anything readable or drawn that only the DM should see, such as numbers of rooms or a letter on a wall?
- [x] On 27 and 33 the houses are solid. That is meant.
- [x] Some ways that are drawn may be shut: the DM knows of those and opens them in play. Note them only if you would never have thought of going through there, or if most of a map is cut off.
- [x] Say for each map "good", or its number and what is wrong and where, such as "23, door left below does not open". A map that is wrong is held back until it is right.

When you are done, close Foundry. The next round takes the place of this world. `npm run maps:review -- --remove` takes it away for good.

### Feedback
- Map 34: It is the correct scale but the image becomes blurry and unrecognizable. Not sure this map was meant to be used for moving around on.
- Map 7: Good
- Map 27: Buildings that you can't enter should be visible through the walls by using terrain walls. Wall placement is good.
- Map 33: Buildings that you can't enter should be visible through the walls by using terrain walls. Wall placement is good.
- Map 23: Inside the building walls were placed correctly but like 27, some things should be visible through the walls and one area in the top left of the map had a ladder going up to it but was completely blocked
- Map 22: The scake was correct but the walls needed work. There were some areas that looked like they should have been accessible but weren't, some pillars could be walked through and like a couple other maps there were things that should have been visible even if they weren't accessible. The map grid that was part of the image was visible and was 4 times bigger than the grid squares.
- Map 5: Buildings that you can't enter should be visible through the walls by using terrain walls. Wall placement is mostly good.
- Map 12: There should have been a secret door leading back to caves that wasn't placed. Hallway walls were good. Scale was good.
- Map 18: Good
- Map 1: Good

## Not expected to work

- Pillars and large things in a room do not block sight.
- Most doors that the book calls locked are not locked on the map until the DM thinks of it.
- A map that was shown before it had walls gets a new scene when the DM shows it again. The old one stays as it was.

## If something goes wrong

Note the section and step, what you did and what happened, and copy the output of the `npm start` window. Check it for secrets before you pass it on. A screenshot of what your Player user sees is safe to send; one of the Game Master's view may hold spoilers for you.
