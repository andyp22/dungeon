# Claude Dungeon Master for FoundryVTT

Claude is the Dungeon Master of a D&D 5e (2014 rules) game played inside FoundryVTT: one human player with AI companions now, multiplayer later. It is a Foundry module plus a local Node service.

Approved design: `docs/plan.md`. Read it before changing anything.

## Hard rules

- Work only inside this repository. Anything outside it needs the user's permission. Already approved: Docker containers and volumes for this project, npm downloads, temporary files in the session scratchpad, installing the built module into the Foundry data folder, the service copying the maps it uses into `Data/assets/claude-dungeon-master/maps/` there, a disposable test world, one lasting world "Book maps to prepare" (its scenes hold the user's work: commands only add to them, and never change, delete or wipe any), and reading `E:\Git\paranoia` as a pattern reference (never editing it).
- Never change or delete the user's existing Foundry worlds.
- Keep caches inside the repo: the npm cache is `.npm-cache/` (set in `.npmrc`); install Playwright browsers with `PLAYWRIGHT_BROWSERS_PATH=0`.
- Never commit book text or anything derived from a book, maps the user does not own the rights to share, or Foundry's own code. Books and adventure PDFs belong in `reference/`, imported and derived files in `data/` (both gitignored). One approved exception: the 2014 encounter XP thresholds by level are numbers in the code.
- The repository is private. Generated art and audio that do not derive from a book are committed.
- Never spend OpenArt or SFX Engine credits without showing the cost and getting a yes.
- Test Driven Development: write a failing test, see it fail for the right reason, write the minimum code, refactor. Tests never call a real model; use the fake DM provider.
- Use targeted tests during steps and iteration rounds, full test suite on phase verification.
- Foundry owns the mechanics, Claude (the DM) owns the story. Dice and game state change only through typed, tested tools, and every command is idempotent. No arbitrary script execution.
- GM-only data never reaches a player client. Every database query is scoped by world and user. One approved exception: libraries imported for the whole PC (maps and book adventures) have no world or user; a game reaches an adventure only through its own campaign record, which has both.
- The user is also the player: preparing or importing content must not print spoilers to them.
- Keep `README.md` up to date in the same branch as the change: how to use the application, how to use every `package.json` script, any other script that can be run, and every environment variable with the kind of value it takes (never a real secret). Keep `.env.example` in step.
- At the end of each development phase, write `verifications/verification-phase-<n>.md`: a checklist the user follows to check that phase's work by hand in Foundry (setup, numbered sections with what to do and what should happen, what to report if it fails), without spoilers. Commit it with the phase, and update it when later changes to the phase alter what the user should see.
- Never commit on or work from `main`. All work goes on feature branches, one per phase (`feat/<topic>`), and reaches `main` only through pull requests that the user creates and merges.
- Do not commit unless you are the main session. The main session may push finished feature branches (never `main`) to `origin`.

## Stack

TypeScript strict, Vite (module), Node service, Zod, Drizzle, Postgres in Docker Compose (host port 5434, as Paranoia uses 5433), Vitest, Playwright. Windows 10 host; scripts in `package.json` must work on Windows and Linux.
