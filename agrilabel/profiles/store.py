"""Local multi-profile registry stored offline under outputs/profiles/.

Security properties:
- 4-digit PINs are never stored in plaintext. Each profile uses a fresh 16-byte
  cryptographic random salt with PBKDF2-HMAC-SHA256 (200,000 iterations).
- Comparison uses hmac.compare_digest() to avoid timing leaks.
- 5 consecutive wrong PINs trigger a persisted 60-second lockout stored on disk
  so page refreshes or app restarts do not bypass the lockout.
- Profile IDs are validated as canonical UUID4 hex strings before constructing
  per-profile SQLite paths (no path traversal possible).
- Each profile has its own SQLite database (<uuid>.sqlite3); guest mode uses an
  ephemeral temporary directory wiped when the session ends.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import re
import sqlite3
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from agrilabel.database import init_db

DEFAULT_PROFILES_DIR = Path(__file__).resolve().parents[2] / "outputs" / "profiles"
PROFILES_INDEX_NAME = "profiles.json"
PBKDF2_ITERATIONS = 200_000
PIN_LOCKOUT_MAX_ATTEMPTS = 5
PIN_LOCKOUT_SECONDS = 60.0
VALID_LANGUAGES = frozenset({"en", "hi", "kn"})
VALID_TEXT_SCALES = (1.0, 1.15, 1.30)
VALID_AUDIO_RATES = (0.85, 1.0, 1.15)
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


@dataclass(frozen=True)
class ProfileSummary:
    """Safe, hash-free profile view for UI rendering."""

    profile_id: str
    name: str
    language: str
    text_scale: float
    audio_rate: float
    created_at: str
    failed_attempts: int
    lockout_until: float
    scan_count: int = 0


@dataclass(frozen=True)
class AuthResult:
    """Result of checking a profile PIN."""

    ok: bool
    status: str  # "ok" | "wrong_pin" | "locked" | "not_found" | "invalid_pin"
    remaining_seconds: int = 0
    attempts_left: int = PIN_LOCKOUT_MAX_ATTEMPTS
    profile: Optional[ProfileSummary] = None


def is_valid_pin(pin: str) -> bool:
    """Return True iff pin is strictly 4 ASCII digits."""
    return isinstance(pin, str) and len(pin) == 4 and pin.isascii() and pin.isdigit()


def _validate_profile_id(profile_id: str) -> str:
    if not isinstance(profile_id, str) or not _UUID_RE.match(profile_id):
        raise ValueError("Invalid profile identifier.")
    return profile_id


def hash_pin(pin: str, salt_hex: Optional[str] = None) -> Tuple[str, str]:
    """Derive a salted PBKDF2-HMAC-SHA256 hash for a 4-digit PIN."""
    if not is_valid_pin(pin):
        raise ValueError("PIN must be exactly 4 digits.")
    if salt_hex is None:
        salt_bytes = os.urandom(16)
        salt_hex = salt_bytes.hex()
    else:
        salt_bytes = bytes.fromhex(salt_hex)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        pin.encode("utf-8"),
        salt_bytes,
        PBKDF2_ITERATIONS,
    )
    return salt_hex, digest.hex()


def verify_pin_hash(pin: str, salt_hex: str, expected_hash_hex: str) -> bool:
    """Verify a candidate PIN in constant time."""
    if not is_valid_pin(pin) or not salt_hex or not expected_hash_hex:
        return False
    try:
        _, candidate_hex = hash_pin(pin, salt_hex=salt_hex)
    except ValueError:
        return False
    return hmac.compare_digest(candidate_hex, expected_hash_hex)


def _index_path(base_dir: Path | str) -> Path:
    return Path(base_dir) / PROFILES_INDEX_NAME


def _read_registry(base_dir: Path | str) -> List[Dict[str, Any]]:
    idx = _index_path(base_dir)
    if not idx.is_file():
        return []
    try:
        raw = json.loads(idx.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    profiles = raw.get("profiles", []) if isinstance(raw, dict) else []
    return [p for p in profiles if isinstance(p, dict) and _UUID_RE.match(str(p.get("id", "")))]


def _write_registry(records: List[Dict[str, Any]], base_dir: Path | str) -> None:
    folder = Path(base_dir)
    folder.mkdir(parents=True, exist_ok=True)
    idx = _index_path(folder)
    tmp = folder / f".{PROFILES_INDEX_NAME}.{os.getpid()}.tmp"
    payload = json.dumps({"version": 1, "profiles": records}, indent=2, ensure_ascii=False)
    tmp.write_text(payload, encoding="utf-8")
    os.replace(tmp, idx)


def profile_db_path(profile_id: str, base_dir: Path | str = DEFAULT_PROFILES_DIR) -> Path:
    """Return the validated SQLite database path for a single local profile."""
    pid = _validate_profile_id(profile_id)
    folder = Path(base_dir).resolve()
    target = (folder / f"{pid}.sqlite3").resolve()
    if target.parent != folder:
        raise ValueError("Resolved profile database path escaped base directory.")
    return target


def count_profile_scans(profile_id: str, base_dir: Path | str = DEFAULT_PROFILES_DIR) -> int:
    """Return the number of saved scans for a profile without modifying its DB."""
    db_path = profile_db_path(profile_id, base_dir)
    if not db_path.is_file():
        return 0
    try:
        with sqlite3.connect(str(db_path)) as conn:
            row = conn.execute(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='scan_history'"
            ).fetchone()
            if not row or not row[0]:
                return 0
            cnt = conn.execute("SELECT COUNT(*) FROM scan_history").fetchone()
            return int(cnt[0]) if cnt else 0
    except sqlite3.Error:
        return 0


def _to_summary(record: Dict[str, Any], base_dir: Path | str) -> ProfileSummary:
    pid = str(record["id"])
    return ProfileSummary(
        profile_id=pid,
        name=str(record.get("name", "Profile")),
        language=str(record.get("language", "en")) if record.get("language") in VALID_LANGUAGES else "en",
        text_scale=float(record.get("text_scale", 1.0)),
        audio_rate=float(record.get("audio_rate", 1.0)),
        created_at=str(record.get("created_at", "")),
        failed_attempts=int(record.get("failed_attempts", 0)),
        lockout_until=float(record.get("lockout_until", 0.0)),
        scan_count=count_profile_scans(pid, base_dir),
    )


def list_profiles(base_dir: Path | str = DEFAULT_PROFILES_DIR) -> List[ProfileSummary]:
    """List local profiles (safe summaries without salts or hashes)."""
    return [_to_summary(rec, base_dir) for rec in _read_registry(base_dir)]


def get_profile_summary(
    profile_id: str,
    base_dir: Path | str = DEFAULT_PROFILES_DIR,
) -> Optional[ProfileSummary]:
    """Fetch a single profile summary by UUID."""
    try:
        pid = _validate_profile_id(profile_id)
    except ValueError:
        return None
    for rec in _read_registry(base_dir):
        if rec.get("id") == pid:
            return _to_summary(rec, base_dir)
    return None


def create_profile(
    name: str,
    pin: str,
    *,
    language: str = "en",
    text_scale: float = 1.0,
    audio_rate: float = 1.0,
    base_dir: Path | str = DEFAULT_PROFILES_DIR,
) -> ProfileSummary:
    """Create a new local profile with a salted PBKDF2 PIN hash and isolated SQLite DB."""
    clean_name = " ".join(str(name).split())[:48]
    if not clean_name:
        raise ValueError("Please enter a profile name.")
    if not is_valid_pin(pin):
        raise ValueError("PIN must be exactly 4 digits.")
    lang = language if language in VALID_LANGUAGES else "en"
    scale = float(text_scale) if float(text_scale) in VALID_TEXT_SCALES else 1.0
    rate = float(audio_rate) if float(audio_rate) in VALID_AUDIO_RATES else 1.0

    pid = str(uuid.uuid4())
    salt_hex, hash_hex = hash_pin(pin)
    record: Dict[str, Any] = {
        "id": pid,
        "name": clean_name,
        "pin_salt": salt_hex,
        "pin_hash": hash_hex,
        "kdf": "pbkdf2_hmac_sha256",
        "iterations": PBKDF2_ITERATIONS,
        "language": lang,
        "text_scale": scale,
        "audio_rate": rate,
        "failed_attempts": 0,
        "lockout_until": 0.0,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    records = _read_registry(base_dir)
    records.append(record)
    _write_registry(records, base_dir)
    init_db(profile_db_path(pid, base_dir))
    return _to_summary(record, base_dir)


def _check_and_update_lockout(
    record: Dict[str, Any],
    pin: str,
    records: List[Dict[str, Any]],
    base_dir: Path | str,
    now_ts: float,
) -> AuthResult:
    lockout_until = float(record.get("lockout_until", 0.0))
    if lockout_until > now_ts:
        remaining = max(1, math.ceil(lockout_until - now_ts))
        return AuthResult(
            ok=False,
            status="locked",
            remaining_seconds=remaining,
            attempts_left=0,
            profile=_to_summary(record, base_dir),
        )

    # Clear an expired lockout before evaluating a fresh attempt.
    if lockout_until > 0.0 and now_ts >= lockout_until:
        record["failed_attempts"] = 0
        record["lockout_until"] = 0.0

    if not is_valid_pin(pin):
        _write_registry(records, base_dir)
        attempts_left = max(0, PIN_LOCKOUT_MAX_ATTEMPTS - int(record.get("failed_attempts", 0)))
        return AuthResult(
            ok=False,
            status="invalid_pin",
            attempts_left=attempts_left,
            profile=_to_summary(record, base_dir),
        )

    ok = verify_pin_hash(
        pin,
        str(record.get("pin_salt", "")),
        str(record.get("pin_hash", "")),
    )
    if ok:
        record["failed_attempts"] = 0
        record["lockout_until"] = 0.0
        _write_registry(records, base_dir)
        init_db(profile_db_path(str(record["id"]), base_dir))
        return AuthResult(
            ok=True,
            status="ok",
            attempts_left=PIN_LOCKOUT_MAX_ATTEMPTS,
            profile=_to_summary(record, base_dir),
        )

    failed = int(record.get("failed_attempts", 0)) + 1
    record["failed_attempts"] = failed
    if failed >= PIN_LOCKOUT_MAX_ATTEMPTS:
        record["lockout_until"] = now_ts + PIN_LOCKOUT_SECONDS
        _write_registry(records, base_dir)
        return AuthResult(
            ok=False,
            status="locked",
            remaining_seconds=int(math.ceil(PIN_LOCKOUT_SECONDS)),
            attempts_left=0,
            profile=_to_summary(record, base_dir),
        )

    _write_registry(records, base_dir)
    return AuthResult(
        ok=False,
        status="wrong_pin",
        attempts_left=max(0, PIN_LOCKOUT_MAX_ATTEMPTS - failed),
        profile=_to_summary(record, base_dir),
    )


def authenticate_profile(
    profile_id: str,
    pin: str,
    *,
    base_dir: Path | str = DEFAULT_PROFILES_DIR,
    now: Optional[float] = None,
) -> AuthResult:
    """Authenticate a local profile PIN with persisted 5-try / 60-second lockout."""
    try:
        pid = _validate_profile_id(profile_id)
    except ValueError:
        return AuthResult(ok=False, status="not_found")
    now_ts = time.time() if now is None else float(now)
    records = _read_registry(base_dir)
    for rec in records:
        if rec.get("id") == pid:
            return _check_and_update_lockout(rec, pin, records, base_dir, now_ts)
    return AuthResult(ok=False, status="not_found")


def update_profile_prefs(
    profile_id: str,
    *,
    language: Optional[str] = None,
    text_scale: Optional[float] = None,
    audio_rate: Optional[float] = None,
    base_dir: Path | str = DEFAULT_PROFILES_DIR,
) -> Optional[ProfileSummary]:
    """Persist language, text size, or speech rate preferences for a profile."""
    try:
        pid = _validate_profile_id(profile_id)
    except ValueError:
        return None
    records = _read_registry(base_dir)
    for rec in records:
        if rec.get("id") == pid:
            if language is not None and language in VALID_LANGUAGES:
                rec["language"] = language
            if text_scale is not None and float(text_scale) in VALID_TEXT_SCALES:
                rec["text_scale"] = float(text_scale)
            if audio_rate is not None and float(audio_rate) in VALID_AUDIO_RATES:
                rec["audio_rate"] = float(audio_rate)
            _write_registry(records, base_dir)
            return _to_summary(rec, base_dir)
    return None


def change_profile_pin(
    profile_id: str,
    current_pin: str,
    new_pin: str,
    *,
    base_dir: Path | str = DEFAULT_PROFILES_DIR,
    now: Optional[float] = None,
) -> AuthResult:
    """Change a profile PIN after verifying the current PIN under lockout rules."""
    auth = authenticate_profile(profile_id, current_pin, base_dir=base_dir, now=now)
    if not auth.ok:
        return auth
    if not is_valid_pin(new_pin):
        return AuthResult(
            ok=False,
            status="invalid_pin",
            attempts_left=PIN_LOCKOUT_MAX_ATTEMPTS,
            profile=auth.profile,
        )
    records = _read_registry(base_dir)
    for rec in records:
        if rec.get("id") == profile_id:
            salt_hex, hash_hex = hash_pin(new_pin)
            rec["pin_salt"] = salt_hex
            rec["pin_hash"] = hash_hex
            rec["failed_attempts"] = 0
            rec["lockout_until"] = 0.0
            _write_registry(records, base_dir)
            return AuthResult(ok=True, status="ok", profile=_to_summary(rec, base_dir))
    return AuthResult(ok=False, status="not_found")


def delete_profile(
    profile_id: str,
    *,
    base_dir: Path | str = DEFAULT_PROFILES_DIR,
) -> bool:
    """Delete a local profile and its isolated SQLite database file."""
    try:
        pid = _validate_profile_id(profile_id)
    except ValueError:
        return False
    records = _read_registry(base_dir)
    remaining = [rec for rec in records if rec.get("id") != pid]
    if len(remaining) == len(records):
        return False
    _write_registry(remaining, base_dir)
    db_path = profile_db_path(pid, base_dir)
    for suffix in ("", "-wal", "-shm"):
        candidate = Path(f"{db_path}{suffix}")
        if candidate.is_file():
            try:
                candidate.unlink()
            except OSError:
                pass
    return True
