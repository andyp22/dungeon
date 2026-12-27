# Claude Dungeon Master for FoundryVTT

Claude runs a D&D 5e (2014 rules) game inside FoundryVTT. Nothing is built yet: this is the starter kit.

## You need

- FoundryVTT (licensed, on this PC) with the `dnd5e` system
- Node, Docker Desktop, Claude Code
- OpenArt and SFX Engine accounts, for art and audio

## Start

1. Make the first commit on `main` (the only one made there), and add a private remote if you want pull requests:

       git add -A
       git commit -m "Add starter kit"

2. Connect the art and audio servers:

       claude mcp add --transport http openart https://mcp.openart.ai/mcp
       claude mcp add --transport http sfx-engine https://api.sfxengine.com/mcp

3. Open this folder in Claude Code, sign in to both through `/mcp`, and say: **Do phase 0 of docs/plan.md**

The design is in [docs/plan.md](docs/plan.md).
