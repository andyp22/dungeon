# Claude Dungeon Master for FoundryVTT

Claude runs a D&D 5e (2014 rules) game inside FoundryVTT. So far the service signs the DM in to Foundry and exchanges chat with the module. Nothing answers yet: that is the next phase.

## You need

- FoundryVTT (licensed, on this PC) with the `dnd5e` system
- Node 22.22, 24.15 or 26 and later, Docker Desktop, Claude Code
- OpenArt and SFX Engine accounts, for art and audio

## Set up

    npm ci
    npm run browser:install
    npm run db:up
    npm run db:migrate

Before `db:migrate`, copy `.env.example` to `.env` and set `BRIDGE_TOKEN`, the secret the module and the service share, to the output of:

    node -p "require('crypto').randomBytes(32).toString('hex')"

Postgres listens on 127.0.0.1:5434 only. The first start also creates `dungeon_test`, which the integration tests empty on every run. Run `browser:install` again after every `npm ci`: the browser is kept in `node_modules`.

### In Foundry

1. In your world, create a user with the role Game Master for the DM, with a password, and a user with the role Player for yourself. Put the DM's name and password in `.env` as `FOUNDRY_DM_USER` and `FOUNDRY_DM_PASSWORD`. Never sign in as the DM yourself: you would see its secrets, and the service could not sign in.
2. Install the module, giving your Foundry user data folder (the one with `Data` and `Config`):

       npm run module:install -- E:/Foundry/UserData

   Or set `FOUNDRY_DATA_PATH` in `.env` and leave the folder out. Only `Data/modules/claude-dungeon-master` is written.
3. Restart Foundry so that it finds the module, and launch the world.
4. As a Game Master, enable "Claude Dungeon Master" under Game Settings, Manage Modules, and let the world reload.

After an update, repeat step 2 and restart the service. If the module and the service do not match, the service says so and stops.

## Play

With Foundry running and the world launched:

    npm start

The service signs in as the DM in a hidden browser and says what is wrong if it cannot: Foundry closed, no world launched, wrong password, module not enabled. It keeps trying, at least once a minute, so the order in which you start things does not matter. Stop it with Ctrl+C.

Type in Foundry chat as your own user. `/w [Dungeon Master] text` is a private note to the DM. What you type while the service is stopped is passed on when it returns, unless the chat log is cleared first. What was in the chat log before the DM first signed in to the world is not.

`data/keeper` is the hidden browser's profile. It records which commands were applied and which messages were passed on, so do not delete it during a campaign. The record belongs to the address in `FOUNDRY_URL`: changing that starts a new one.

## Checks

| Command | What it does |
|---|---|
| `npm run check` | Type check, lint, unit tests and build. Needs no database and no Foundry. |
| `npm run typecheck`, `lint`, `test`, `build` | One of those |
| `npm run test:integration` | Tests against the real Postgres. Needs `db:up` and `.env`. |
| `npm run test:e2e` | Tests against your installed Foundry, about 5 minutes. **Close Foundry first.** Needs `browser:install`, and `FOUNDRY_DATA_PATH` and `FOUNDRY_APP_PATH` in `.env`. Makes a world `dungeon-test`, removes it afterwards, and leaves the module installed. |
| `npm run db:down` | Stops Postgres and keeps its data |

`npm run build` writes the installable module to `module/dist/claude-dungeon-master`, for Foundry 13 and `dnd5e` 5.2.5.

## Layout

- `shared/`: the messages between service and module, as Zod schemas. To add a command, add an entry to `shared/src/commands.ts`.
- `service/`: the Node service, with the keeper that holds the DM's browser.
- `module/`: the Foundry module.
- `e2e/`: tests that drive the real Foundry.
- `spikes/`: throwaway phase 0 code, outside the workspaces and the checks.

## Art and audio accounts

The OpenArt and SFX Engine MCP servers are only needed for art and audio. They are already added and kept disabled: enable them through `/mcp` when that work starts, and disable them again afterwards. If `/mcp` does not list them in this folder, add them:

    claude mcp add --transport http openart https://mcp.openart.ai/mcp
    claude mcp add --transport http sfx-engine https://api.sfxengine.com/mcp

The design is in [docs/plan.md](docs/plan.md).
