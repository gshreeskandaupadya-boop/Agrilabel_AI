"""Parameterized SQLite storage for local scan history (Member 1).

Stores scan metadata, structured extracted field JSON, and text summaries.
Never stores user images or personal information. All queries use ? parameter
binding to prevent SQL injection.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional

from agrilabel.schemas import FieldStatus, LabelScanResult
from config.settings import DEFAULT_DB_PATH


@dataclass(frozen=True)
class ScanHistoryEntry:
    """Single stored scan history row."""

    scan_id: str
    scan_date: str
    product_name: Optional[str]
    product_category: str
    scan_summary: str
    language: str
    conflicts_detected: int
    has_full_report: bool = False


def _connect(db_path: str | Path = DEFAULT_DB_PATH) -> sqlite3.Connection:
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    return sqlite3.connect(str(path))


def init_db(db_path: str | Path = DEFAULT_DB_PATH) -> None:
    """Create and migrate the scan_history table if needed."""
    with _connect(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS scan_history (
                scan_id TEXT PRIMARY KEY,
                scan_date TEXT NOT NULL,
                product_name TEXT,
                product_category TEXT NOT NULL,
                scan_summary TEXT NOT NULL,
                language TEXT NOT NULL,
                conflicts_detected INTEGER NOT NULL DEFAULT 0,
                scan_json TEXT
            )
            """
        )
        cols = {
            row[1]
            for row in conn.execute("PRAGMA table_info(scan_history)").fetchall()
        }
        if "scan_json" not in cols:
            conn.execute("ALTER TABLE scan_history ADD COLUMN scan_json TEXT")
        conn.commit()


def _build_scan_summary(scan: LabelScanResult) -> str:
    read_ok_count = sum(
        1 for f in scan.fields.values() if f.status == FieldStatus.READ_OK
    )
    total = len(scan.fields)
    return (
        f"{read_ok_count}/{total} core fields READ_OK; "
        f"conflicts={scan.conflicts_detected}"
    )


def insert_scan_summary(
    scan: LabelScanResult,
    db_path: str | Path = DEFAULT_DB_PATH,
) -> ScanHistoryEntry:
    """Insert or replace a scan summary + structured JSON record using parameterized SQL."""
    init_db(db_path)
    prod_field = scan.fields.get("product_name")
    product_name = (
        prod_field.value
        if prod_field and prod_field.value
        else None
    )
    summary = _build_scan_summary(scan)
    scan_json = scan.model_dump_json()

    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO scan_history (
                scan_id, scan_date, product_name, product_category,
                scan_summary, language, conflicts_detected, scan_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                scan.scan_id,
                scan.created_at,
                product_name,
                scan.product_category.value,
                summary,
                scan.language,
                scan.conflicts_detected,
                scan_json,
            ),
        )
        conn.commit()

    return ScanHistoryEntry(
        scan_id=scan.scan_id,
        scan_date=scan.created_at,
        product_name=product_name,
        product_category=scan.product_category.value,
        scan_summary=summary,
        language=scan.language,
        conflicts_detected=scan.conflicts_detected,
        has_full_report=True,
    )


def list_scan_history(
    db_path: str | Path = DEFAULT_DB_PATH,
    limit: int = 50,
) -> List[ScanHistoryEntry]:
    """Return recent scan history rows ordered newest first."""
    return search_scan_history(db_path=db_path, limit=limit)


def search_scan_history(
    query: str = "",
    category: str = "all",
    date_prefix: str = "",
    db_path: str | Path = DEFAULT_DB_PATH,
    limit: int = 50,
) -> List[ScanHistoryEntry]:
    """Search and filter saved scan history using strictly parameterized SQL."""
    init_db(db_path)
    where_clauses: List[str] = []
    params: List[object] = []

    clean_q = query.strip()
    if clean_q:
        where_clauses.append("COALESCE(product_name, '') LIKE ?")
        params.append(f"%{clean_q}%")

    clean_cat = category.strip().lower()
    if clean_cat and clean_cat != "all":
        where_clauses.append("LOWER(product_category) = ?")
        params.append(clean_cat)

    clean_date = date_prefix.strip()
    if clean_date:
        where_clauses.append("scan_date LIKE ?")
        params.append(f"{clean_date}%")

    sql = (
        "SELECT scan_id, scan_date, product_name, product_category, "
        "scan_summary, language, conflicts_detected, "
        "CASE WHEN scan_json IS NOT NULL AND scan_json != '' THEN 1 ELSE 0 END "
        "FROM scan_history"
    )
    if where_clauses:
        sql += " WHERE " + " AND ".join(where_clauses)
    sql += " ORDER BY scan_date DESC LIMIT ?"
    params.append(limit)

    with _connect(db_path) as conn:
        rows = conn.execute(sql, tuple(params)).fetchall()

    return [
        ScanHistoryEntry(
            scan_id=row[0],
            scan_date=row[1],
            product_name=row[2],
            product_category=row[3],
            scan_summary=row[4],
            language=row[5],
            conflicts_detected=int(row[6]),
            has_full_report=bool(row[7]),
        )
        for row in rows
    ]


def load_scan_by_id(
    scan_id: str,
    db_path: str | Path = DEFAULT_DB_PATH,
) -> Optional[LabelScanResult]:
    """Rehydrate a saved LabelScanResult from SQLite, returning None if missing or corrupt."""
    init_db(db_path)
    with _connect(db_path) as conn:
        row = conn.execute(
            "SELECT scan_json FROM scan_history WHERE scan_id = ?",
            (scan_id,),
        ).fetchone()
    if not row or not row[0]:
        return None
    try:
        return LabelScanResult.model_validate_json(row[0])
    except Exception:
        return None


def delete_scan(scan_id: str, db_path: str | Path = DEFAULT_DB_PATH) -> int:
    """Delete a single scan entry by scan_id. Returns deleted row count."""
    init_db(db_path)
    with _connect(db_path) as conn:
        cursor = conn.execute(
            "DELETE FROM scan_history WHERE scan_id = ?",
            (scan_id,),
        )
        conn.commit()
        return cursor.rowcount


def delete_all_history(db_path: str | Path = DEFAULT_DB_PATH) -> int:
    """Delete all stored scan history rows. Returns deleted row count."""
    init_db(db_path)
    with _connect(db_path) as conn:
        cursor = conn.execute("DELETE FROM scan_history")
        conn.commit()
        return cursor.rowcount
