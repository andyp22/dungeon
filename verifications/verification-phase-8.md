# Phase 8: checking adventures from PDFs by hand

Phase 8 is done for now, with parts left for later. This list covers only the maps of an imported book: their walls and doors, their scale, and preparing them yourself in Foundry (phase-8-maps.md). **Sections 1 to 4 now need a map that you prepared, so do section 7 first.** What is ticked there was checked with walls that the service made; since 2027-01-01 it makes none, and only your own walls are used. The rest is added when it is built.

**First check, 2026-12-30:** section 1 passed on a map with walls. Another map of the book had the wrong scale and no walls. The cause is known and maps are to be gone through later ([phase-8.md](../docs/phase-8.md), step 6b).

Nothing here names a place or a person of the adventure. Do not open the files in `data/adventures`, `data/phase8` or `reference`, and do not expand Claude's image outputs: they are spoilers.

Never sign in to Foundry as the DM user, and do not look at the maps with your Game Master user: it sees all of a map. Section 7 is the exception, for the map that you prepare.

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

## 2. Without the walls that the service made

The service made walls for these maps until 2027-01-01. That is taken out, so check that nothing else went with it.

- [ ] `npm run adventure:maps -- <folder> --walls` should only print how the command is used, and `--walls` should not be in that text.
- [x] With `GM_PROVIDER=fake` set in the terminal, run `npm run adventure:maps -- <folder>`. It should take `data/adventure-corrections.json` as it is, also where it still says `walls`, say nothing of walls, and show at least as many maps as before. Pictures that still wait for a look fail on purpose.
- [ ] `npm run maps:collect -- "<name of the adventure>"` should take your prepared maps as before.
- [ ] Ask the DM for a map that you prepared. Your walls, doors and lights should be there, and the DM should still know in which room you are.
- [ ] The DM should never say by itself that a wall hides something.

## 3. Secret doors

- [ ] When you search a place, the DM should ask for a roll or decide by your passive Perception. If you find a secret door, an ordinary door should appear in the wall and open when you click on it.
- [ ] Before you find one, nothing in the wall should give it away: no gap, niche or odd piece of wall.
- [ ] Reload the browser after a secret door was found. The door should still be there, once.

## 4. Fights on such a map

- [ ] Monsters behind a closed door should stay out of your sight.
- [ ] When the DM moves a token, it should go around walls and not through them.

## 5. A map without walls

- [ ] A map of the book that you did not prepare has no walls. All of it should be in sight, as a picture without a grid, and the DM should put nobody on it.

## 6. The scale of the maps, and maps to look at

Added with steps 1 to 4 of [phase-8-maps.md](../docs/phase-8-maps.md). Before you begin, close Foundry and run `npm run module:install -- E:/Foundry/UserData` again, as the module and the service speak a newer protocol. Then set `GM_PROVIDER=fake` in the terminal and run `npm run adventure:maps -- <folder>` with the folder of the adventure: it asks the model nothing. Let it run to its end, without `--images-only`: until then the DM is not offered maps that an earlier version stored, and after a run that was stopped some can still have their old scale. Close that terminal afterwards, start Foundry and run `npm start` in a new one. A new world is best. In one where the DM has shown maps of the book before, first delete those scenes as Game Master (right-click the scene in the sidebar, Delete): they keep the scale they were made with, which may have been guessed, and the DM can still show them by name. They are called `Map` and six letters or digits.

- [ ] The end of that run may say `Held back:` with numbers. Those maps are not shown until somebody gives their squares: no scale is guessed any more, so there can be more of them than before. Note the numbers.
- [ ] For lines that only code found it also says what it measured, such as `number 12: "grid": {...}`. Whoever checks the maps looks whether those are the squares of that map, and if so copies that part into `data/adventure-corrections.json` ("Correcting a map by hand" in the README) and runs the command again. The map should then no longer be held back. The picture can hold spoilers: leave this step out if you do not want to see it.
- [ ] On a map that you prepared (section 7), a door should be about one square wide and your token should fit into a corridor, also if the squares drawn on the map are larger than those of Foundry.
- [ ] Measure with the ruler along one side of a drawn square. It should give what the map says a square is (5, 10, 15 or 20 feet).
- [ ] Ask as a private note: `/w [Dungeon Master] For a test, show me the map of the region that players may see.` You should see all of it, without a grid of Foundry over it and with no token on it.
- [ ] While that map is shown, ask the DM to put your character on it. It should not do that, and should tell you why or take another map.
- [ ] While it is shown, start a fight that needs no map, such as with one bandit on the road. The DM should be able to run it, with nobody on the picture.

## 7. A map that you prepare yourself

This takes the place of the rounds of checking maps with walls that the service made. Only a map that you prepared is played on. The guide "Preparing the maps of a book" in the [README](../README.md) says each step in full: what to click, what the labels and names mean, and what each message means.

The original of a map has its numbers and secret doors on it. **Some originals also have monsters or notes written on them.** You see nothing of it until you press key 1: do that only if you accept it. Map 12 has none. Nothing else of the story is shown. This costs no tokens until you play.

Before you begin, close Foundry, set `FOUNDRY_APP_PATH` in `.env` (the folder Foundry is installed in), and run `npm run db:up`, `npm run db:migrate`, `npm run browser:install` and `npm run module:install -- E:/Foundry/UserData`.

**Prepare it**

- [ ] Run `npm run maps:prepare -- "<name of the adventure>" --maps=12`. The first run can take some ten minutes for a large book. It should end with "1 new scene", or say that map 12 is already there. It should print no name of a place or person, and no password, only where that is.
- [ ] Start Foundry, open the world "Book maps to prepare" and sign in as Mapmaker with the password from `data/prepared-maps/sign-in.json`. View the scene "Map 12". The squares of Foundry should lie on those that are drawn.
- [ ] Map 12 has no original with numbers, and the command says so. Take the numbers from the text of the book, or use words as labels. Press key 1 on it: Foundry should say that this map has no original.
- [ ] On a map that has one, nothing of it should be seen when you open the scene, nor in the small picture in the list of scenes. Press key 1: the original should show through, with numbers that you can read, and fit the clean picture at every edge. If the command said "looks like the same map", look at that closely. Press key 1 again: it should be gone. Show it, view another scene and come back: it should be hidden again.

**Draw, label and name it**

- [ ] Draw the walls, doors and lights, and at least one secret door if the map has one. Terrain Walls as a closed ring are for what is seen from outside but not past, such as a building or a pillar.
- [ ] Put a label into every room, `-` into corridors, and `start` where the party arrives. Letters that mark a thing inside a room, such as a lever or a statue, need none.
- [ ] If the book has one number in several places of the map, write it in each. When you collect, the map should be taken, with the remark that this room is in so many places. They are one room for the DM.
- [ ] Mark one or two places with Region Controls, such as `2A Tables`, and one with a note. If the map has stairs to another floor, name the region there like `2A Stairs to 2C`, with the labels of your own rooms. Leave one region with the name that Foundry gave it.
- [ ] Add two tiles with pictures that come with Foundry, such as `icons/svg/barrel.svg`, and hide one of them. Add a sound with a radius that reaches into a room, and another that you switch off with a right-click.
- [ ] Add the pages to the name of the scene, such as `Map 12 p71-79`, or `ready` if the book has no text on it. Then close Foundry.

**Collect it**

- [ ] Run `npm run maps:collect -- "<name of the adventure>"`. It should say "Map 12: taken" with the number of rooms that you labelled, or what is wrong, by number, label or square only. Is each message clear enough to know what to do? If not, note it.
- [ ] It should say that one region without a name was not taken, and nothing of the others. If you take the label `start` away and name a region `Main entrance`, it should say that the party arrives there. That also holds if it lies outside on the ground before a door. If it is smaller than 4 squares there and touches the door, it should say that the party arrives behind that door.
- [ ] It should say that 1 tile is not taken, as it is hidden, and that 1 sound is not taken, as it is switched off. It should name no file.
- [ ] With labels such as `2A` and `2B`, it should name only numbers that go with these, such as 2C, and none that another map you prepared has.
- [ ] Put right what it says, and run it again until the map is taken. In Foundry, everything should still be as you drew it.
- [ ] There should be a file `data/prepared-maps/map-12.json`, the backup of your work.
- [ ] Run `npm run maps:prepare` for map 12 again. It should say that it is already there, and change nothing in it.

**See it as a player**

- [ ] With Foundry closed, run `npm run maps:review -- "<name of the adventure>" --maps=12`. Then open the world "Maps to check (disposable)" and join as Checker, with the password that the command printed. Press the space bar if the game is paused. Join as Player in a private window.
- [ ] As Player, walk Tester along the walls and through the doors. Walls and lights should be where you drew them, and doors should open.
- [ ] The tile that you did not hide should lie where you put it, and the other should be nowhere. Near the sound you should hear it, and not the one that you switched off. Click into the page first: browsers play nothing before that.
- [ ] Go to the place of the secret door as Player. It should be plain wall: no icon, no gap, and no light or sight through it.
- [ ] Close Foundry. `npm run maps:review -- --remove` takes that world away. Your own world with the prepared maps should still be there.

**Play a short game on it**

- [ ] Start Foundry with the world in which you play the book, run `npm start` and join as your Player user. Ask as a private note: `/w [Dungeon Master] For a test, take us to the place of map 12 and show me its map.` If the DM does not know which that is, name the place in your own words.
- [ ] The party should stand where you put `start`, and you should see only what your character could see.
- [ ] Your tile and your sound should be there too.
- [ ] Walk into a room and ask what you see. The DM should describe that very room as the book has it, and should know which one you are in without being told.
- [ ] Go into another room and do the same. Those who are in the room should be put there, and not next door.
- [ ] Ask who is at a place that you marked, or have your character go there. The DM should know where that is. Nothing of your regions and notes should be seen on the map, and the DM should not read their names or texts out to you.
- [ ] If you prepared two floors, take the stairs between them. The DM should show the other map and put the party at the stairs there. If the other floor is not prepared, it should go on without a map, or with a picture.
- [ ] Until you find it, nothing on the map or in what the DM says should tell of the secret door. Search for it. When it is found, an ordinary door should appear there and open. If you drew it locked, it should be locked.
- [ ] Ask for a map of the book that you did not prepare. It should be only a picture to look at, with nobody on it.

If the map or the DM is not right, note the room by its label, what you did, and what should have happened.

### Round 1, 2026-12-31: ten maps with the walls that the service made

Maps 34, 7, 27, 33, 23, 22, 5, 12, 18 and 1. The scale was right on them, but the walls were not good enough on most. That is why you now draw them yourself.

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

- Pillars and large things in a room block sight only if you drew walls round them.
- Doors that the book calls locked are locked on the map only if you drew them so, or once the DM thinks of it.
- A map that was shown before it had walls gets a new scene when the DM shows it again. The old one stays as it was.

## If something goes wrong

Note the section and step, what you did and what happened, and copy the output of the `npm start` window. Check it for secrets before you pass it on. A screenshot of what your Player user sees is safe to send; one of the Game Master's view may hold spoilers for you.
