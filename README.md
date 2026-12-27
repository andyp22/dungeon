# Claude Dungeon Master for FoundryVTT

Claude runs a D&D 5e (2014 rules) game inside FoundryVTT. You talk to the DM in Foundry chat, in public and in private. It asks you for rolls, rolls for its monsters, reads the characters' sheets and changes them, looks things up in your compendiums and remembers the story. It cannot use maps, tokens or combat yet: that is the next phase.

- [You need](#you-need)
- [Set up](#set-up)
- [Play](#play)
- [Environment variables](#environment-variables)
- [npm scripts](#npm-scripts)
- [Other scripts](#other-scripts)
- [Layout](#layout)
- [Licences](#licences)
- [Art and audio accounts](#art-and-audio-accounts)

The design is in [docs/plan.md](docs/plan.md).

## You need

- FoundryVTT 13 (licensed, on this PC) with the `dnd5e` system 5.2.5
- Node 22.22, 24.15 or 26 and later
- Docker Desktop, for Postgres
- Claude Code, signed in with a Claude subscription, or an Anthropic API key
- OpenArt and SFX Engine accounts, only for art and audio

## Set up

Run every command from the repository root.

### 1. Install

    npm ci
    npm run browser:install
    npm run db:up

Run `browser:install` again after every `npm ci`: the browser is kept in `node_modules`.

### 2. Settings

Copy `.env.example` to `.env`. `.env` holds secrets and is never committed. Fill in at least:

- `BRIDGE_TOKEN`, to the output of `node -p "require('crypto').randomBytes(32).toString('hex')"`
- `FOUNDRY_DM_USER` and `FOUNDRY_DM_PASSWORD`, the Foundry user you make in the next step

Then choose who plays the DM.

**Your Claude subscription** (`GM_PROVIDER=agent-sdk`, the default). For playing on this PC only. It uses your Claude Code sign-in, and that way Claude Code also gives the model your account's email address. To keep the email out, give the DM its own token:

1. Run `claude setup-token` in your terminal and approve it in the browser.
2. Put the token it prints in `.env` as `CLAUDE_CODE_OAUTH_TOKEN`.
3. In `.env`, set `CLAUDE_CONFIG_DIR` to the full path of `data/claude-config` in this repository. It can be empty or missing. It keeps the DM away from the account details of your normal sign-in.

The token lasts a year. Then make a new one.

**An API key** (`GM_PROVIDER=anthropic-api`). Set `ANTHROPIC_API_KEY`. Usage is billed to the key, apart from any subscription. No email is sent.

### 3. In Foundry

1. In your world, create a user with the role Game Master for the DM, with a password, and a user with the role Player for yourself. Never sign in as the DM yourself: you would see its secrets, and the service could not sign in.
2. Install the module, giving your Foundry user data folder (the one with `Data` and `Config`):

       npm run module:install -- E:/Foundry/UserData

3. Restart Foundry so that it finds the module, and launch the world.
4. As a Game Master, enable "Claude Dungeon Master" under Game Settings, Manage Modules, and let the world reload.
5. Create a character for yourself (type Player Character) and give your Player user the ownership level Owner. The DM only sees and changes characters that a player owns.

### 4. Choose the compendiums (optional)

The DM can search and read every compendium in the world, also those hidden from players, and can give items from them. To keep it out of some:

1. Sign in with your own Game Master user, never as the DM. Give yourself one if you do not have it.
2. Open Game Settings, Configure Settings, Claude Dungeon Master, Choose compendiums.
3. Untick what the DM may not use, then Save. It takes effect at once.

Every compendium starts ticked, and so does one you add later. For the DM an unticked compendium does not exist. Only Game Masters see the screen, but a player with developer tools could read the ids of the unticked compendiums. What the DM reads is used to answer you, so it is sent to Claude. It is not stored, logged or shown.

## Play

### Start

1. Start Docker Desktop, then run `npm run db:up`.
2. Start Foundry and launch your world.
3. Run `npm start` and leave it running.
4. Join the world as your Player user and type in chat.

The service signs in as the DM in a hidden browser and says what is wrong if it cannot: Foundry closed, no world launched, wrong password, module not enabled. It keeps trying, at least once a minute, so the order in which you start Foundry and the service does not matter. Without the database it stops and says so.

### Talk to the DM

| You type | What happens |
|---|---|
| An ordinary message | The DM answers in chat, for everyone. |
| `/w [Dungeon Master] text` | A private note. The DM whispers back to you alone, even if you whispered to others as well. Use the DM user's name if yours is different. |
| `recap` or `!recap`, and nothing else | The DM tells what has happened so far. In a whisper it includes what only you know. Foundry does not accept `/recap`. |
| A dice roll or an item card | No answer. Only a roll the DM asked for counts. |

- What you type while the DM is thinking is answered together in its next reply.
- After a reply, the DM may take a moment to sum up older turns. What you type then waits a little longer.
- If the DM fails three times it says so in chat. Say something again to go on.
- Foundry hides whispers on screen only: another player could read them with the browser's developer tools.
- Another Game Master who types in chat is answered like a player, and the DM is told that they help to run the table.

### Roll when the DM asks

The DM posts a card with the check, the reason and a **Roll** button. Only the owner of the character can press it. Foundry rolls at once with the bonuses on your sheet, and the DM goes on with the result. You are never told the difficulty.

- The DM waits up to 10 minutes. After that it goes on without a roll.
- If you type instead of rolling, the card stays open. A minute later you are reminded once to roll. The DM answers what you typed after the roll, or after the 10 minutes.
- In a private conversation the card and your roll are whispers.
- A roll you make in another way, or a number you type, does not answer the card.
- If you or the service go away meanwhile, the card stays and a roll made on it still counts when the service is back.

The DM rolls for its monsters in secret unless it chooses to show the dice. It changes only your character: damage, healing, conditions, exhaustion, experience, coins and items. If the DM has to start its answer again, damage, healing and rewards it had already given are not given again, even if it then decides on another amount or splits it up: the first ones stand. The DM can still add a further one, but has to say that it comes on top of them. If it forgets to, that one is missing; if it says so wrongly, something is given twice. The same goes for each character on its own: if the DM picks another character the second time, both are affected.

The DM cannot take coins or items away or mark a failed death save that comes from damage, so it asks you to.

### Stop

Press Ctrl+C in the service's window. `npm run db:down` stops Postgres and keeps the game.

What you type while the service is stopped is passed on when it returns, unless the chat log is cleared first. What was in the chat log before the DM first signed in to the world is not.

### Update

After pulling a new version:

    npm ci
    npm run browser:install
    npm run module:install

Restart Foundry, then `npm start`, which also brings the database up to date. If the module and the service do not match, the service says so and stops.

### What is kept where

- **Postgres** (127.0.0.1:5434, a Docker volume): the conversation, rolls and changes to characters, the DM's secret notes, what it knows of its characters, summaries of older turns and the tokens used, kept apart per world and DM user. The notes never reach Foundry. A reply is stored before it is posted, so a restart neither loses it nor posts it twice.
- **`data/keeper`**: the hidden browser's profile. It records which commands were applied and which messages were passed on, so do not delete it during a campaign. The record belongs to the address in `FOUNDRY_URL`: changing that starts a new one.
- **`data/claude-config`**: the DM's own Claude Code settings folder, if you set `CLAUDE_CONFIG_DIR` to it.
- **`%ProgramData%`** (`/tmp` on Linux): with `agent-sdk`, an empty working folder for each reply, removed afterwards. This keeps your user name out of requests.

## Environment variables

Set these in `.env`. A variable already set in your terminal wins over the file. An empty value counts as not set. `npm start`, `module:install`, `db:migrate`, `test:integration` and `test:e2e` read `.env`.

Never commit or share the values marked secret.

### The service

| Variable | Required | Value | Default |
|---|---|---|---|
| `DATABASE_URL` | Yes | Postgres URL that names its database. With `docker-compose.yml`: `postgres://dungeon:dungeon@127.0.0.1:5434/dungeon` | none |
| `BRIDGE_TOKEN` | Yes | **Secret.** A random string of 32 to 256 characters that the module and the service share | none |
| `FOUNDRY_DM_PASSWORD` | Yes | **Secret.** The password of the DM user in Foundry | none |
| `FOUNDRY_DM_USER` | No | The name of the DM user in Foundry | `Dungeon Master` |
| `FOUNDRY_URL` | No | The address of Foundry, `http://` or `https://` | `http://127.0.0.1:30000` |
| `BRIDGE_PORT` | No | The port the service listens on, 1 to 65535, on 127.0.0.1 only | `3100` |
| `GM_PROVIDER` | No | `agent-sdk` (your Claude sign-in), `anthropic-api` (API key) or `fake` (one fixed reply, no model and no tools) | `agent-sdk` |
| `GM_MODEL` | No | A Claude model id | `claude-opus-5-6` |
| `ANTHROPIC_API_KEY` | With `anthropic-api` | **Secret.** An API key from the Anthropic console. `agent-sdk` never passes it on | none |
| `CLAUDE_CODE_OAUTH_TOKEN` | No | **Secret.** The token from `claude setup-token`, for `agent-sdk` | your normal sign-in |
| `CLAUDE_CONFIG_DIR` | No | Full path of the settings folder for `agent-sdk`, such as `<repository>/data/claude-config` | `~/.claude` |

### Installing and testing

| Variable | Needed by | Value |
|---|---|---|
| `FOUNDRY_DATA_PATH` | `module:install` without a folder argument, `test:e2e` | The Foundry user data folder, which holds `Data` and `Config`, such as `E:/Foundry/UserData` |
| `FOUNDRY_APP_PATH` | `test:e2e` | The folder Foundry is installed in, such as `E:/Foundry/Foundry Virtual Tabletop` |
| `TEST_DATABASE_URL` | `test:integration` | Postgres URL of a database whose name ends in `_test` and differs from the one in `DATABASE_URL`. **It is emptied on every run.** With `docker-compose.yml`: `postgres://dungeon:dungeon@127.0.0.1:5434/dungeon_test` |

`dungeon_test` is created when the database volume is first made.

The phase 0 spikes read three of their own: `FOUNDRY_APP_DIR`, `FOUNDRY_DATA_DIR` and `MINUTES`. See [Other scripts](#other-scripts).

## npm scripts

### Running the game

| Command | What it does | Needs |
|---|---|---|
| `npm start` | Runs the service until Ctrl+C | `.env`, `db:up`, `browser:install`, Foundry with a launched world |
| `npm run module:install` | Builds the module and copies it into `Data/modules/claude-dungeon-master`. Nothing else in Foundry's folder is written. Give the folder with `-- <user data folder>`, or set `FOUNDRY_DATA_PATH` | Restart Foundry afterwards |
| `npm run browser:install` | Downloads the hidden browser (Chromium) into `node_modules` | After every `npm ci` |

### Database

| Command | What it does | Needs |
|---|---|---|
| `npm run db:up` | Starts Postgres in Docker and waits until it is ready | Docker Desktop running |
| `npm run db:down` | Stops Postgres and keeps its data | |
| `npm run db:migrate` | Applies new migrations. `npm start` does this too | `db:up`, `DATABASE_URL` |
| `npm run db:generate` | Writes a migration in `service/migrations` after a change to `service/src/db/schema.ts`. For development | |

### Checks and builds

| Command | What it does | Needs |
|---|---|---|
| `npm run check` | `typecheck`, `lint`, `test` and `build` | No database, no Foundry |
| `npm run typecheck` | Type check of every part | |
| `npm run lint` | ESLint, where a warning fails. `-- --fix` repairs what it can | |
| `npm test` | Unit tests. `-- <part of a file name>` runs only those files | |
| `npm run build` | Writes the installable module to `module/dist/claude-dungeon-master`, for Foundry 13 and `dnd5e` 5.2.5 | |
| `npm run test:integration` | Tests against the real Postgres, and the real Claude libraries against a fake API on this PC. No model is called | `db:up`, `.env` |
| `npm run test:e2e` | Builds, then tests against your installed Foundry, with the fake DM, for a few minutes. **Close Foundry first.** Makes a world `dungeon-test`, removes it afterwards, and leaves the module installed | `browser:install`, `db:up`, `FOUNDRY_DATA_PATH`, `FOUNDRY_APP_PATH` |

## Other scripts

You do not normally run these yourself.

| Script | Used for |
|---|---|
| `node scripts/run-from-real-path.mjs <JavaScript file> [arguments]` | Runs a tool from the folder as the file system spells it. Windows can start a shell in `e:\` instead of `E:\`, which breaks Vitest. The test and `db:migrate` scripts use it |
| `scripts/install-browser.mjs` | Behind `browser:install` |
| `module/build/install-cli.ts` | Behind `module:install` |
| `npm run build --workspace @dungeon/module` | Builds the module alone |

`spikes/phase0/` holds throwaway experiments from phase 0, with their own `package.json` (`install-world`, `server`, `probe`, `soak`). The product does not use them. To run one, follow [its README](spikes/phase0/README.md). `FOUNDRY_APP_DIR` and `FOUNDRY_DATA_DIR` override where they look for Foundry, and `MINUTES` how long `soak` runs.

## Layout

- `shared/`: the messages between service and module, as Zod schemas. To add a command, add an entry to `shared/src/commands.ts`.
- `service/`: the Node service: the keeper that holds the DM's browser (`keeper/`), the DM's turns, prompt, tools and model providers (`dm/`), and the database (`db/`).
- `module/`: the Foundry module.
- `e2e/`: tests that drive the real Foundry.
- `scripts/`: helpers for the npm scripts.
- `spikes/`: throwaway phase 0 code, outside the workspaces and the checks.

## Licences

The rules and monsters the DM looks up in the `dnd5e` system's own 2014 compendiums come from the SRD 5.1. This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode. None of it is in this repository.

## Art and audio accounts

The OpenArt and SFX Engine MCP servers are only needed for art and audio. They are already added and kept disabled: enable them through `/mcp` when that work starts, and disable them again afterwards. If `/mcp` does not list them in this folder, add them:

    claude mcp add --transport http openart https://mcp.openart.ai/mcp
    claude mcp add --transport http sfx-engine https://api.sfxengine.com/mcp
