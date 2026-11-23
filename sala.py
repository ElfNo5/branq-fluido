"""The live room of the Streamlit shell: phones follow the presentation as it happens, and can hear it.

The device that presents makes a room code of its own (kept in its browser) and shows a QR that carries it. Whoever
opens the link with that code sees the same slide and step as the projector, as they change. A presenter's phone opened
with the presenter key follows too, can move the presentation and can be its microphone. With AUDIO on, the microphone
goes from the presenter's device straight to each listener (WebRTC, device to device): this file only passes the two
short messages that let them find each other.

How it travels, using nothing but what Streamlit documents:
    up    the deck's frame → BroadcastChannel → the `sala_link` component → a fragment of this script → handle()
    down  small JSON files in static/salas/ that each page fetches twice a second (server.enableStaticServing);
          where the folder cannot be written, the same data goes down through the component, more slowly

app.py and pages/1_Apresentador.py call three things: param() to read the address, embed() to put the room script and
its settings into the deck, link() to place the pipe. Settings for the deck's author are the constants below.
"""
import hashlib
import hmac
import json
import os
import re
import threading
import time
from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components

# ---------------------------------------------------------------- settings
AO_VIVO = True    # the room: a code per presenting device, a QR with it, phones follow the slides
AUDIO = False   # the presenter's microphone to the phones in the room (format-streamlit.md says when it is worth it)
APP_URL = "https://branquitude-em-foco.streamlit.app"   # the app's public address ("https://nome.streamlit.app"); empty = taken from the browser
ICE = [{"urls": ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"]}]   # how two devices find each other; a TURN entry
#                   ({"urls": "turn:…", "username": "…", "credential": "…"}) carries the audio when the Wi-Fi keeps devices apart
PTIME = 10        # milliseconds of sound per packet: 10 is the shortest delay; the microphone moves to 20 by itself past MUITOS listeners
MUITOS = 16
VOZ_LIMPA = False  # the browser's noise suppression on the microphone: off for a microphone near the mouth, on for a laptop's own
POLL = 500        # how often a phone asks where the presentation is, in milliseconds (past 20 phones each asks less often by itself)

# ---------------------------------------------------------------- the store (one per server process, shared by every session)
ROOT = Path(__file__).resolve().parent
SALAS = ROOT / "static" / "salas"
ROOM_TTL = 12 * 3600
_CODE = re.compile(r"[A-Z0-9]{4,8}$")
_HEX = re.compile(r"[0-9a-f]{12,40}$")
_link = components.declare_component("sala_link", path=str(ROOT / "sala_link"))


def _static_ok():
    try:
        if not st.get_option("server.enableStaticServing"):
            return False
        SALAS.mkdir(parents=True, exist_ok=True)
        probe = SALAS / ".probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
        return True
    except Exception:
        return False


@st.cache_resource(show_spinner=False)
def _store():
    return {"lock": threading.RLock(), "rooms": {}, "mail": {}, "mid": int(time.time()) % 100000 * 1000, "swept": 0.0, "static": _static_ok()}


def _sha(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def _int(v, hi=9999):
    """A whole number from a page, kept between 0 and hi whatever arrives."""
    try:
        return max(0, min(hi, int(v)))
    except (TypeError, ValueError, OverflowError):
        return 0


def _write(name, obj):
    tmp = SALAS / f".{name}.{os.getpid()}.{threading.get_ident()}.tmp"
    tmp.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, SALAS / f"{name}.json")


def _public(r, now):
    return {"sala": r["code"], "live": True, "deck": r["deck"], "n": r["n"], "i": r["i"], "k": r["k"], "blank": r["blank"], "seq": r["seq"], "hb": r["hb"],
            "audio": {"on": r["audio"]["on"], "id": r["audio"]["id"]}, "v": sum(1 for t in r["seen"].values() if now - t < 150)}


def _publish(S, r):
    if S["static"]:
        try:
            _write(r["code"], _public(r, time.time()))
        except OSError:
            S["static"] = False


def _post(S, cid, msg):
    """A message for one page: into its box (and its file), kept for 40 seconds."""
    now = time.time()
    S["mid"] += 1
    box = S["mail"].setdefault(cid, [])
    box[:] = [x for x in box if x["exp"] > now][-80:]
    box.append({**msg, "id": S["mid"], "exp": now + 40})
    _write_box(S, cid)


def _write_box(S, cid):
    if S["static"]:
        try:
            _write(f"m-{cid}", {"msgs": [{k: v for k, v in x.items() if k != "exp"} for x in S["mail"].get(cid, [])]})
        except OSError:
            S["static"] = False


def _sweep(S):
    now = time.time()
    if now - S["swept"] < 30:
        return
    S["swept"] = now
    for code in [c for c, r in S["rooms"].items() if now - r["t"] > ROOM_TTL]:
        del S["rooms"][code]
        _rm(code)
    for r in S["rooms"].values():
        r["seen"] = {c: t for c, t in r["seen"].items() if now - t < 300}
        r["proj"] = {c: t for c, t in r["proj"].items() if now - t < 120}
        r["offers"] = {c: [x for x in v if now - x < 60] for c, v in r["offers"].items() if any(now - x < 60 for x in v)}
        if r["audio"]["on"] and now - r["audio"]["t"] > 75:   # the microphone's device went away without saying so
            r["audio"]["on"] = False
            _publish(S, r)
    for cid in list(S["mail"]):
        S["mail"][cid] = [x for x in S["mail"][cid] if x["exp"] > now]
        if not S["mail"][cid]:
            del S["mail"][cid]
            _rm(f"m-{cid}")
    if S["static"]:
        try:
            for f in SALAS.iterdir():   # what a restart left behind; only the room's own files
                if f.suffix in (".json", ".tmp") and now - f.stat().st_mtime > 86400:
                    f.unlink()
        except OSError:
            pass


def _rm(name):
    try:
        (SALAS / f"{name}.json").unlink()
    except OSError:
        pass


def _new_room(code, key, m, now):
    return {"code": code, "kh": _sha(key), "deck": str(m.get("deck") or "")[:200], "n": _int(m.get("n")), "i": 0, "k": 0, "blank": False,
            "seq": 0, "hb": 0, "t": now, "audio": {"on": False, "src": "", "id": 0, "t": 0.0}, "proj": {}, "seen": {}, "offers": {}}


def handle(m):
    """One message from a page. Returns "poll" when the page asks to be served through the component."""
    S = _store()
    if not isinstance(m, dict):
        return None
    t, cid, code = m.get("t"), str(m.get("cid") or ""), str(m.get("sala") or "").upper()
    if not _HEX.match(cid):
        return None
    if t == "poll":
        return "poll"
    if not _CODE.match(code):
        return None
    with S["lock"]:
        _sweep(S)
        now = time.time()
        r = S["rooms"].get(code)
        key = str(m.get("key") or "")
        auth = bool(r and _HEX.match(key) and hmac.compare_digest(_sha(key), r["kh"]))
        if t == "join":
            role = m.get("role")
            if role == "host":   # the presenting device claims its code; another device's code is never taken over
                if not _HEX.match(key):
                    return None
                if r and not auth and now - r["t"] < ROOM_TTL:
                    _post(S, cid, {"t": "joined", "ok": False, "why": "taken"})
                    return None
                if not r or not auth:
                    r = S["rooms"][code] = _new_room(code, key, m, now)
                r["proj"][cid] = now
                r["t"] = now
                _post(S, cid, {"t": "joined", "ok": True, "key": True})
                _publish(S, r)
            else:
                if r and role == "follow":
                    r["seen"][cid] = now
                _post(S, cid, {"t": "joined", "ok": True, "key": auth})
                if r:
                    _publish(S, r)
                elif S["static"]:
                    try:
                        _write(code, {"sala": code, "live": False})
                    except OSError:
                        S["static"] = False
        elif not r and t == "pos" and _HEX.match(key):   # the server restarted under a running presentation: its next report claims the room again
            r = S["rooms"][code] = _new_room(code, key, m, now)
            auth = True
        if t == "join":
            pass
        elif not r:
            return None
        elif t == "pos" and auth:
            i, k, blank = _int(m.get("i")), _int(m.get("k")), bool(m.get("blank"))
            if (i, k, blank) != (r["i"], r["k"], r["blank"]):
                r["i"], r["k"], r["blank"] = i, k, blank
                r["seq"] += 1
            else:
                r["hb"] += 1
            r["n"] = _int(m.get("n")) or r["n"]
            r["proj"][cid] = now
            r["t"] = now
            _publish(S, r)
        elif t == "hi":
            fresh = cid not in r["seen"]
            r["seen"][cid] = now
            if fresh:
                _publish(S, r)
        elif t == "cmd" and auth:
            cmd = m.get("cmd")
            if cmd in ("next", "prev", "go", "blank"):
                for p, seen in r["proj"].items():
                    if now - seen < 40:
                        _post(S, p, {"t": "cmd", "cmd": cmd, "i": _int(m.get("i"))})
        elif t == "audio" and auth:
            a = r["audio"]
            if m.get("on"):
                if not a["on"] or a["src"] != cid:
                    if a["on"] and a["src"]:   # the microphone moves: the device that had it lets go
                        _post(S, a["src"], {"t": "micoff"})
                    a.update(on=True, src=cid, id=a["id"] + 1)
                    _publish(S, r)
                a["t"] = now
            elif a["src"] == cid and a["on"]:
                a["on"] = False
                _publish(S, r)
        elif t == "sig":
            to, data = m.get("to"), m.get("data")
            if not isinstance(data, dict) or len(json.dumps(data)) > 12000:
                return None
            if to == "src":   # a listener to the microphone: only an offer or a goodbye, and not a flood of them
                a = r["audio"]
                if not a["on"] or not a["src"] or not set(data) <= {"offer", "bye"}:
                    return None
                recent = [x for x in r["offers"].get(cid, []) if now - x < 20]
                if len(recent) >= 6 or len(S["mail"].get(a["src"], [])) > 150:
                    return None
                r["offers"][cid] = recent + [now]
                _post(S, a["src"], {"t": "sig", "from": cid, "data": data})
            elif auth and isinstance(to, str) and _HEX.match(to):   # the microphone's answer to one listener (who never learns the microphone's address here)
                _post(S, to, {"t": "sig", "from": "src", "data": data})
    return None


# ---------------------------------------------------------------- what the pages call
def param(name, pattern=_CODE, upper=True):
    """A value from the address (?sala=K7QF2), only if it has the expected shape."""
    v = str(st.query_params.get(name, "") or "").strip()
    v = v.upper() if upper else v
    return v if pattern.match(v) else ""


def key_param():
    return param("chave", _HEX, upper=False)


def _state():
    ss = st.session_state
    if "sala_ack" not in ss:
        S = _store()
        ss["sala_ack"] = 0
        ss["sala_cids"] = []
        ss["sala_room"] = ""
        ss["sala_poll"] = not S["static"]
        ss["sala_static"] = bool(S["static"])
    return ss


def embed(html, *, console=None, sala="", chave=""):
    """The deck's HTML with the room in it: its settings in the head, the room script at the end of the body.
    console: None for the presentation itself, a presenter's name (or "") for the presenter page."""
    head = ""
    if console is not None:
        head += "window.DECK_CONSOLE = " + json.dumps(console) + ";"
    tail = ""
    if AO_VIVO:
        ss = _state()
        # nothing here may differ from one session of the same address to the next: a page that reconnects gets the same
        # HTML again, so its deck is left alone (a deck that reloads under the presenter goes back to its first slide)
        cfg = {"sala": sala, "chave": chave, "static": ss["sala_static"], "audio": bool(AUDIO), "ice": ICE, "url": APP_URL,
               "poll": POLL, "ptime": PTIME, "muitos": MUITOS, "limpa": bool(VOZ_LIMPA)}
        head += "window.DECK_SALA = " + json.dumps(cfg) + ";"
        tail = "<script>" + (ROOT / "sala.js").read_text(encoding="utf-8") + "</script>"
    if head:
        head = "<script>" + head.replace("<", "\\u003c") + "</script>"
        html, n = re.subn(r"<head\b[^>]*>", lambda mm: mm.group(0) + head, html, count=1, flags=re.I)
        if not n:
            html = head + html
    if tail:
        at = html.lower().rfind("</body>")
        html = html[:at] + tail + html[at:] if at >= 0 else html + tail
    return html


def _down(S, ss):
    """For a page served through the component: its room as it stands and the messages waiting for it."""
    now = time.time()
    with S["lock"]:
        r = S["rooms"].get(ss["sala_room"])
        room = _public(r, now) if r else ({"sala": ss["sala_room"], "live": False} if ss["sala_room"] else None)
        mail = [{k: v for k, v in x.items() if k != "exp"} for c in ss["sala_cids"] for x in S["mail"].get(c, []) if x["exp"] > now]
    return {"room": room, "mail": mail}


def link():
    """The pipe: place it once on the page, after the deck. It shows nothing."""
    if not AO_VIVO:
        return
    S, ss = _store(), _state()

    @st.fragment(run_every=1.2 if ss["sala_poll"] else None)
    def _pipe():
        want_poll = False
        v = ss.get("sala-link")
        if isinstance(v, dict):
            for x in v.get("msgs") or []:
                if isinstance(x, dict) and _int(x.get("n"), 10 ** 12) > ss["sala_ack"]:
                    ss["sala_ack"] = _int(x["n"], 10 ** 12)
                    m = x.get("m")
                    if isinstance(m, dict):
                        cid = str(m.get("cid") or "")
                        if _HEX.match(cid) and cid not in ss["sala_cids"]:
                            ss["sala_cids"] = (ss["sala_cids"] + [cid])[-3:]
                        code = str(m.get("sala") or "").upper()
                        if _CODE.match(code):
                            ss["sala_room"] = code
                        try:
                            if handle(m) == "poll":
                                want_poll = True
                        except Exception:   # a malformed message must never take the page down with it
                            pass
        _link(ack=ss["sala_ack"], down=_down(S, ss) if ss["sala_poll"] else None, key="sala-link", default=None)
        if want_poll and not ss["sala_poll"]:
            ss["sala_poll"] = True
            st.rerun()

    _pipe()
