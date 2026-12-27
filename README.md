# Claude Dungeon Master for FoundryVTT

Claude runs a D&D 5e (2014 rules) game inside FoundryVTT. So far you can talk to the DM in Foundry chat, in public and in private. It cannot roll dice, read sheets or change anything in Foundry yet: that is the next phase.

## You need

- FoundryVTT (licensed, on this PC) with the `dnd5e` system
- Node 22.22, 24.15 or 26 and later, Docker Desktop
- Claude Code, signed in: the DM uses that sign-in unless you choose an API key
- OpenArt and SFX Engine accounts, for art and audio

## Set up

    npm ci
    npm run browser:install
    npm run db:up

Copy `.env.example` to `.env` and set `BRIDGE_TOKEN`, the secret the module and the service share, to the output of:

    node -p "require('crypto').randomBytes(32).toString('hex')"

`GM_PROVIDER` in `.env` says who the DM is: `agent-sdk` (your Claude Code sign-in, for playing on this PC only), `anthropic-api` (needs `ANTHROPIC_API_KEY` and is billed to it) or `fake` (one fixed reply, no model). `GM_MODEL` names the model. With `agent-sdk`, Claude Code also gives the model the email address of your Claude account, and has no setting to stop it; the DM is told never to mention it.

Postgres listens on 127.0.0.1:5434 only. `npm start` brings the database up to date, and so does `npm run db:migrate`. The first start also creates `dungeon_test`, which the integration tests empty on every run. Run `browser:install` again after every `npm ci`: the browser is kept in `node_modules`.

### In Foundry

1. In your world, create a user with the role Game Master for the DM, with a password, and a user with the role Player for yourself. Put the DM's name and password in `.env` as `FOUNDRY_DM_USER` and `FOUNDRY_DM_PASSWORD`. Never sign in as the DM yourself: you would see its secrets, and the service could not sign in.
2. Install the module, giving your Foundry user data folder (the one with `Data` and `Config`):

       npm run module:install -- E:/Foundry/UserData

   Or set `FOUNDRY_DATA_PATH` in `.env` and leave the folder out. Only `Data/modules/claude-dungeon-master` is written.
3. Restart Foundry so that it finds the module, and launch the world.
4. As a Game Master, enable "Claude Dungeon Master" under Game Settings, Manage Modules, and let the world reload.

After an update, repeat step 2 and restart the service. If the module and the service do not match, the service says so and stops.

## Play

With the database up, Foundry running and the world launched:

    npm start

The service signs in as the DM in a hidden browser and says what is wrong if it cannot: Foundry closed, no world launched, wrong password, module not enabled. It keeps trying, at least once a minute, so the order in which you start things does not matter. Without the database it stops and says so. Stop it with Ctrl+C.

Type in Foundry chat as your own user, and the DM answers there. What you type while it is thinking is answered together in its next reply. Dice rolls and item cards do not get an answer. If the DM fails three times it says so in chat; say something again to go on.

`/w [Dungeon Master] text` is a private note to the DM, answered by a whisper to you alone, even if you whispered to others as well. Foundry hides whispers on screen only: another player could read them with the browser's developer tools.

Another Game Master who types in chat is answered like a player, and the DM is told that they help to run the table.

What you type while the service is stopped is passed on when it returns, unless the chat log is cleared first. What was in the chat log before the DM first signed in to the world is not.

The conversation, the DM's secret notes and the tokens used are in Postgres, kept apart per world and DM user. The notes never reach Foundry. A reply is stored before it is posted, so a restart neither loses it nor posts it twice.

`data/keeper` is the hidden browser's profile. It records which commands were applied and which messages were passed on, so do not delete it during a campaign. The record belongs to the address in `FOUNDRY_URL`: changing that starts a new one.

## Checks

| Command | What it does |
|---|---|
| `npm run check` | Type check, lint, unit tests and build. Needs no database and no Foundry. |
| `npm run typecheck`, `lint`, `test`, `build` | One of those |
| `npm run test:integration` | Tests against the real Postgres. Needs `db:up` and `.env`. |
| `npm run test:e2e` | Tests against your installed Foundry, about 5 minutes. **Close Foundry first.** Needs `browser:install`, `db:up`, and `FOUNDRY_DATA_PATH` and `FOUNDRY_APP_PATH` in `.env`. Makes a world `dungeon-test`, removes it afterwards, and leaves the module installed. |
| `npm run db:generate` | Writes a migration after a change to `service/src/db/schema.ts` |
| `npm run db:down` | Stops Postgres and keeps its data |

`npm run build` writes the installable module to `module/dist/claude-dungeon-master`, for Foundry 13 and `dnd5e` 5.2.5.

## Layout

- `shared/`: the messages between service and module, as Zod schemas. To add a command, add an entry to `shared/src/commands.ts`.
- `service/`: the Node service: the keeper that holds the DM's browser (`keeper/`), the DM's turns, prompt, tools and model providers (`dm/`), and the database (`db/`).
- `module/`: the Foundry module.
- `e2e/`: tests that drive the real Foundry.
- `spikes/`: throwaway phase 0 code, outside the workspaces and the checks.

## Art and audio accounts

The OpenArt and SFX Engine MCP servers are only needed for art and audio. They are already added and kept disabled: enable them through `/mcp` when that work starts, and disable them again afterwards. If `/mcp` does not list them in this folder, add them:

    claude mcp add --transport http openart https://mcp.openart.ai/mcp
    claude mcp add --transport http sfx-engine https://api.sfxengine.com/mcp

The design is in [docs/plan.md](docs/plan.md).
