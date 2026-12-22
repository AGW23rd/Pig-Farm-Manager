# Notes for working on this project

- Rules about pigs, dates, money and feed go in `src/rules.ts`, which has no screens, and each gets a test in `tests/`. The server uses them too.
- Every change to the farm goes through `change(...)`. `src/sync.ts` works out what to send, so keep records in lists with an `id`.
- What a worker may see or do is decided in `server/api.ts`. Hiding a button is not enough.
- Feed in store is sent as an amount added or taken, never as a total, so two phones cannot overwrite each other.
- Old saves and backups must still open: `readFarm` upgrades them.
- Sow cards: report doubtful data; never drop it silently.
- Never commit real farm records. `src/example.ts` is invented.
- Run `npm run lint`, `npm test` and `npm run build` before a pull request.
