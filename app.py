"""Streamlit shell for a single-file deck built with build_deck.py.

Folder to deploy (GitHub → Streamlit Community Cloud):
    app.py                  this file: the presentation, at the app's address
    pages/1_Apresentador.py the presenter page, at <address>/Apresentador (script, who speaks, next, timer, ◀ ▶)
    sala.py, sala.js, sala_link/   the live room: a code per presenting device, a QR with it (key Q), phones that follow
                            the slides as they change, and, when AUDIO is on in sala.py, the microphone in their earphones
    deck.html               the built deck (dist/<name>.html, renamed)
    roteiro-*.pdf           the scripts from finish.py (optional: the presenter page offers them as downloads)
    requirements.txt        streamlit
    .streamlit/config.toml  dark base, minimal toolbar, no page menu, static files on (the room's way down to the phones)

The address alone is the presenting screen; the same address with ?sala=<code> (what the QR carries) follows it.

Local run:  streamlit run app.py

The deck fills the whole browser window; Streamlit's own chrome is hidden. Open the presenter page in another window
of the SAME browser (laptop screen) and this page fullscreen on the projector: the presenter page follows the deck and
moves it.
Keys work without clicking first: the deck engine listens on the host page too
(the iframe is same-origin). Change TITLE, and BACKDROP if the deck's letterbox
colour is not black.
"""
from pathlib import Path

import streamlit as st

import sala

TITLE = "Branquitude em foco"
BACKDROP = "#000000"
DECK = Path(__file__).parent / "deck.html"

st.set_page_config(page_title=TITLE, page_icon="▶", layout="wide", initial_sidebar_state="collapsed")

st.markdown(
    f"""
    <style>
      header, footer, #MainMenu,
      [data-testid="stHeader"], [data-testid="stToolbar"], [data-testid="stDecoration"],
      [data-testid="stStatusWidget"], [data-testid="stSidebar"], [data-testid="collapsedControl"],
      [data-testid="stSidebarCollapsedControl"], [data-testid="stAppDeployButton"], .stDeployButton {{ display: none !important; }}
      html, body, .stApp, [data-testid="stAppViewContainer"], [data-testid="stMain"] {{
        background: {BACKDROP} !important; overflow: hidden !important;
      }}
      .block-container, [data-testid="stMainBlockContainer"] {{ padding: 0 !important; max-width: 100% !important; }}
      iframe:not([title$="sala_link"]) {{
        position: fixed !important; inset: 0 !important; z-index: 999990;
        width: 100vw !important; height: 100vh !important; height: 100dvh !important; border: 0 !important;
      }}
      iframe[title$="sala_link"] {{ position: fixed !important; left: -9px !important; top: -9px !important; width: 1px !important; height: 1px !important;
        opacity: 0 !important; pointer-events: none !important; border: 0 !important; }}
    </style>
    """,
    unsafe_allow_html=True,
)

if not DECK.exists():
    st.error("deck.html não encontrado ao lado de app.py. Gere com build_deck.py e copie para cá.")
    st.stop()



@st.cache_data(show_spinner=False)
def _deck(path, mtime):
    return Path(path).read_text(encoding="utf-8")


# the room script goes into the deck here; ?sala=<code> in the address makes this page follow that room
html = sala.embed(_deck(str(DECK), DECK.stat().st_mtime), sala=sala.param("sala"))

if hasattr(st, "iframe"):          # current API: an HTML string is embedded as it is, same-origin with the app
    st.iframe(html, height=800)
else:                              # older Streamlit
    import streamlit.components.v1 as components

    components.html(html, height=800, scrolling=False)

sala.link()
