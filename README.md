# AMS AgriPro Pig Management

A local-first pig-farm management app for herd lifecycle, sow breeding cards, animal health and withdrawal dates, feed, farm finances, and weekly/monthly reports. Farm records are stored in the current browser profile and do not automatically sync between browsers or devices.

## App preview

![AMS AgriPro Pig Management interface](screenshots/pig-management.png)

## Run locally

```sh
npm install
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
npm run dev
```

`npm run dev` starts the React UI at `http://127.0.0.1:5173` and the sowcard importer at `127.0.0.1:8000`. On macOS/Linux, use `.venv/bin/python -m pip install -r requirements.txt`.

Run `npm run lint` and `npm run build` to validate frontend changes.

## Sowcard import

The importer reads individual sow sheets and the livestock snapshot from an `.xlsx` workbook. Migrated sow records and historical stock totals are marked for review rather than treated as confirmed live inventory.

## Data and deployment

Farm records are held in browser local storage. This standalone app is not yet a multi-user service: managers using different phones or browsers will not see shared records. The API binds to loopback and should not be exposed on a public network. Do not commit farm exports, private data, or `.env` files.
