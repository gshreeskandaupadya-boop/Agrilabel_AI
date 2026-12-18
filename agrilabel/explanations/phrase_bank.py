"""Loader and lookup helpers for the fixed multilingual phrase bank."""

from __future__ import annotations

import json
from functools import lru_cache
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Optional

DEFAULT_PHRASE_BANK_PATH = (
    Path(__file__).resolve().parents[2] / "assets" / "phrase_bank" / "phrases.json"
)


@dataclass(frozen=True)
class LanguagePack:
    """Templates and review status metadata for one UI language."""

    code: str
    language_name: str
    review_status: str
    reviewer: Optional[str]
    phrases: Dict[str, str]


@dataclass(frozen=True)
class PhraseBank:
    """In-memory phrase bank loaded from JSON without external translation APIs."""

    version: str
    languages: Dict[str, LanguagePack]


@lru_cache(maxsize=4)
def load_phrase_bank(path: Optional[Path] = None) -> PhraseBank:
    """Load the reviewed/pending phrase bank JSON file."""
    target = path or DEFAULT_PHRASE_BANK_PATH
    raw = json.loads(target.read_text(encoding="utf-8"))
    langs: Dict[str, LanguagePack] = {}
    for code, entry in raw.get("languages", {}).items():
        langs[code] = LanguagePack(
            code=code,
            language_name=entry.get("language_name", code),
            review_status=entry.get("review_status", "PENDING_NATIVE_REVIEW"),
            reviewer=entry.get("reviewer"),
            phrases=dict(entry.get("phrases", {})),
        )
    return PhraseBank(version=raw.get("version", "1.0.0"), languages=langs)


def get_phrase(
    key: str,
    language: str = "en",
    phrase_bank: Optional[PhraseBank] = None,
) -> str:
    """Look up a fixed phrase in the requested language, falling back to English."""
    bank = phrase_bank or load_phrase_bank()
    pack = bank.languages.get(language) or bank.languages.get("en")
    if pack and key in pack.phrases:
        return pack.phrases[key]
    en_pack = bank.languages.get("en")
    if en_pack and key in en_pack.phrases:
        return en_pack.phrases[key]
    return key


def get_review_status_note(
    language: str = "en",
    phrase_bank: Optional[PhraseBank] = None,
) -> str:
    """Return an honest disclosure of whether the language's templates are native-reviewed."""
    bank = phrase_bank or load_phrase_bank()
    pack = bank.languages.get(language)
    if not pack:
        return f"Phrase templates for '{language}' are unavailable; using English fallback."
    if pack.review_status == "REVIEWED_APPROVED" and pack.reviewer:
        return f"{pack.language_name} phrase templates reviewed by {pack.reviewer}."
    return (
        f"Limitation: {pack.language_name} UI templates are currently marked "
        f"'{pack.review_status}' and require native-speaker verification."
    )
