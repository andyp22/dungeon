# Phase 0 spikes

Throwaway code that answered the phase 0 questions. Findings: [docs/spikes/phase-0.md](../../docs/spikes/phase-0.md). Do not build on it.

Needs Foundry closed. Paths default to this PC; override with `FOUNDRY_APP_DIR` and `FOUNDRY_DATA_DIR`. It writes only the `dungeon-spike` world and module.

    npm install
    PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium    # PowerShell: $env:PLAYWRIGHT_BROWSERS_PATH=0 first
    npm run install-world
    npm run server          # leave running; then in a second terminal:
    node setup.mjs          # users, 2014 rules, content with marked secrets
    node probe.mjs          # canvas, bridge, mechanics, roll card, secrecy
    node followup.mjs       # permissions, move and delete
    node recheck.mjs        # hidden rolls, blind totals, wall and light deletes
    npm run soak            # 30 minutes; MINUTES overrides
    node restart.mjs        # stop the server first; it starts its own
