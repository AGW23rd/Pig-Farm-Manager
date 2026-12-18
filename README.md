# AMS AgriPro Pig Farm Manager

**Know what to do on the farm today, and have the monthly report ready.**

[![checks](https://github.com/AGW23rd/Pig-Farm-Manager/actions/workflows/checks.yml/badge.svg)](https://github.com/AGW23rd/Pig-Farm-Manager/actions/workflows/checks.yml)

![The Today page: farrowings, vaccinations and weanings due, animals that must not be sold yet, and the herd count](screenshots/today.png)

*The pictures show the built-in example farm. Nothing in it is real.*

## What it does

- **Today:** matings turn into a job list with feed reminders, vaccinations, farrowings, weanings and heat checks.
- **Sows:** one card per sow with every litter, and averages for born alive, weaned and days between litters.
- **Medicine withdrawal:** shows which animals must not be sold yet, and asks before a sale goes through.
- **Feed:** how much is in store and about how many days it will last.
- **Money:** what came in and went out, month by month.
- **Reports:** weekly or monthly, with the herd trend and next month's dates to note. Print it, save a PDF or export Excel.

It works on a phone or a computer, and every change can be undone.

<img src="screenshots/phone.png" width="300" alt="The Today page on a phone">

## Start it

You need [Node.js](https://nodejs.org) 22.18 or newer.

```sh
npm install
npm run dev
```

Open <http://127.0.0.1:5173> and choose **Look around an example farm**.

`npm run build` makes a `dist` folder that any web host can serve. Once opened from a secure (https) address, the app also opens without a signal.

## Bring in Excel sow cards

Choose your `.xlsx` file under **Settings**. The app reads it on your device, shows how many sows it found, and lists anything that looks wrong before you add it.

Each sow needs her own sheet, named with her tag, holding an `EARTAG` label and a table with a `DATE MATED` heading. Rows and columns may sit in different places on different cards. Importing a newer file later fills in blanks and never overwrites what you typed in the app.

## Your records

Records stay in one browser on one device. They are not sent anywhere, and they are **not shared between phones**. Save a backup every week from **Settings**. To move to another device, open the backup there.

If you used version 1 to import sow cards, some sows may be missing or joined together. Save a backup, erase, and import the file again.

## For developers

| Part | File |
|---|---|
| Rules: jobs, withdrawal, feed, money, averages | `src/rules.ts` |
| Excel sow cards | `src/sowcard-import.ts` |
| Saved data and upgrades | `src/farm-data.ts` |
| Screens | `src/views.tsx`, `src/dialogs.tsx`, `src/Settings.tsx` |

`npm test` runs the rules, `npm run lint` checks the code. Do not commit real farm records.

The sow routine (days 21, 60, 75 and 100, farrowing at 114, weaning at 28) can be changed in Settings. Follow your vet's advice and the medicine label for vaccines and withdrawal times.
