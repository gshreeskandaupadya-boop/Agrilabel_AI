"""Zero-cost offline text-to-speech using installed Windows SAPI or eSpeak NG.

Never silently substitutes English audio when Hindi or Kannada is requested,
never fabricates audio, and never reads unresolved conflicts as confirmed facts.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from agrilabel.schemas import FieldStatus, LabelScanResult, core_fields_for_category
from config.settings import MANDATORY_SAFETY_BANNER, MIXING_DISCLAIMER

_LANG_CULTURE_PREFIXES: Dict[str, tuple[str, ...]] = {
    "en": ("en",),
    "hi": ("hi",),
    "kn": ("kn",),
}


@dataclass(frozen=True)
class TTSDiagnostic:
    """Actual voice and offline TTS engine availability on the local host."""

    engine_available: bool
    engine_name: str
    voices_by_language: Dict[str, List[str]] = field(default_factory=dict)
    available_languages: List[str] = field(default_factory=list)
    detail: str = ""
    setup_guidance: str = (
        "Windows includes an English offline voice by default. For Hindi or Kannada "
        "offline audio, install the Windows Speech language pack (Settings > Time & language > Speech) "
        "or install free open-source eSpeak NG and add it to PATH."
    )


@dataclass(frozen=True)
class TTSResult:
    """Result of an on-demand offline speech synthesis request."""

    available: bool
    language: str
    engine_name: str
    voice_name: Optional[str] = None
    audio_bytes: Optional[bytes] = None
    message: str = ""


def _probe_windows_sapi_voices() -> Dict[str, List[str]]:
    """Query installed Windows System.Speech voices offline."""
    voices: Dict[str, List[str]] = {"en": [], "hi": [], "kn": []}
    if os.name != "nt":
        return voices

    ps_script = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { "
        "$v = $_.VoiceInfo; Write-Output ($v.Name + '|' + $v.Culture.Name) }"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
        if proc.returncode != 0:
            return voices
        for line in proc.stdout.splitlines():
            if "|" not in line:
                continue
            name, culture = [part.strip() for part in line.split("|", 1)]
            cul_low = culture.lower()
            for lang_code, prefixes in _LANG_CULTURE_PREFIXES.items():
                if any(cul_low.startswith(p) for p in prefixes):
                    voices[lang_code].append(f"{name} ({culture})")
    except Exception:
        return voices
    return voices


def _find_espeak_executable() -> Optional[str]:
    return shutil.which("espeak-ng") or shutil.which("espeak")


def _probe_espeak_languages(exe: str) -> Dict[str, List[str]]:
    """Check whether eSpeak NG supports en, hi, or kn."""
    voices: Dict[str, List[str]] = {"en": [], "hi": [], "kn": []}
    try:
        proc = subprocess.run(
            [exe, "--voices"],
            capture_output=True,
            text=True,
            timeout=6,
            check=False,
        )
        if proc.returncode != 0:
            return voices
        output = proc.stdout.lower()
        for lang_code in ("en", "hi", "kn"):
            if f" {lang_code} " in output or f" {lang_code}-" in output:
                voices[lang_code].append(f"espeak ({lang_code})")
    except Exception:
        return voices
    return voices


def get_tts_diagnostics() -> TTSDiagnostic:
    """Inspect local offline TTS engines and per-language voice availability."""
    sapi_voices = _probe_windows_sapi_voices()
    espeak_exe = _find_espeak_executable()
    espeak_voices = _probe_espeak_languages(espeak_exe) if espeak_exe else {"en": [], "hi": [], "kn": []}

    combined: Dict[str, List[str]] = {
        lang: list(dict.fromkeys(sapi_voices.get(lang, []) + espeak_voices.get(lang, [])))
        for lang in ("en", "hi", "kn")
    }
    available_langs = [lang for lang in ("en", "hi", "kn") if combined[lang]]

    engines: List[str] = []
    if any(sapi_voices.values()):
        engines.append("Windows System.Speech (Offline)")
    if espeak_exe:
        engines.append(f"eSpeak ({Path(espeak_exe).name})")

    if not available_langs:
        return TTSDiagnostic(
            engine_available=False,
            engine_name="None",
            voices_by_language=combined,
            available_languages=[],
            detail="No offline TTS voice engine was detected on this machine.",
        )

    return TTSDiagnostic(
        engine_available=True,
        engine_name=" + ".join(engines),
        voices_by_language=combined,
        available_languages=available_langs,
        detail=(
            "Installed offline voices: "
            + ", ".join(f"{k.upper()} ({len(v)})" for k, v in combined.items() if v)
        ),
    )


def synthesize_speech_wav(
    text: str,
    language: str = "en",
    rate: int = 0,
    diagnostic: Optional[TTSDiagnostic] = None,
) -> TTSResult:
    """Synthesize WAV bytes offline for the requested language, never substituting English silently."""
    clean_text = " ".join(text.split())
    if not clean_text:
        return TTSResult(
            available=False,
            language=language,
            engine_name="None",
            message="No text available to read aloud.",
        )

    diag = diagnostic or get_tts_diagnostics()
    lang_voices = diag.voices_by_language.get(language, [])
    if not lang_voices:
        return TTSResult(
            available=False,
            language=language,
            engine_name=diag.engine_name,
            message=(
                f"No offline '{language.upper()}' voice is installed on this computer. "
                "AgriLabel AI does not silently read Hindi or Kannada requests in English. "
                f"{diag.setup_guidance}"
            ),
        )

    if len(clean_text) > 3500:
        return TTSResult(available=False, language=language, engine_name=diag.engine_name, message="Report too long for one audio clip. Select a shorter section; text remains available.")
    return _synthesize_safe(clean_text, language, rate, lang_voices)


def _synthesize_safe(
    clean_text: str,
    language: str,
    rate: int,
    lang_voices: List[str],
) -> TTSResult:
    """Safely synthesize WAV bytes via env-var input (no shell/script interpolation of OCR text)."""
    sapi_voice_entry = next((v for v in lang_voices if not v.startswith("espeak (")), None)
    if sapi_voice_entry and os.name == "nt":
        voice_name = sapi_voice_entry.rsplit(" (", 1)[0]
        clamped_rate = max(-4, min(4, int(rate)))
        tmp_path: Optional[Path] = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
                tmp_path = Path(tf.name)
            ps_script = (
                "Add-Type -AssemblyName System.Speech; "
                "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                "$ErrorActionPreference = 'Stop'; $s.SelectVoice($env:AGRI_TTS_VOICE); "
                "$s.Rate = [int]$env:AGRI_TTS_RATE; "
                "$s.SetOutputToWaveFile($env:AGRI_TTS_OUT); "
                "$s.Speak($env:AGRI_TTS_TEXT); "
                "$s.Dispose()"
            )
            env = os.environ.copy()
            env["AGRI_TTS_VOICE"] = voice_name
            env["AGRI_TTS_RATE"] = str(clamped_rate)
            env["AGRI_TTS_OUT"] = str(tmp_path)
            env["AGRI_TTS_TEXT"] = clean_text
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
                capture_output=True,
                text=True,
                timeout=20,
                check=False,
                env=env,
            )
            if proc.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 44:
                wav_bytes = tmp_path.read_bytes()
                return TTSResult(
                    available=True,
                    language=language,
                    engine_name="Windows System.Speech (Offline)",
                    voice_name=sapi_voice_entry,
                    audio_bytes=wav_bytes,
                    message=f"Generated offline audio using {sapi_voice_entry}.",
                )
            return TTSResult(
                available=False,
                language=language,
                engine_name="Windows System.Speech (Offline)",
                message="Windows speech synthesis did not produce audio output.",
            )
        except Exception as exc:
            return TTSResult(
                available=False,
                language=language,
                engine_name="Windows System.Speech (Offline)",
                message=f"Offline speech synthesis error: {exc}",
            )
        finally:
            if tmp_path and tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass

    espeak_exe = _find_espeak_executable()
    if espeak_exe:
        wpm = max(110, min(220, 160 + int(rate) * 15))
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
                tmp_path = Path(tf.name)
            proc = subprocess.run(
                [espeak_exe, "-v", language, "-s", str(wpm), "-w", str(tmp_path), clean_text],
                capture_output=True,
                text=True,
                timeout=20,
                check=False,
            )
            if proc.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 44:
                return TTSResult(
                    available=True,
                    language=language,
                    engine_name="eSpeak NG (Offline)",
                    voice_name=f"espeak ({language})",
                    audio_bytes=tmp_path.read_bytes(),
                    message=f"Generated offline audio using eSpeak ({language}).",
                )
        except Exception as exc:
            return TTSResult(
                available=False,
                language=language,
                engine_name="eSpeak NG (Offline)",
                message=f"eSpeak synthesis failed: {exc}",
            )
        finally:
            if tmp_path and tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass

    return TTSResult(
        available=False,
        language=language,
        engine_name="None",
        message="No compatible offline voice engine succeeded.",
    )


def _format_field_for_speech(field_name: str, scan: LabelScanResult) -> str:
    label = field_name.replace("_", " ").title()
    field = scan.fields.get(field_name)
    if field is None or field.status == FieldStatus.NOT_DETECTED:
        return f"{label}: Not detected by scan. Check the printed label."
    if field.status == FieldStatus.CONFLICT:
        # Never read an unresolved conflicting value as a confirmed instruction!
        return (
            f"{label}: Conflict detected between label images. "
            "Do not treat either value as confirmed. Check the physical label and consult an agricultural officer."
        )
    if field.status in (FieldStatus.UNREADABLE, FieldStatus.AMBIGUOUS):
        return f"{label}: Status is {field.status.value}. Check the physical label carefully."
    if field.status == FieldStatus.NOT_APPLICABLE:
        return f"{label}: Not applicable."
    extra = f" {MIXING_DISCLAIMER}" if field_name == "do_not_mix" else ""
    note = "Matches pre-transcribed sample text. Live OCR was bypassed." if scan.scan_id.startswith("synthetic-") else "Matches scanned text, not independently verified."
    return f"{label}: {field.value}. {note}{extra}"


def build_safety_warnings_speech_text(scan: LabelScanResult, language: str = "en") -> str:
    """Build grounded speech text covering mandatory safety rules and safety warnings."""
    parts = [f"Safety notice: {MANDATORY_SAFETY_BANNER}"]
    if scan.scan_id.startswith("synthetic-"):
        parts.append("Synthetic demonstration, not a real agricultural product. Live OCR was bypassed.")
    safety_fields = (
        ("protective_equipment", "first_aid", "do_not_mix", "waiting_period")
        if scan.product_category.value == "pesticide"
        else ("storage_instruction",)
    )
    for fname in safety_fields:
        parts.append(_format_field_for_speech(fname, scan))
    if scan.conflicts_detected > 0:
        parts.append(
            f"Warning: {scan.conflicts_detected} conflicting field detected. "
            "Compare the physical packaging and consult an agricultural officer."
        )
    return " ".join(parts)


def build_full_report_speech_text(scan: LabelScanResult, language: str = "en") -> str:
    """Build complete grounded speech text for the active scan report."""
    parts = [f"AgriLabel AI report. {MANDATORY_SAFETY_BANNER}"]
    if scan.scan_id.startswith("synthetic-"):
        parts.append("Synthetic demonstration, not a real agricultural product. Live OCR was bypassed.")
    for fname in core_fields_for_category(scan.product_category):
        parts.append(_format_field_for_speech(fname, scan))
    return " ".join(parts)


def build_section_speech_text(
    section_title: str,
    cards: List[Dict[str, Any]],
    language: str = "en",
) -> str:
    """Build grounded speech text for a single report section."""
    parts = [f"{section_title}."]
    for card in cards:
        title = card.get("field_name", "field").replace("_", " ").title()
        status = card.get("status", "NOT_DETECTED")
        if status == FieldStatus.CONFLICT.value:
            parts.append(
                f"{title}: Conflict detected. Compare the physical label and consult an agricultural officer."
            )
        elif status == FieldStatus.READ_OK.value and card.get("value"):
            parts.append(f"{title}: {card['value']}. {card.get('disclaimer') or 'Matches scanned text, not independently verified.'}")
        else:
            parts.append(f"{title}: {card.get('action', status)}")
    return " ".join(parts)
