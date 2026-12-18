# Notes for working on this project

- Farm records live in the browser's local storage, under the key in `src/farm-data.ts`. Old saves must still open: `readFarm` upgrades them.
- Rules about pigs, dates, money and feed go in `src/rules.ts`, which has no screens, and each gets a test in `tests/`.
- Sow cards are read in the browser by `src/sowcard-import.ts`. Report doubtful data; never drop it silently.
- Never commit real farm records. `src/example.ts` is invented.
- Run `npm run lint`, `npm test` and `npm run build` before a pull request.
