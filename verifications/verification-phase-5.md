# Phase 5 verification: scenes, combat and AI companions

Steps to check this phase by hand in Foundry. They use the real model, so they use your subscription or API credit. The DM decides things for itself, so you may need to ask twice to set up a case. Use a throwaway world: the DM adds and deletes actors.

See [README.md](../README.md) for how each feature behaves.

## Setup

- [ ] With Foundry closed, run `npm run db:up` (Docker Desktop must be running), then `npm run module:install -- E:/Foundry/UserData`.
- [ ] Start Foundry and launch the throwaway world.
- [ ] In a new world, create the DM user (Game Master, with the password in `.env`) and your Player user. Enable the module, and create a character owned by your Player user. Give it a longsword, and a damaging spell if it is a caster.
- [ ] As your own Game Master user (not the DM), prepare a secret door test:
  - Make a scene with walls and one secret door, named "Old cellar".
  - Export it into a world compendium, then delete the scene from the world.
- [ ] As the same user, create a monster actor of your own, such as a goblin, and place its token on another scene. It must survive the monster cleanup.
- [ ] Run `npm start` and join as your Player user.

## 1. Companions

- [ ] Type "I would like a companion to join us". An actor should appear in the Actors tab, readable by you, with no biography or personality on its sheet.
- [ ] As your Game Master user, open Configure Settings, Claude Dungeon Master, Choose companions. The new companion should be ticked.
- [ ] Say something to the companion. It should answer in character.

## 2. A sheet roll answers a card

- [ ] Type "I search the room carefully" to get a check card.
- [ ] Roll a **different** skill on your sheet. The card should stay open, and after about a minute you should be reminded.
- [ ] Roll the **matching** skill on your sheet. The card should close and the DM should go on with that result.

## 3. Fight

- [ ] Ask for a fight against a few weak enemies on a map. The party and the enemies should appear on the scene, and you should get an initiative card.
- [ ] Watch the other turns. Companions and monsters should act in order, monster dice should be hidden, and the DM should stop on your turn.
- [ ] Move your token, attack and end your turn from Foundry. The DM should apply what follows and go on.
- [ ] On a later turn, do it in chat instead: "I move to the nearest enemy and attack with my longsword two-handed".
- [ ] Make that attack from your sheet. The attack card should close.
- [ ] If it hits, roll two-handed damage from your sheet. The card should close, and the damage should be applied **once**.
- [ ] If your character has Extra Attack, say you attack twice. The second attack card should still appear.
- [ ] If your character is a caster, answer a spell card by casting from the sheet. The DM should tell you that a second slot was used.

## 4. Quiet time

- [ ] As your Game Master user, open Configure Settings, Claude Dungeon Master. **Seconds to wait for a player** should show 8.
- [ ] Set it to 30 and save, without restarting anything.
- [ ] In the fight, attack from your sheet and then do nothing. The DM should react after about 30 seconds, plus its thinking time.
- [ ] Set it back to 8.

## 5. Monster cleanup

- [ ] Before the fight ends, type "let one of them surrender, we will take them prisoner".
- [ ] Finish the fight. Experience and loot should come first.
- [ ] The other monsters the DM made should then be gone from the scene and the Actors tab.
- [ ] The prisoner, your own goblin and your companions should still be there.

## 6. Secret doors

- [ ] Ask the DM to take you to the old cellar.
- [ ] As your Player user, the secret door should look like a plain wall. As your Game Master user, it should still be a secret door.
- [ ] Move next to it and type "I search this wall for hidden doors", then roll. If you fail, try again.
- [ ] Once found, it should be an ordinary door that your Player user can open.

## If something goes wrong

Note the section and step, what you typed and what appeared in chat, and copy the output of the `npm start` window. Check it for secrets before you pass it on.
