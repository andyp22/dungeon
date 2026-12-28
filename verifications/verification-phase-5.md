# Phase 5 verification: scenes, combat and AI companions

Steps to check this phase by hand in Foundry. They use the real model, so they use your subscription or API credit. The DM decides things for itself, so you may need to ask twice to set up a case. Use a throwaway world: the DM adds and deletes actors.

See [README.md](../README.md) for how each feature behaves.

## Setup

- [x] With Foundry closed, run `npm run db:up` (Docker Desktop must be running), then `npm run module:install -- E:/Foundry/UserData`.
- [x] Start Foundry and launch the throwaway world.
- [x] In a new world, create the DM user (Game Master, with the password in `.env`) and your Player user. Enable the module, and create a character owned by your Player user. Give it a longsword, and a damaging spell if it is a caster.
- [x] As your own Game Master user (not the DM), prepare a secret door test:
  - Make a scene with walls and one secret door, named "Old cellar".
  - Export it into a world compendium, then delete the scene from the world.
- [x] As the same user, create a monster actor of your own, such as a goblin, and place its token on another scene. It must survive the monster cleanup.
- [x] Run `npm start` and join as your Player user.

## 1. Companions

- [x] Type "I would like a companion to join us". An actor should appear in the Actors tab, readable by you, with no biography or personality on its sheet.
- [x] As your Game Master user, open Configure Settings, Claude Dungeon Master, Choose companions. The new companion should be ticked.
- [x] Say something to the companion. It should answer in character.
- [x] As your Game Master user, make another character of your own and tick it as a companion. The DM should play it. **Notes:** Felonius joined us, and the DM played them, but their actor sheet did not appear in the Actors Tab for the player user to see
- [x] Untick it and save. The DM should no longer treat it as part of the party. **Notes:** Wasn't sure how this was supposed to work. The DM still played the character until my player told them they were no longer in the party.

## 2. Scenes

First, as your Game Master user: make a scene named "Forest road" with walls and a square grid. Make another scene with walls, a token, a map note and a hidden tile, export it into a world compendium and delete it from the world.

- [x] Ask the DM to take you to the forest road. The scene should open with your party on it.
- [x] Ask to walk to the other side of a wall. Your token should not pass through it.
- [x] Ask it to take you to the compendium scene. It should be copied with its map and walls, without the token, note or hidden tile. **Notes:** What if I am playing a pre-made campaign and want the scenes to load as configured with tokens and hidden tiles and map notes, etc?
- [x] As your Game Master user, delete the copy and untick that compendium (Choose compendiums). Ask for that scene again. The DM should not find it. Tick the compendium again.

## 3. A sheet roll answers a card

- [x] Type "I search the room carefully" to get a check card.
- [x] Roll a **different** skill on your sheet. The card should stay open, and after about a minute you should be reminded.
- [x] Roll the **matching** skill on your sheet. The card should close and the DM should go on with that result.

## 4. Fight

- [x] Ask for a fight against a few weak enemies on a map. The party and the enemies should appear on the scene, and you should get an initiative card.
- [x] Watch the other turns. Companions and monsters should act in order, monster dice should be hidden, and the DM should stop on your turn. **Notes:** Some conversation text had slashes around it like ` \"Wizard!\" it squeals. \"There's a WIZARD!\" `, what does that indicate?
- [x] Move your token, attack and end your turn from Foundry. The DM should apply what follows and go on.
- [x] On a later turn, do it in chat instead: "I move to the nearest enemy and attack with my longsword two-handed".
- [x] Make that attack from your sheet. The attack card should close. **Notes:** When I ttacked from my sheet, with a goblin targeted, I got this reply: `Magicus: a roll is still waiting for you (Attack with Longsword). The roll on the sheet does not count: the card asks for another way to use the weapon. Press the Roll button on the card to go on.` After using the roll button provided by the Dungeon Master it worked.
- [x] If it hits, roll two-handed damage from your sheet. The card should close, and the damage should be applied **once**.
- [x] If your character has Extra Attack, say you attack twice. The second attack card should still appear.
- [x] If your character is a caster, answer a spell card by casting from the sheet. The DM should tell you that a second slot was used.
- [x] Type an attack, and also make it from your sheet in the same round. It should be applied once.
- [x] Cast a spell by typing it. The DM should take the slot and apply the result.
- [x] Change your own hit points on the sheet. The DM should be told of it. **Notes:** Battle was over when I tried this and the DM didn't seem to notice until I said something, then accepted it.
- [x] Let your character or a companion fall to 0 hit points. They should fall unconscious and make death saving throws, you on a card. A monster at 0 should die. **Notes:** My character got shot while behind a wall with no enemies in sight and took damage.
- [ ] If your character has a reaction that applies on another's turn, the DM may stop and ask. The fight should wait for your answer. **Notes:** Did not apply to my character so couldn't test
- [x] Halfway through, stop the service with Ctrl+C, run `npm start` again and type something. The fight should go on, with nothing applied twice. **Notes:** Game required me to log in with my GM user and unpause

## 5. Quiet time

- [x] As your Game Master user, open Configure Settings, Claude Dungeon Master. **Seconds to wait for a player** should show 8.
- [x] Set it to 30 and save, without restarting anything.
- [x] In the fight, attack from your sheet and then do nothing. The DM should react after about 30 seconds, plus its thinking time. **Notes:** This did not work. I waited two minues and go no response.
- [x] Set it back to 8.

## 6. Monster cleanup

- [x] Before the fight ends, type "let one of them surrender, we will take them prisoner".
- [x] Finish the fight. Experience and loot should come first.
- [x] The other monsters the DM made should then be gone from the scene and the Actors tab. **Notes:** We killed a creature outside of combat and the DM was unable to remove it.
- [x] The prisoner, your own goblin and your companions should still be there. **Notes:** When we long-rested, my companion did not get long-rested by the DM. The DM asked me to do it but I couldn't from my player

## 7. Secret doors

- [x] Ask the DM to take you to the old cellar.
- [x] As your Player user, the secret door should look like a plain wall. As your Game Master user, it should still be a secret door.
- [x] Move next to it and type "I search this wall for hidden doors", then roll. If you fail, try again.
- [x] Once found, it should be an ordinary door that your Player user can open.

## 8. A fight without a map

- [x] Go somewhere with no fitting scene and start a fight. The DM should describe who is where and still run the turns.
- [x] After it, the DM should give experience and loot, then remove the monsters it made from the Actors tab.

## 9. Retest of the notes

Setup: close Foundry, run `npm run module:install -- E:/Foundry/UserData`, start Foundry and the world again, then `npm start`. Join only as your Player user.

- [x] The game should be unpaused without your signing in as Game Master.
- [x] As your Game Master user, untick a companion in Choose companions, save, and tick it again. As your Player user you should see its sheet in the Actors tab.
- [x] Untick it, save, then type "who is travelling with me?". The DM should not count it among your companions.
- [x] Tick it again. Replies should show quotation marks without backslashes.
- [x] In a fight, type an attack two-handed, and answer the card from your sheet **one-handed**. Within a few seconds you should be told that the card asks for Two-Handed. Do it once more: you should be told again.
- [x] Roll it two-handed from the sheet. The card should close.
- [x] Set **Seconds to wait for a player** to 30. With no roll card open, attack from your sheet and do nothing. The DM should react after about 30 seconds, plus its thinking time. Set it back to 8. If nothing happens, note the time.
- [x] Stand behind a wall, out of sight of all enemies. Their turns should not damage you with arrows or aimed spells.
- [x] Outside a fight, have a monster that the DM brought in die, then ask the DM to remove it. It should be gone from the scene and the Actors tab. **Notes:** There were two dead kobolds that the DM was unable to remove. It responded: `(I still can't delete them, but I've moved them out from under you. You were standing on Kobold 1 and Kobold 2, stacked on the same square in the doorway. They now lie 10 and 15 feet inside the tunnel, so Magicus has the square to himself. To get rid of them completely, click each one in Foundry and press Delete. If you aren't allowed to, whoever runs the table can do it.)`
- [x] Ask for a long rest with a hurt companion. The DM should rest the companion and ask you to rest your own character.

## 10. Removing what was kept

Setup: the same as in section 9, with `npm run module:install` again.

- [x] Ask the DM to remove the two dead kobolds. Both should be gone from the scene, without your signing in as Game Master.

## 11. Token use

Setup: stop the service and run `npm start` again. The module has not changed.

- [ ] Say something. Once the reply is in the chat, the `npm start` window should show a `Tokens for play` line and a `Tokens since the start` line. Neither should name `haiku`, unless that is your `GM_MODEL`.
- [ ] Say two more things, a minute or so apart. From the second reply on, `cache write` should be clearly lower than on the first (unless that reply took many tool calls), and the totals should keep growing.
- [ ] The DM should still remember what happened earlier, and what it has kept about the people you have met.
- [ ] Play a fight. Turns should run as before: rolls asked of you one at a time, and nothing applied twice. The tool calls in a `Tokens for play` line may be the same as before, but `cache read` should be lower for that many calls if the DM groups them.

## If something goes wrong

Note the section and step, what you typed and what appeared in chat, and copy the output of the `npm start` window. Check it for secrets before you pass it on.
