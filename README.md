# Claude Dungeon Master for FoundryVTT

Claude runs a D&D 5e (2014 rules) game inside FoundryVTT. So far there is the scaffold: the shared protocol, the service's configuration and database connection, and a Foundry module that only announces itself.

## You need

- FoundryVTT (licensed, on this PC) with the `dnd5e` system
- Node 22.22, 24.15 or 26 and later, Docker Desktop, Claude Code
- OpenArt and SFX Engine accounts, for art and audio

## Set up

    npm ci
    npm run db:up
    npm run db:migrate

Before `db:migrate`, copy `.env.example` to `.env` and set `BRIDGE_TOKEN`, the secret the module and the service share, to the output of:

    node -p "require('crypto').randomBytes(32).toString('hex')"

Postgres listens on 127.0.0.1:5434 only. The first start also creates `dungeon_test`, which the integration tests empty on every run.

## Checks

| Command | What it does |
|---|---|
| `npm run check` | Type check, lint, unit tests and build. Needs no database and no Foundry. |
| `npm run typecheck`, `lint`, `test`, `build` | One of those |
| `npm run test:integration` | Tests against the real Postgres. Needs `db:up` and `.env`. |
| `npm run db:down` | Stops Postgres and keeps its data |

`npm run build` writes the installable module to `module/dist/claude-dungeon-master`, for Foundry 13 and `dnd5e` 5.2.5.

## Layout

- `shared/`: the messages between service and module, as Zod schemas. To add a command, add an entry to `shared/src/commands.ts`.
- `service/`: the Node service.
- `module/`: the Foundry module.
- `spikes/`: throwaway phase 0 code, outside the workspaces and the checks.

## Art and audio accounts

The OpenArt and SFX Engine MCP servers are only needed for art and audio. They are already added and kept disabled: enable them through `/mcp` when that work starts, and disable them again afterwards. If `/mcp` does not list them in this folder, add them:

    claude mcp add --transport http openart https://mcp.openart.ai/mcp
    claude mcp add --transport http sfx-engine https://api.sfxengine.com/mcp

The design is in [docs/plan.md](docs/plan.md).
