# Xclipsen Bot

Discord bot for Hypixel SkyBlock: mayor, mining and weather alerts, player lookups, pest
calculators, `/tts` and `/music`, plus the chat bridge and account linking for the
Xclipsen Minecraft mod. What each command does is in `docs/BOT_DOCUMENTATION.md`; update
it together with the code.

The owner's global agent rules apply for branches, pull requests and merging.

## Layout

- `src/index.js` wires the client, features and events; `src/features/` has one module per
  feature, `src/config/` commands, help texts and settings, `src/storage/store.js` the JSON
  state, `src/utils/` shared helpers, `src/namehistory-api/` the name history lookup.
- `tts-service/`: Python service for `/tts`, only reachable from the bot.
- `deploy/apikey/`: host watcher behind the owner-only `/apikey` command.
- `docker-compose.yml`: two services, the bot and `tts`.

## Build and test

- Node 22.12 or newer, CommonJS, npm: `npm install`, `npm start`.
- `DISCORD_TOKEN=test-token npm run check` checks the syntax and runs `test/*.test.js`
  without network access.
- After changes in `tts-service/`: `python -m pytest` there, in a Python 3.12 environment
  with `requirements-dev.txt` (setup in `tts-service/README.md`; it pulls in torch, so put
  the environment in `/var/tmp`, not `/tmp`).
- There is no GitHub CI and no test instance. Never start a second bot with the live token.

## Secrets and data

- Secrets live in `.env` (keys in `.env.example`), state in `data/`. Never commit, print or
  copy either of them.
- `/apikey` replaces the Hypixel key of the bot **and** of Sweepline and the mod backend. A
  change to `src/features/apiKey.js` or `deploy/apikey/` affects all three.

## Live

This repo is public: no hosts, ports, live paths or deploy steps in here. They are in
`SERVICES.md` of the owner's private server-stacks repo. Deploy only the merged `main`.
