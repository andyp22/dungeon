# Phase 8: checking adventures from PDFs by hand

Phase 8 is done for now, with parts left for later. This list covers only the walls and doors on the maps of an imported book (step 6a). The rest is added when it is built.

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

- [ ] Open country and some villages have no walls. All of such a map should be in sight, as before.

## Not expected to work

- Pillars and large things in a room do not block sight.
- Most doors that the book calls locked are not locked on the map until the DM thinks of it.
- A map that was shown before it had walls gets a new scene when the DM shows it again. The old one stays as it was.

## If something goes wrong

Note the section and step, what you did and what happened, and copy the output of the `npm start` window. Check it for secrets before you pass it on. A screenshot of what your Player user sees is safe to send; one of the Game Master's view may hold spoilers for you.
