# Phase 6a verification: drawn dungeons

Steps to check this phase by hand in Foundry. The DM decides things for itself, so you may need to ask twice to set up a case, and some steps wait until play gets there. Leave those unticked until then.

See [README.md](../README.md) for how each feature behaves.

**No spoilers:** nothing below asks you to look at the plan or the database. Never sign in to Foundry as the DM user.

**What costs what:** what you say in chat costs tokens on `GM_MODEL`, and a planning costs more, on `PLAN_MODEL`. No step costs OpenArt credits.

## Setup

- [ ] With Foundry closed, run `npm install` (this phase adds a package), then `npm run db:up`.
- [ ] Run `npm run module:install -- E:/Foundry/UserData`. This is needed: the module and the service speak a newer protocol.
- [ ] Check that `FOUNDRY_DATA_PATH` in `.env` is the user data folder of the Foundry you play in.
- [ ] Start Foundry, launch a world where you have played before or a new throwaway one, run `npm start` and join as your Player user.

## 1. Samples

No tokens.

- [ ] Run `npm run maps:sample -- check`. It should write three pictures into `data/samples/` and name them. They are made up and tell nothing of your campaign.
- [ ] Open one. It should be a stone dungeon with rooms, passages and doors, and no writing.

## 2. A dungeon during play

- [ ] Ask the DM to lead you into an indoor place that no scene or map of yours fits, such as "We go down into the old cellars under the inn". It should put a scene called `Map` and a few letters and digits on the table, with your party in one room.
- [ ] The picture should fill the scene, the grid should line up with the floor stones, and nothing on it should be written.
- [ ] You should see only what your character can: the rest is hidden by fog.
- [ ] Try to drag your token through a wall and into a pillar, if there is one. Neither should work.
- [ ] Open a door and walk through. Sight should reach beyond it only once it is open.
- [ ] Where there are torches, their light should sit where they are drawn.
- [ ] Ask the DM where you could go from here. It should answer by what your character can see, without telling of rooms or doors you have not found.

## 3. Doors that are locked or secret

The DM may not have made any. Ask for one if you like: "I would like this place to have a locked storeroom and a hidden vault" before it draws a new one.

- [ ] A locked door should look like any door, and not open when you click it.
- [ ] Pick the lock or find the key, as the DM asks. It should then say that the door is unlocked, and it should open when you click it.
- [ ] Where a secret door is, you should see plain wall. Search for it; when your character finds it, a door should appear that you can open.

## 4. Coming back

- [ ] Go to another scene, then return. It should be the same scene, with doors as you left them.
- [ ] Stop the service with Ctrl+C, run `npm start` again and say something about where you are. The DM should still know the layout and move creatures sensibly. Nothing should be drawn twice.

## 5. Fighting on a drawn map

- [ ] When enemies appear, they should stand on floor in a room, not in rock or in a pillar.
- [ ] They should go around walls and through doorways, and never through a wall.

## 6. Planned dungeons

Only for a campaign that is planned from now on: a new world, or the next chapter of one under way.

- [ ] During the planning, the `npm start` window should show no story, only that it plans and its token lines.
- [ ] When play reaches an indoor encounter of that plan, its dungeon should come onto the table without a long wait.

## If something goes wrong

Note the section and step, what you typed and what appeared in chat, and copy the output of the `npm start` window. Check it for secrets before you pass it on. A screenshot of what your Player user sees is safe to send.
