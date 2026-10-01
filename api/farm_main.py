from __future__ import annotations

import math
import os
import tempfile
from datetime import date, datetime, timedelta
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request
from openpyxl import load_workbook
from starlette.concurrency import run_in_threadpool

app = FastAPI(title="AMS AgriPro pig farm management")


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ready"}


@app.post("/api/import-sowcard")
async def import_sowcard(
    request: Request,
    filename: str = Query(..., min_length=1, max_length=255),
) -> dict[str, object]:
    if Path(filename).suffix.lower() != ".xlsx":
        raise HTTPException(status_code=415, detail="Choose an .xlsx sowcard workbook.")

    descriptor, path_text = tempfile.mkstemp(prefix="ams-agripro-sowcard-", suffix=".xlsx")
    path = Path(path_text)
    try:
        received_bytes = 0
        with os.fdopen(descriptor, "wb") as destination:
            async for chunk in request.stream():
                if chunk:
                    destination.write(chunk)
                    received_bytes += len(chunk)
        if not received_bytes:
            raise HTTPException(status_code=400, detail="The selected sowcard is empty.")
        try:
            return await run_in_threadpool(parse_sowcard, path, filename)
        except (OSError, ValueError, KeyError, IndexError) as error:
            raise HTTPException(status_code=422, detail=f"Could not read the sowcard: {error}") from error
    finally:
        path.unlink(missing_ok=True)


def parse_sowcard(path: Path, filename: str) -> dict[str, object]:
    workbook = load_workbook(path, read_only=True, data_only=False)
    sows: list[dict[str, object]] = []
    for sheet in workbook.worksheets:
        if sheet.title.strip().upper() == "LIVESTOCK":
            continue
        if str(sheet.cell(1, 3).value or "").strip().upper() != "EARTAG":
            continue
        ear_tag = clean_text(sheet.cell(1, 4).value) or sheet.title.strip()
        if not ear_tag or ear_tag.strip().upper() in {"X", "NONE"}:
            continue
        cycle_records: list[dict[str, object]] = []
        for row_index in range(14, sheet.max_row + 1):
            heat_date = excel_date(sheet.cell(row_index, 3).value)
            mating_date = excel_date(sheet.cell(row_index, 4).value)
            farrowing_value = sheet.cell(row_index, 10).value
            farrowing_date = excel_date(farrowing_value)
            remarks = clean_text(sheet.cell(row_index, 11).value)
            weaning_date = excel_date(sheet.cell(row_index, 12).value)
            boar = clean_text(sheet.cell(row_index, 5).value)
            if not any((heat_date, mating_date, farrowing_value, remarks, boar)):
                continue
            cycle_records.append({
                "heatDate": heat_date,
                "matingDate": mating_date,
                "boarId": boar,
                "feedReminder": add_days(mating_date, 60),
                "lateGestationReminder": add_days(mating_date, 75),
                "farrowingReminder": add_days(mating_date, 114),
                "farrowingDate": farrowing_date,
                "farrowingOutcome": clean_text(farrowing_value) if not farrowing_date else "",
                "remarks": remarks,
                "weaningDate": weaning_date or add_days(farrowing_date, 28),
            })
        sows.append({
            "id": f"sow-{len(sows) + 1}",
            "earTag": ear_tag,
            "sireId": clean_text(sheet.cell(1, 2).value),
            "damId": clean_text(sheet.cell(2, 2).value),
            "breed": clean_text(sheet.cell(2, 4).value),
            "dateOfBirth": excel_date(sheet.cell(3, 2).value),
            "origin": clean_text(sheet.cell(3, 4).value),
            "birthWeightKg": parse_weight(sheet.cell(1, 8).value),
            "weaningWeightKg": parse_weight(sheet.cell(2, 8).value),
            "arrivalWeightKg": parse_weight(sheet.cell(3, 8).value),
            "currentWeightKg": parse_weight(sheet.cell(4, 2).value),
            "teatCount": parse_integer(sheet.cell(5, 2).value),
            "farrowSureDate": excel_date(sheet.cell(6, 2).value),
            "productionRecords": cycle_records,
            "recordStatus": "needs-review",
            "sourceSheet": sheet.title,
        })

    if not sows:
        workbook.close()
        raise ValueError("No sow cards with EARTAG fields were found.")

    livestock: dict[str, int] = {}
    stock_sheet = workbook["LIVESTOCK"] if "LIVESTOCK" in workbook.sheetnames else None
    if stock_sheet:
        categories = [clean_text(stock_sheet.cell(3, column).value) for column in range(1, 10)]
        for category, raw_count in zip(categories, range(1, 10)):
            count = parse_integer(stock_sheet.cell(4, raw_count).value)
            if category and count is not None:
                livestock[category] = count
    workbook.close()

    return {
        "sourceFile": filename,
        "sowCount": len(sows),
        "breedingRecordCount": sum(len(sow["productionRecords"]) for sow in sows),
        "sows": sows,
        "livestockSnapshot": livestock,
        "snapshotStatus": "historical-review-required",
    }


def clean_text(value: object) -> str:
    if value is None:
        return ""
    result = str(value).strip()
    return "" if result.upper() in {"X", "NONE"} else result


def excel_date(value: object) -> str:
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, str):
        normalized = value.strip()
        for format_string in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y"):
            try:
                return datetime.strptime(normalized, format_string).date().isoformat()
            except ValueError:
                continue
    return ""


def add_days(value: str, days: int) -> str:
    if not value:
        return ""
    try:
        return (date.fromisoformat(value) + timedelta(days=days)).isoformat()
    except ValueError:
        return ""


def parse_weight(value: object) -> float | None:
    if value is None:
        return None
    try:
        number = float(str(value).strip().upper().replace("KG", "").replace(",", ".").strip())
        return number if math.isfinite(number) and number > 0 else None
    except ValueError:
        return None


def parse_integer(value: object) -> int | None:
    if value is None:
        return None
    try:
        return int(float(value))
    except (ValueError, TypeError):
        return None
