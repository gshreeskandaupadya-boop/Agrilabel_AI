"""Deterministic keyword dictionaries and regex patterns for core fields (Member 3).

Supports English cues plus common Hindi and Kannada agricultural label keywords.
All OCR text is treated strictly as untrusted string data.
"""

from __future__ import annotations

import re
from typing import Dict, Pattern, Tuple

# Dictionary version tracked for reproducibility
EXTRACTION_DICTIONARY_VERSION = "1.0.0"

FIELD_KEYWORDS: Dict[str, Tuple[str, ...]] = {
    "product_name": (
        "product name",
        "product:",
        "brand name",
        "brand:",
        "trade name:",
        "name of product",
        "product details",
        "trade name",
        "उत्पाद का नाम",
        "उत्पाद",
        "ಉತ್ಪನ್ನದ ಹೆಸರು",
        "ಉತ್ಪನ್ನ",
    ),
    "active_ingredient": (
        "active ingredient",
        "active ingredients",
        "composition",
        "chemical composition",
        "technical",
        "a.i.",
        "active constituent",
        "composition of active ingredient",
        "contents:",
        "सक्रिय तत्व",
        "रासायनिक संरचना",
        "ಸಕ್ರಿಯ ಘಟಕ",
    ),
    "dose_instruction": (
        "dosage",
        "dose",
        "directions for use",
        "recommendation",
        "application rate",
        "rate of application",
        "method of application",
        "how to use",
        "recommended dose",
        "खुराक",
        "मात्रा",
        "उपयोग की विधि",
        "ಪ್ರಮಾಣ",
        "ಬಳಕೆಯ ವಿಧಾನ",
    ),
    "waiting_period": (
        "waiting period",
        "pre-harvest interval",
        "pre harvest interval",
        "phi",
        "harvest interval",
        "days to harvest",
        "waiting time",
        "प्रतीक्षा अवधि",
        "कटाई से पहले",
        "ಕಾಯುವ ಅವಧಿ",
    ),
    "protective_equipment": (
        "protective equipment",
        "protective clothing",
        "ppe",
        "safety gear",
        "personal protective equipment",
        "wear gloves",
        "safety precautions",
        "सुरक्षा उपकरण",
        "दस्ताने",
        "ರಕ್ಷಣಾ ಸಾಧನಗಳು",
    ),
    "first_aid": (
        "first aid",
        "first-aid",
        "antidote",
        "symptoms of poisoning",
        "if swallowed",
        "in case of contact",
        "in case of poisoning",
        "प्राथमिक चिकित्सा",
        "प्रथमोपचार",
        "ಪ್ರಥಮ ಚಿಕಿತ್ಸೆ",
    ),
    "do_not_mix": (
        "do not mix",
        "don't mix",
        "incompatible",
        "compatibility",
        "not compatible",
        "avoid mixing",
        "न मिलाएं",
        "मिलाएं नहीं",
        "ಮಿಶ್ರಣ ಮಾಡಬೇಡಿ",
    ),
    "expiry_date": (
        "expiry date",
        "expiry",
        "exp. date",
        "exp date",
        "use before",
        "best before",
        "valid upto",
        "use by",
        "समाप्ति तिथि",
        "अंतिम तिथि",
        "ಅವಧಿ ಮುಗಿಯುವ ದಿನಾಂಕ",
    ),
    "npk_grade": (
        "npk grade",
        "npk",
        "n:p:k",
        "n-p-k",
        "grade:",
        "nutrient content",
        "fertilizer grade",
        "एनपीके",
        "ಎನ್‌ಪಿಕೆ",
    ),
    "storage_instruction": (
        "storage instruction",
        "storage",
        "store in",
        "keep in",
        "store away from",
        "भंडारण",
        "संग्रहण",
        "ಸಂಗ್ರಹಣೆ",
    ),
}

# Patterns used by both Baseline A and Pipeline B without modifying printed numbers/units.
FIELD_REGEX_PATTERNS: Dict[str, Pattern[str]] = {
    "product_name": re.compile(
        r"(?:product(?:\s+name)?|brand(?:\s+name)?|trade\s+name)\s*[:\-]\s*(.+)",
        re.IGNORECASE,
    ),
    "active_ingredient": re.compile(
        r"(?:active\s+ingredient[s]?|chemical\s+composition|composition|a\.i\.)\s*[:\-]\s*(.+)",
        re.IGNORECASE,
    ),
    "dose_instruction": re.compile(
        r"(?:dosage|dose|directions\s+for\s+use|application\s+rate)\s*[:\-]?\s*(.+)",
        re.IGNORECASE,
    ),
    "waiting_period": re.compile(
        r"(?:waiting\s+period(?:\s*\(phi\))?|pre[\-\s]?harvest\s+interval|phi)\s*[:\-]?\s*(.+)",
        re.IGNORECASE,
    ),
    "protective_equipment": re.compile(
        r"(?:protective\s+(?:equipment|clothing)|ppe|safety\s+gear)\s*[:\-]?\s*(.+)",
        re.IGNORECASE,
    ),
    "first_aid": re.compile(
        r"(?:first[\-\s]?aid|antidote)\s*[:\-]?\s*(.+)",
        re.IGNORECASE,
    ),
    "do_not_mix": re.compile(
        r"(?:caution\s*[:\-]\s*)?(?:do\s+not\s+mix|don't\s+mix|avoid\s+mixing|incompatible\s+with)\s*[:\-]?\s*(.+)",
        re.IGNORECASE,
    ),
    "expiry_date": re.compile(
        r"(?:expiry(?:\s+date)?|exp\.?\s*date|use\s+before|best\s+before|valid\s+upto)\s*[:\-]?\s*([A-Za-z0-9/\-\.\s]+)",
        re.IGNORECASE,
    ),
    "npk_grade": re.compile(
        r"(?:npk(?:\s+grade)?|n[\-:/]p[\-:/]k)\s*[:\-]?\s*(\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?(?:\s*[A-Za-z%\+0-9\s]*)?)",
        re.IGNORECASE,
    ),
    "storage_instruction": re.compile(
        r"(?:storage(?:\s+instructions?)?|store\s+in)\s*[:\-]?\s*(.+)",
        re.IGNORECASE,
    ),
}
