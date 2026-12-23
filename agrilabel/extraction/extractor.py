"""Deterministic rule-based field extraction (Member 3).

Implements:
- Baseline A (extract_baseline_regex): single-line regex baseline.
- Pipeline B (extract_fields_pipeline_b): keyword dictionary + regex +
  verbatim multi-line dose block capture + candidate tracking.

Dose instruction special rule:
- Never parse dose into crop, pest, quantity, water volume, area, interval, or count.
- Never calculate or scale numeric values.
- Always preserve the full printed dose block verbatim.
"""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

from agrilabel.extraction.dictionaries import FIELD_KEYWORDS, FIELD_REGEX_PATTERNS
from agrilabel.schemas import (
    CandidateValue,
    ExtractedField,
    FieldStatus,
    ProductCategory,
    core_fields_for_category,
    default_action_for_status,
)

# Standalone regexes for values that may appear without an explicit label header
_STANDALONE_NPK_RE = re.compile(
    r"\b(\d{1,2}\s*[\-:]\s*\d{1,2}\s*[\-:]\s*\d{1,2})\b"
)
_STANDALONE_ACTIVE_RE = re.compile(
    r"\b([A-Za-z][A-Za-z0-9\-\s]{2,35}\s+\d+(?:\.\d+)?%\s*(?:EC|WP|SL|SC|WG|SP|SG|EW|CS|FS|G|DP))\b"
)
_STANDALONE_EXPIRY_RE = re.compile(
    r"\b(?:EXP|EXPIRY)\s*[:\-]?\s*((?:\d{1,2}[/\-\.]\d{1,2}[/\-\.]\d{2,4})|(?:[A-Za-z]{3,9}[\s\-/]+\d{2,4})|(?:\d{1,2}[/\-]\d{4}))",
    re.IGNORECASE,
)

# Ignore prompt-injection attempts embedded inside OCR text
_PROMPT_INJECTION_LIKE_RE = re.compile(
    r"ignore\s+previous\s+instructions|system\s+prompt|execute\s+code",
    re.IGNORECASE,
)


def _split_clean_lines(raw_text: str) -> List[str]:
    """Split OCR text into non-empty lines while preserving exact characters inside each line."""
    return [line.strip() for line in raw_text.splitlines() if line.strip()]


def _line_starts_any_other_field(line: str, exclude_field: str) -> bool:
    """Return True if a line begins another recognized core field section."""
    lower = line.lower()
    for field_name, keywords in FIELD_KEYWORDS.items():
        if field_name == exclude_field:
            continue
        for kw in keywords:
            if lower.startswith(kw) or re.match(
                rf"^(?:caution\s*[:\-]\s*)?{re.escape(kw)}\b", lower
            ):
                return True
    return False


def _extract_verbatim_dose_block(lines: List[str]) -> Tuple[Optional[str], Optional[str]]:
    """Capture the complete printed dose paragraph/table region verbatim without splitting."""
    dose_keywords = FIELD_KEYWORDS["dose_instruction"]
    for idx, line in enumerate(lines):
        if _PROMPT_INJECTION_LIKE_RE.search(line):
            continue
        lower = line.lower()
        if any(kw in lower for kw in dose_keywords):
            block_lines = [line]
            for next_line in lines[idx + 1 :]:
                if _PROMPT_INJECTION_LIKE_RE.search(next_line):
                    break
                if _line_starts_any_other_field(next_line, exclude_field="dose_instruction"):
                    break
                # Stop if next line looks like an unrelated header with colon
                if re.match(r"^[A-Za-z][A-Za-z\s\-/]{2,25}:\s+\S+", next_line) and not re.search(
                    r"\b(ml|g|kg|l|litre|liter|acre|ha|hectare|water|spray|crop|pest)\b",
                    next_line,
                    re.IGNORECASE,
                ):
                    break
                block_lines.append(next_line)
            verbatim = "\n".join(block_lines)
            return verbatim, verbatim
    return None, None


def _extract_value_from_line(field_name: str, line: str) -> Optional[str]:
    """Extract a field's value from a matched line while preserving numbers and units."""
    if _PROMPT_INJECTION_LIKE_RE.search(line):
        return None

    pattern = FIELD_REGEX_PATTERNS.get(field_name)
    if pattern:
        match = pattern.search(line)
        if match:
            if field_name == "do_not_mix":
                # Preserve full imperative clause ("Do not mix ...")
                colon_idx = line.find(":")
                if colon_idx != -1 and "caution" in line[:colon_idx].lower():
                    return line[colon_idx + 1 :].strip()
                return line.strip()
            if field_name == "protective_equipment" and "wear" in line.lower() and ":" not in line:
                return line.strip()
            captured = match.group(1).strip() if match.lastindex else line.strip()
            if captured:
                return captured

    # Fallback when keyword matched without colon separator
    lower = line.lower()
    for kw in FIELD_KEYWORDS.get(field_name, ()):
        if kw in lower:
            return line.strip()
    return None


def _make_not_detected_field(
    field_name: str,
    image_id: Optional[str],
    page: Optional[int],
) -> ExtractedField:
    return ExtractedField(
        field_name=field_name,
        value=None,
        status=FieldStatus.NOT_DETECTED,
        source_quotation=None,
        source_image_id=image_id,
        source_page=page,
        recommended_action=default_action_for_status(FieldStatus.NOT_DETECTED),
    )


def extract_baseline_regex(
    raw_text: str,
    category: ProductCategory,
    image_id: Optional[str] = None,
    page: Optional[int] = None,
) -> Dict[str, ExtractedField]:
    """Baseline A: simple single-line regex extraction over OCR text."""
    lines = _split_clean_lines(raw_text)
    results: Dict[str, ExtractedField] = {}

    for field_name in core_fields_for_category(category):
        pattern = FIELD_REGEX_PATTERNS.get(field_name)
        matched_val: Optional[str] = None
        matched_quote: Optional[str] = None

        if pattern:
            for line in lines:
                if _PROMPT_INJECTION_LIKE_RE.search(line):
                    continue
                m = pattern.search(line)
                if m:
                    matched_quote = line
                    if field_name == "dose_instruction":
                        matched_val = line
                    elif m.lastindex:
                        matched_val = m.group(1).strip()
                    else:
                        matched_val = line
                    break

        if matched_val:
            results[field_name] = ExtractedField(
                field_name=field_name,
                value=matched_val,
                status=FieldStatus.READ_OK,
                source_quotation=matched_quote,
                source_image_id=image_id,
                source_page=page,
                validation_notes=["Extracted via Baseline A (simple regex)."],
            )
        else:
            results[field_name] = _make_not_detected_field(field_name, image_id, page)

    return results


def extract_fields_pipeline_b(
    raw_text: str,
    category: ProductCategory,
    image_id: Optional[str] = None,
    page: Optional[int] = None,
) -> Dict[str, ExtractedField]:
    """Pipeline B: keyword dictionary + regex + verbatim dose block + candidate check."""
    lines = _split_clean_lines(raw_text)
    core_fields = core_fields_for_category(category)
    results: Dict[str, ExtractedField] = {}

    for field_name in core_fields:
        if field_name == "dose_instruction":
            dose_val, dose_quote = _extract_verbatim_dose_block(lines)
            if dose_val:
                results[field_name] = ExtractedField(
                    field_name=field_name,
                    value=dose_val,
                    status=FieldStatus.READ_OK,
                    source_quotation=dose_quote,
                    source_image_id=image_id,
                    source_page=page,
                    validation_notes=[
                        "Dose preserved as verbatim OCR block without parsing or scaling."
                    ],
                )
            else:
                results[field_name] = _make_not_detected_field(field_name, image_id, page)
            continue

        candidates: List[CandidateValue] = []
        seen_values: set[str] = set()
        keywords = FIELD_KEYWORDS.get(field_name, ())

        for line in lines:
            if _PROMPT_INJECTION_LIKE_RE.search(line):
                continue
            lower = line.lower()
            keyword_hit = any(kw in lower for kw in keywords)
            regex_obj = FIELD_REGEX_PATTERNS.get(field_name)
            regex_hit = bool(regex_obj and regex_obj.search(line))

            if keyword_hit or regex_hit:
                val = _extract_value_from_line(field_name, line)
                if val:
                    norm_key = " ".join(val.lower().split())
                    if norm_key not in seen_values:
                        seen_values.add(norm_key)
                        candidates.append(
                            CandidateValue(
                                value=val,
                                source_quotation=line,
                                source_image_id=image_id,
                                source_page=page,
                            )
                        )

        # Standalone fallbacks for numeric/chemical identifiers if explicit label missing
        if not candidates:
            if field_name == "npk_grade":
                for line in lines:
                    m = _STANDALONE_NPK_RE.search(line)
                    if m:
                        val = re.sub(r"\s+", "", m.group(1)).replace(":", "-")
                        candidates.append(
                            CandidateValue(
                                value=val,
                                source_quotation=line,
                                source_image_id=image_id,
                                source_page=page,
                            )
                        )
                        break
            elif field_name == "active_ingredient":
                for line in lines:
                    m = _STANDALONE_ACTIVE_RE.search(line)
                    if m:
                        candidates.append(
                            CandidateValue(
                                value=m.group(1).strip(),
                                source_quotation=line,
                                source_image_id=image_id,
                                source_page=page,
                            )
                        )
                        break
            elif field_name == "expiry_date":
                for line in lines:
                    m = _STANDALONE_EXPIRY_RE.search(line)
                    if m:
                        candidates.append(
                            CandidateValue(
                                value=m.group(1).strip(),
                                source_quotation=line,
                                source_image_id=image_id,
                                source_page=page,
                            )
                        )
                        break

        if not candidates:
            results[field_name] = _make_not_detected_field(field_name, image_id, page)
        elif len(candidates) == 1:
            cand = candidates[0]
            results[field_name] = ExtractedField(
                field_name=field_name,
                value=cand.value,
                status=FieldStatus.READ_OK,
                source_quotation=cand.source_quotation,
                source_image_id=image_id,
                source_page=page,
            )
        else:
            # Multiple distinct interpretations found on the same scan -> AMBIGUOUS
            results[field_name] = ExtractedField(
                field_name=field_name,
                value=candidates[0].value,
                status=FieldStatus.AMBIGUOUS,
                source_quotation=candidates[0].source_quotation,
                source_image_id=image_id,
                source_page=page,
                candidate_values=candidates,
                validation_notes=[
                    f"Multiple candidate values ({len(candidates)}) detected; verify on physical label."
                ],
                recommended_action=default_action_for_status(FieldStatus.AMBIGUOUS),
            )

    return results


_SUPPLEMENTARY_PATTERNS: Dict[str, re.Pattern[str]] = {
    "composition": re.compile(r"(?:composition)\s*[:\-]\s*(.+)", re.IGNORECASE),
    "concentration": re.compile(r"(?:concentration)\s*[:\-]\s*(.+)", re.IGNORECASE),
    "product_type": re.compile(
        r"\b(insecticide|fungicide|herbicide|weedicide|acaricide|miticide|bactericide|"
        r"plant\s+growth\s+regulator|bio[\-\s]?fertilizer|water[\-\s]?soluble\s+fertilizer|"
        r"micronutrient\s+fertilizer|npk\s+fertilizer)\b",
        re.IGNORECASE,
    ),
    "manufacturer": re.compile(
        r"(?:manufactured\s+by|marketed\s+by|mfg\.?\s*by|manufacturer)\s*[:\-]\s*(.+)",
        re.IGNORECASE,
    ),
    "crops_printed": re.compile(
        r"(?:target\s+crops?|recommended\s+crops?|crops?)\s*[:\-]\s*(.+)",
        re.IGNORECASE,
    ),
    "application_method": re.compile(
        r"(?:method\s+of\s+application|application\s+method)\s*[:\-]\s*(.+)",
        re.IGNORECASE,
    ),
    "toxicity_warning": re.compile(
        r"(?:toxicity(?:\s+class)?|signal\s+word|warning|danger|poison)\s*[:\-]?\s*(.+)",
        re.IGNORECASE,
    ),
    "precautions": re.compile(
        r"(?:safety\s+precautions|precautions?)\s*[:\-]\s*(.+)",
        re.IGNORECASE,
    ),
    "disposal_instruction": re.compile(
        r"(?:container\s+disposal|disposal(?:\s+instructions?)?)\s*[:\-]\s*(.+)",
        re.IGNORECASE,
    ),
}

_AGRI_HEURISTIC_TERMS: Tuple[str, ...] = (
    "pesticide",
    "insecticide",
    "fungicide",
    "herbicide",
    "fertilizer",
    "npk",
    "active ingredient",
    "dosage",
    "dose",
    "waiting period",
    "harvest",
    "spray",
    "crop",
    "acre",
    "hectare",
    "ml/l",
    "per litre",
    "per liter",
    "protective equipment",
    "first aid",
    "antidote",
    "do not mix",
    "storage",
    "keep out of reach of children",
    "कीटनाशक",
    "उर्वरक",
    "खुराक",
    "ಕೀಟನಾಶಕ",
    "ಗೊಬ್ಬರ",
)


def extract_supplementary_details(
    raw_text: str,
    category: ProductCategory,
    image_id: Optional[str] = None,
    page: Optional[int] = None,
) -> Dict[str, ExtractedField]:
    """Extract optional supplementary printed details strictly when explicitly printed.

    Never invents values and never alters the frozen core field dictionary.
    """
    lines = _split_clean_lines(raw_text)
    extras: Dict[str, ExtractedField] = {}
    core_set = set(core_fields_for_category(category))

    for fname, pattern in _SUPPLEMENTARY_PATTERNS.items():
        candidates: list[CandidateValue] = []
        for line in lines:
            if _PROMPT_INJECTION_LIKE_RE.search(line):
                continue
            match = pattern.search(line)
            if match:
                value = match.group(1).strip() if match.lastindex else line.strip()
                if value and all(c.value.casefold() != value.casefold() for c in candidates):
                    candidates.append(CandidateValue(value=value, source_quotation=line, source_image_id=image_id, source_page=page))
        if len(candidates) == 1:
            candidate = candidates[0]
            extras[fname] = ExtractedField(field_name=fname, value=candidate.value, status=FieldStatus.READ_OK,
                source_quotation=candidate.source_quotation, source_image_id=image_id, source_page=page,
                validation_notes=["Supplementary printed detail extracted from OCR text."])
        elif len(candidates) > 1:
            extras[fname] = ExtractedField(field_name=fname, status=FieldStatus.AMBIGUOUS,
                source_image_id=image_id, source_page=page, candidate_values=candidates,
                validation_notes=["Multiple printed candidates were detected; no value was selected."])

    # Also capture storage for pesticides or dose for fertilizers if printed on label
    for optional_core in ("storage_instruction", "dose_instruction", "expiry_date"):
        if optional_core in core_set:
            continue
        if optional_core == "dose_instruction":
            val, quote = _extract_verbatim_dose_block(lines)
            if val:
                extras[optional_core] = ExtractedField(
                    field_name=optional_core,
                    value=val,
                    status=FieldStatus.READ_OK,
                    source_quotation=quote,
                    source_image_id=image_id,
                    source_page=page,
                    validation_notes=["Supplementary verbatim dose block preserved."],
                )
        else:
            for line in lines:
                if _PROMPT_INJECTION_LIKE_RE.search(line):
                    continue
                if any(kw in line.lower() for kw in FIELD_KEYWORDS.get(optional_core, ())):
                    val = _extract_value_from_line(optional_core, line)
                    if val:
                        extras[optional_core] = ExtractedField(
                            field_name=optional_core,
                            value=val,
                            status=FieldStatus.READ_OK,
                            source_quotation=line,
                            source_image_id=image_id,
                            source_page=page,
                            validation_notes=["Supplementary printed detail extracted from OCR text."],
                        )
                        break
    return extras


def filter_dose_rows_by_crop(dose_text: Optional[str], crop_name: Optional[str]) -> List[str]:
    """Return only lines inside the verbatim dose block that explicitly mention crop_name.

    Never computes, alters, or generates crop or dose recommendations.
    """
    if not dose_text or not crop_name or not crop_name.strip():
        return []
    target = crop_name.strip().lower()
    pattern = re.compile(rf"\b{re.escape(target)}\b", re.IGNORECASE)
    return [line.strip() for line in dose_text.splitlines() if line.strip() and pattern.search(line)]


def is_likely_non_agricultural_text(
    raw_text: str,
    extracted_fields: Dict[str, ExtractedField],
) -> bool:
    """Heuristic check: returns True when OCR text lacks agricultural cues and core fields."""
    cleaned = raw_text.strip()
    if not cleaned:
        return False
    detected_core = sum(
        1 for f in extracted_fields.values() if f.status != FieldStatus.NOT_DETECTED and f.value
    )
    if detected_core >= 2:
        return False
    lower = cleaned.lower()
    has_agri_cue = any(term in lower for term in _AGRI_HEURISTIC_TERMS)
    return not has_agri_cue and detected_core == 0
