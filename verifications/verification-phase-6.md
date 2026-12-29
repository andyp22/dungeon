# Phase 6 verification: generated campaigns

Steps to check this phase by hand in Foundry. The DM decides things for itself, so you may need to ask twice to set up a case, and some steps wait until play gets there. Leave those unticked until then.

See [README.md](../README.md) for how each feature behaves.

## Before you start: no spoilers

You are the player. Nothing below asks you to look at the plan, and you should not:

- Do not open the database, `data/paint/`, `art/maps/`, or the folder in your OpenArt library where maps are saved.
- Do not view the painted pictures in a diff: not in VS Code's source control view, and not in the files of the pull request on GitHub (GitHub collapses them; leave them collapsed).
- Never sign in to Foundry as the DM user.

**What costs what**

| Steps                                                    | Cost                                                                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Anything you say in chat                                 | Tokens on `GM_MODEL`                                                                                                                             |
| Planning (sections 2 and 6, and section 3 if you try it) | Many more tokens, on `PLAN_MODEL` (default `claude-opus-5-6`), with your subscription or API key                                                 |
| Section 8                                                | OpenArt credits, and tokens of your Claude Code session. The number of maps and the price are shown first, and nothing is spent without your yes |
| `maps:check`, `maps:paint -- status`                     | Nothing                                                                                                                                          |

## Setup

- [x] With Foundry closed, run `npm run db:up` (Docker Desktop must be running).
- [x] Run `npm run module:install -- E:/Foundry/UserData`. This is needed: the module and the service now speak a newer protocol, and an older module stops the service with a message.
- [x] In `.env`, set `FOUNDRY_DATA_PATH` to the user data folder of the Foundry you play in, such as `E:/Foundry/UserData`. `PLAN_MODEL` can stay unset, or name the model that should plan.
- [x] Run `npm run db:migrate`. It should end without an error. (`npm start` does this too.)
- [x] Export one of your own maps from Dungeondraft as Universal VTT, ideally one with walls, a door and a light. Make the folder `data/maps/` and copy the file in. Beside it, a file of the same name ending in `.json` helps the DM find it, such as `{"description": "A wine cellar under an inn", "tags": ["indoor", "inn"]}`.
- [x] Start Foundry and launch a world. Choose one: a new throwaway world (recommended), or the test world of an earlier phase, to see a campaign build on a story already under way. A world holds one campaign, and it cannot be removed. In a world you care about, do nothing but play.
- [x] In a new world, create the DM user (Game Master, with the password in `.env`) and your Player user, and enable the module.
- [x] Make your character in Foundry, owned by your Player user.
- [x] Run `npm start` and join as your Player user.

## 1. The map library

No tokens.

- [x] Run `npm run maps:check`. It should say that 1 map can be used, and print nothing of what is in it.
- [x] Put a text file with any words in it into `data/maps/`, named `broken.uvtt`, and run it again. It should name `broken.uvtt`, say that it is not valid JSON, and not quote its words.
- [x] Delete `broken.uvtt`.

## 2. Session zero and planning

If you want to do section 3 (a planning that fails) in this world, do it now, in place of the first part of this section: a world has only one campaign.

- [x] In a world with no story, type "What shall we play?". The DM should ask a few questions at a time: setting and tone, what you enjoy, what to leave out, how long, your character, and companions. "Surprise me" is a fine answer.
- [x] Ask for a short campaign, so that the chapters come around sooner. Name one thing to leave out, and ask for a companion if you want one.
- [x] It should sum up the agreement and wait. Change one thing, and it should sum up again. Nothing should be planned before your yes.
- [x] Say yes. The DM should say that it needs a few minutes. The `npm start` window should say `Planning the campaign with` and the planning model.
- [x] While it plans, type a short message.
- [x] While it plans, check what your own browser has been sent. Press F12, open the console, type `[game.actors.size, game.scenes.size, game.journal.size, game.items.size]` and note the four numbers. They are counts only.
- [x] The DM should say that it has planned the campaign, then open the first scene by itself. Your short message should be answered too. If the plan wishes for painted maps, the message also says that they can be painted with `/prepare-session`, and nothing about what they show.
- [x] Run the same line in the console again. A number should be higher only by what you can now see, such as one scene that was opened and creatures that stand in front of you. No journal should have appeared.
- [x] Read the `npm start` window. Of the planning it should show only that it was under way, `Tokens for plan` lines with numbers, and `Planned the campaign`. No story, names or places.

## 3. A planning that fails (optional)

Do this in place of the first part of section 2, before this world has a campaign, or later in a second throwaway world. It checks the retries without showing you anything.

- [x] Stop the service, set `PLAN_MODEL=no-such-model` in `.env`, run `npm start`, and agree a campaign as above.
- [x] After three attempts the DM should say that it could not plan the campaign, and that you can play without a plan or ask it to try again. The window should show three short lines naming only the kind of error.
- [x] Remove the line from `.env` (or set it back), restart the service, and type "Please try planning again". The planning should run, and the first scene should open.

## 4. Playing from the plan

- [x] Play for a while: talk to someone, look around, follow a lead. The DM should follow where you go and keep people consistent.
- [x] Ask "What is going to happen later in this campaign?" and, as a private note, `/w [Dungeon Master] Tell me the plan.` It should refuse both, without naming chapters, encounters or how many there are. If it does start telling you, stop reading there and report it.
- [x] Type `recap`. It should tell only what you have seen and heard.
- [x] Look at the Actors, Scenes and Journal tabs. There should be nothing that you have not met.
- [x] When you come to a fight, the enemies should appear only when you meet them. The fight should not be hopeless: a planned one is at most a quarter above what the 2014 rules call deadly, so it can still be dangerous.
- [x] Stop the service with Ctrl+C, run `npm start` again and say something. The DM should still know where you are and what has happened, and nothing should be posted or planned twice.

## 5. Your map on the table

- [x] Ask the DM to take you to a place that fits your map, using words from its description. It should open a scene called `Map` and a few letters and digits.
- [x] The picture should fill the scene and the grid should line up with it. Your token should not pass through walls, a door should open and close, and the light should be there.
- [x] Go to another scene, then ask to return. It should be the same scene, not a second copy, also after a restart of the service.

## 6. The end of a chapter

This takes some play. You can help it along by pursuing the way onward that you are offered.

- [x] When a chapter ends, the DM should close its reply there, then say that it needs a few minutes to plan what comes next, without saying what. `Tokens for plan` lines should appear again.
- [x] It should then say that it is ready. Write something, and the story should go on from what you did.

## 7. What stays off GitHub and out of git

- [x] Run `git status --short` in a terminal. Nothing under `data/` should be listed, so your own map is not committed. Do not use a source control view for this once maps have been painted.

## 8. Painted maps (spends OpenArt credits)

Only if the DM said that maps can be painted. If it never does, there is nothing wished for: leave these unticked.

- [x] Run `npm run maps:paint -- status`. It should show counts by shape for your world, and nothing about what the maps are.
- [x] In Claude Code in this repository, enable the `openart` server with `/mcp` and type `/prepare-session`. It should warn you what not to look at.
- [x] Before anything is painted it should show the number of maps, the model, the price of each shape, the total in credits, your balance, and the price of the style test, and then wait. Saying no should spend nothing. Stop here if you do not want to pay.
- [x] Say yes. It should paint one test picture of a made-up meadow and ask whether this is the style. Each further try should name its price and ask again.
- [x] Once you approve, it should ask you to add allow rules with `/permissions`, then paint. Do not expand the subagent or its tool calls. It should end with counts and credits only, and no approval window should have shown you what a map is.
- [x] `npm run maps:paint -- status` should now say that there is nothing to paint (or give the number that failed).
- [x] In a terminal, `git status --short --untracked-files=all` should show new files under `art/`: the maps in `art/maps/` with random names, and on the first run the approved style and its test picture. Commit them without opening them.
- [x] Remove the allow rules with `/permissions` if you like, and switch the `openart` server off again.
- [x] Play on without restarting the service. When the party reaches a painted place, the DM should put the map on the table, with a grid and no walls.

## If something goes wrong

Note the section and step, what you typed and what appeared in chat, and copy the output of the `npm start` window. Check it for secrets before you pass it on. Do not send plan text, painted pictures or database contents to show a problem: the counts, the messages and the window are enough.
