# AMS AgriPro farm app

**One app for both farms: what to do today, everything that happened, and the monthly report ready.**

[![checks](https://github.com/AGW23rd/Pig-Farm-Manager/actions/workflows/checks.yml/badge.svg)](https://github.com/AGW23rd/Pig-Farm-Manager/actions/workflows/checks.yml)

![The Today page](screenshots/today.png)

*The pictures show the built-in example farm. Nothing in it is real.*

## What it does

- **Installs on Android and iPhone** from a link, without an app store, and opens without a signal.
- **Shared:** everyone sees the same records. Changes made without a signal are sent later.
- **Morning notifications:** each phone is told what has to be done that day.
- **Today and Dates:** farrowings, vaccinations, weanings, heat checks, and any date you add.
- **Log:** a diary of both farms, with who did it.
- **Sows:** one card each, with her litters and how she compares with the herd.
- **Herd:** head counts per farm, and pigs moved, sold or died in between.
- **Reports:** weekly (Sunday to Saturday), monthly and yearly reports write and store themselves. Save any report as Word, Excel or PDF, and keep older files beside it.
- **Medicine withdrawal, feed and money**, as before.

Directors see everything. The farm manager sees everything except money: reports reach that phone with the money taken out. Farm assistants record and see farm work, but not money, prices or reports. The server enforces this, not only the screens.

<img src="screenshots/phone.png" width="300" alt="The Today page on a phone">

## Put it online

You need this repository and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account.

1. In Cloudflare, open **Workers & Pages**, choose **Create**, then **Import a repository**, and pick this one.
2. Set the build command to `npm run build` and the deploy command to `npx wrangler deploy`. Deploy. The database is created for you.
3. In the new Worker, open **Settings**, then **Variables and Secrets**. Add a **Secret** named `SETUP_CODE`: at least 8 letters or numbers that nobody could guess.
4. Open the app's address, choose **I am setting up the farm for the first time**, and type that code and your name. It works once.
5. Under **Team**, invite the others. Each gets their own code to use once.

Later changes to the `main` branch go online by themselves. If every director loses their phone, change `SETUP_CODE` in Cloudflare to a new one and use it to come back in.

## Records

They live in the Cloudflare database, with a copy on each phone. A director can also save a backup file under **Settings**; do this once a month. **Never commit real farm records to this repository.**

## For developers

| Part | File |
|---|---|
| Rules: jobs, herd, sows, diary, feed, money | `src/rules.ts` |
| Reports | `src/report.ts`, `src/docx-export.ts` |
| Changes that phones share | `src/sync.ts`, `src/shared.ts` |
| Server: people, access, records | `server/api.ts` |
| Morning notifications and the finished reports | `server/daily.ts`, `server/push.ts` |
| Excel sow cards | `src/sowcard-import.ts` |

```sh
npm install
npm run dev        # the app alone, records on this device only
npm run build && npx wrangler dev   # the whole thing, with SETUP_CODE in a file called .dev.vars
npm test
```

You need Node.js 22.18 or newer. The sow routine can be changed in Settings. Follow your vet's advice and the medicine label for vaccines and withdrawal times.
