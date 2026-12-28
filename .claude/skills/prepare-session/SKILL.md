---
name: prepare-session
description: Paint the maps that the campaign plan wishes for, with OpenArt, after showing the credit cost and getting a yes. Run by the owner as /prepare-session.
argument-hint: "[world id]"
disable-model-invocation: true
---

# Prepare a session

Arguments: `$ARGUMENTS` (a world id, if the user wants one game only)

For now this paints maps and does nothing else.

## The rule that matters most

The person you are talking to is also the player. What a map shows is story. You never see it, so you cannot give it away:

- Never run `npm run maps:paint -- subagent-list`, and never open, search or list `data/paint/`, `data/` or `art/maps/`. Only the painting subagent does.
- Never query the database, and never open the tables' contents any other way.
- In this conversation, never call an OpenArt tool that returns earlier creations (`openart_creation_get`, or anything that lists the library) for a map. Their answers repeat the prompt. The one exception is the style test, which is yours.
- Never put anything about a map, a plan or the story into a reply, a question, a command line or the description of a tool call or subagent. You may say only: game ids, counts, shapes, credit costs, the balance, model names and whether a step worked.
- If a subagent's reply holds more than the counts it was asked for, do not pass it on.

Before the first step, tell the user in a few sentences: do not expand the subagent or its tool calls, and do not look at the pictures. That means not opening `art/maps/`, not the folder in their OpenArt library where the maps are saved, and not the changed files in VS Code's source control view or the Files tab of a pull request on GitHub: both draw committed pictures (GitHub collapses these, so do not expand them).

## Commands

Run from the repository root, with the database up (`docker compose up -d --wait`). The script does all the mechanical work; do not do any of it by hand.

| Command | Who runs it |
|---|---|
| `npm run maps:paint -- status` | You. Each game's count of maps by shape, and whether a style is approved |
| `npm run maps:paint -- style [--words '<style>']` | You. The approved style, or the prompt that tries one |
| `npm run maps:paint -- style-save ...` | You. Keeps the approved style |
| `subagent-list`, `start`, `submitted`, `save`, `release` | The painting subagent alone |
| `npm run maps:paint -- done` | You, at the end. Removes the file that `subagent-list` wrote |

A game is named as `status` prints it, `<world id>/<user id>`.

## 1. What is wanted

Run `status`. If there is nothing to paint and no picture is gone, run `done`, say so and stop. A painted map whose picture is gone counts as wanted: it can often be fetched again for nothing, and otherwise is painted again. If several games have maps, or the argument matches none, ask which one. Skipping is always fine: the DM uses another map or plays without one.

## 2. OpenArt

The OpenArt tools have names that contain `openart_`. If none are available, ask the user to enable the `openart` server with `/mcp` and run `/prepare-session` again (`README.md`, "Art and audio accounts", has the setup command). Stop there.

Find out at run time, and do not assume:

1. `openart_model_list`: the image models. Pick one that paints a detailed top-down scene from text and offers aspect ratios 3:2, 2:3 and 1:1 (or the closest it has). If a style is approved, use its model. Never choose a mode that the account cannot afford.
2. `openart_model_form_get`: what the model takes. Choose a resolution at which the shorter side of every picture is at least 1000 pixels (the save refuses one under 700). Note whether it takes a reference image.
3. `openart_model_cost`: the price for those settings at each shape that is wanted. Give it a placeholder such as "a meadow" where it asks for a prompt.
4. `openart_account_get`: the balance.

## 3. Cost, and the user's yes

Tell the user: the number of maps (those whose picture is gone apart, saying that fetching one again is free and painting it again costs the price of its shape), the model and resolution, the price of each shape, the total in credits, the balance and, if no style is approved, the price of the style test on top. Say that the total is an estimate, as OpenArt can charge more than the list price. If some maps were already begun, say that the total may also be lower: a recorded one is fetched for nothing, and an unconfirmed one is painted again only after a second yes. If the balance is too small, say so, with the `upgradeUrl` verbatim, and offer fewer maps. Ask where in OpenArt to save them.

Then stop and wait for a clear yes. No yes, no generation: anything else means stop. A yes covers the number and cost that you named, and nothing more.

## 4. The style, once

Skip this if `status` says a style is approved.

1. Agree with the user on a look, in general words: medium, colours, detail. No places, people or story in it. Suggest "hand-painted fantasy map, muted natural colours, soft daylight, clear shapes" if they have no wish.
2. `npm run maps:paint -- style --words '<the words>'` prints the test prompt, a made-up meadow. Generate exactly one picture with it at 3:2, after the yes of step 3.
3. Show the user the result and ask whether this is the style. If not, change the words and ask again before each further picture, naming its price.
4. When approved: `npm run maps:paint -- style-save --model <model id> --words '<the words>' --setting <key>=<value> --reference <creation id> --picture '<https address of the full picture>'`. Give `--setting` once for each setting chosen in step 2, and `--reference` only if the model takes a reference image.

The style and the test picture are kept in `art/`, hold no story and are committed.

## 5. Permissions, before any subagent

An approval window for the subagent's calls would show the user what a map is. So before starting it, ask the user to add these allow rules themselves with `/permissions`, and wait until they say they have. Name the rules for the server whose tools you are using, or both sets if you cannot tell:

- claude.ai connector: `mcp__claude_ai_OpenArt__openart_generate_image` and `mcp__claude_ai_OpenArt__openart_creation_get`
- project server `openart`: `mcp__openart__openart_generate_image` and `mcp__openart__openart_creation_get`
- the script: `Bash(npm run maps:paint *)` and `PowerShell(npm run maps:paint *)`

Tell them that the first rules let those tools spend credits without asking, that you stay within what they said yes to, and that they can remove all of the rules in `/permissions` afterwards. Never add a rule yourself, not with `/permissions`, not in a settings file and not in this skill's frontmatter. If they will not add them, warn that the windows will show the maps and let them choose whether to go on.

## 6. Painting

Note the balance. Start one `general-purpose` subagent, in the background if the tool offers it, with the brief below, filled in. Never start a second while one may still be running.

> Paint the maps of the game `<game>`, from the repository root `<path>`. You handle secret story text: the user is the player, and may see your tool calls as you work. Every description, title and message that you write, from the first call to your reply, names a map only by its random `name` and says nothing of what it shows.
>
> Run `npm run maps:paint -- subagent-list <game>` and read the file it names. It gives the model, settings and reference, and a list of maps, each with a `name`, a `state` and what that state needs.
>
> You may start at most `<N>` new generations and spend about `<total>` credits. Do one map at a time, completely, before the next. Run each `npm run maps:paint` command by itself, from the repository root, with no `cd`, pipe or `&&`, or it needs an approval that shows the user a secret.
>
> - `new`: run `npm run maps:paint -- start <game> <name>`. Only if it answers "Go", call `openart_generate_image` once, with the model and settings from the file, the `aspect` of the entry, its `prompt` exactly as written, the reference if there is one, saving to <folder>. As soon as you have the generation id, before waiting for the result or downloading anything, run `npm run maps:paint -- submitted <game> <name> <generationId>`. Then wait with `openart_creation_get` until it is done, and run `npm run maps:paint -- save <game> <name> '<https address of the full-size picture, not of a preview>'`.
> - `recorded`: it was asked for before. Do not generate. Fetch it with `openart_creation_get` and its `generationId`, and save it as above.
> - `missing`: it was painted and its picture is gone. If it has a `generationId`, fetch that with `openart_creation_get` and save it: this costs nothing. If there is none, or it cannot be had, count it as unconfirmed. `<If the user said yes to painting missing ones again: then instead run release <game> <name> --drop-generation and treat it as new, with the aspect and prompt of this entry.>`
> - `unconfirmed`: it may have been paid for. Leave it alone and count it. `<If the user said to paint these again: run release for each of them first, then run subagent-list once more, which gives them a prompt, and treat them as new.>`
>
> If a call to generate is refused outright, so that nothing was made (bad input, no credits), run `npm run maps:paint -- release <game> <name>` and count it as failed. If OpenArt itself reports a recorded generation as failed, do the same with `--drop-generation` added. Never add that flag for anything else that was not named above. Do not try a failed one again. If you cannot tell whether a call made a generation (a timeout, a lost connection), do not release it: count it as unconfirmed. If saving fails, leave it: its id is recorded. If the save names a host it will not take, note that host name. Stop altogether on a credit or network-policy error. Generate nothing that is not in the list.
>
> Reply with exactly one line: `made N, failed N, unconfirmed N, not started N, credits N`, and the host name if a save refused one. Nothing else. The tools' answers repeat the prompts: never quote, name, describe or summarise a prompt, a picture, a tool answer or an address, also when reporting a problem.

## 7. Afterwards

Run `done`, then `status` again and read the balance. Report how many maps were made, the credits spent and what is left. The DM finds the new maps without a restart. The files in `art/maps/` are to be committed; do not open them, and do not commit unless the user asks. Remind the user that source control views and pull requests draw them, and that they can remove the allow rules of step 5 with `/permissions`.

- Maps with a generation id and no picture: running `/prepare-session` again fetches them without paying again.
- A refused host: if it is where OpenArt serves its pictures, the user adds it to `OPENART_HOSTS` in `.env`; run again.
- Unconfirmed maps, and missing ones that could not be fetched: say how many may already have been paid for. Ask whether to paint them again, which pays again, with the price, or leave them. Only on a yes, run the subagent with the sentence about releasing them.
