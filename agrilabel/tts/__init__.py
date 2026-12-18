"""Offline text-to-speech accessibility module for AgriLabel AI."""

from agrilabel.tts.speech import (
    TTSDiagnostic,
    TTSResult,
    build_full_report_speech_text,
    build_safety_warnings_speech_text,
    build_section_speech_text,
    get_tts_diagnostics,
    synthesize_speech_wav,
)

__all__ = [
    "TTSDiagnostic",
    "TTSResult",
    "build_full_report_speech_text",
    "build_safety_warnings_speech_text",
    "build_section_speech_text",
    "get_tts_diagnostics",
    "synthesize_speech_wav",
]
