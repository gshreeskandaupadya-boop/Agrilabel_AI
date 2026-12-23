"""Private session-local storage for temporary scan history."""
import tempfile
from pathlib import Path
import streamlit as st


def history_path() -> str:
    """Use a private temporary directory per Streamlit session, removed on cleanup."""
    if 'history_tmpdir' not in st.session_state:
        st.session_state.history_tmpdir = tempfile.TemporaryDirectory(prefix='agrilabel-')
    return str(Path(st.session_state.history_tmpdir.name) / 'history.sqlite3')
