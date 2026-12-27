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

2. Open this folder in Claude Code and say: **Do phase 0 of docs/plan.md**

The OpenArt and SFX Engine MCP servers are only needed for art and audio. They are already added and kept disabled: enable them through `/mcp` when that work starts, and disable them again afterwards. If `/mcp` does not list them in this folder, add them:

    claude mcp add --transport http openart https://mcp.openart.ai/mcp
    claude mcp add --transport http sfx-engine https://api.sfxengine.com/mcp

The design is in [docs/plan.md](docs/plan.md).
