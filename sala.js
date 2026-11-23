/* The live room of a deck served by the Streamlit shell. sala.py puts this script at the end of the deck, with its
   settings in window.DECK_SALA = {pid, sala, chave, static, audio, ice, url, poll, ptime, muitos, limpa}.

   The device that presents makes a room code of its own (kept in this browser), shows a QR that carries it and reports
   where the deck is. A page opened with ?sala=<code> follows: same slide, same step, as they change. The presenter page
   opened on another device with the presenter key follows too, moves the presentation and can be its microphone.
   With audio on, the microphone goes from the presenter's device straight to each listener (WebRTC, nothing in
   between), set up for the shortest delay a browser gives.

   Up to the server:   BroadcastChannel → the sala_link component → sala.py
   Down from it:       small JSON files under app/static/salas/ fetched twice a second, or the same data through the pipe

   Keys on the presenting screen: Q shows the QR for the room; A turns the microphone on and off (when audio is on). */
(function () {
  'use strict';
  var CFG = window.DECK_SALA, Deck = window.Deck;
  if (!CFG || !Deck || typeof BroadcastChannel === 'undefined') return;
  var W = window, D = document, P = W;
  try { if (W.parent !== W && W.parent.document) P = W.parent; } catch (e) { P = W; }   // the Streamlit page: same origin, and the frame allowed to use the microphone

  /* ---------------------------------------------------------------- QR code
     Byte mode, versions 1–12, level M when it costs one version at most, else L. Checked module by module against
     python-qrcode on 576 cases and read back with zxing and OpenCV. */
  var QR = (function () {
    var ECC = { L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24], M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22] };
    var BLOCKS = { L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4], M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8] };
    var FORMAT = { L: 1, M: 0 }, MAXV = 12;
    function rawModules(v) {
      var r = (16 * v + 128) * v + 64;
      if (v >= 2) { var a = Math.floor(v / 7) + 2; r -= (25 * a - 10) * a - 55; if (v >= 7) r -= 36; }
      return r;
    }
    function dataCodewords(v, lv) { return Math.floor(rawModules(v) / 8) - ECC[lv][v] * BLOCKS[lv][v]; }
    function utf8(s) { var b = unescape(encodeURIComponent(s)), o = []; for (var i = 0; i < b.length; i++) o.push(b.charCodeAt(i)); return o; }
    function mul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; }
    function divisor(deg) { var r = [], i, j, root = 1; for (i = 0; i < deg - 1; i++) r.push(0); r.push(1); for (i = 0; i < deg; i++) { for (j = 0; j < deg; j++) { r[j] = mul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = mul(root, 2); } return r; }
    function remainder(data, div) { var r = div.map(function () { return 0; }); data.forEach(function (b) { var f = b ^ r.shift(); r.push(0); div.forEach(function (c, i) { r[i] ^= mul(c, f); }); }); return r; }
    function codewords(bytes, v, lv) {
      var cap = dataCodewords(v, lv), bits = [], i, k;
      function put(val, len) { for (var q = len - 1; q >= 0; q--) bits.push((val >>> q) & 1); }
      put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(function (b) { put(b, 8); });
      put(0, Math.min(4, cap * 8 - bits.length)); put(0, (8 - bits.length % 8) % 8);
      for (var pad = 0xEC; bits.length < cap * 8; pad ^= 0xEC ^ 0x11) put(pad, 8);
      var data = []; for (i = 0; i < bits.length; i += 8) { var x = 0; for (k = 0; k < 8; k++) x = (x << 1) | bits[i + k]; data.push(x); }
      var nb = BLOCKS[lv][v], ecl = ECC[lv][v], raw = Math.floor(rawModules(v) / 8), short = nb - raw % nb, slen = Math.floor(raw / nb), div = divisor(ecl), blocks = [], at = 0;
      for (i = 0; i < nb; i++) { var d = data.slice(at, at + slen - ecl + (i < short ? 0 : 1)); at += d.length; var ec = remainder(d, div); if (i < short) d.push(0); blocks.push(d.concat(ec)); }
      var out = [];
      for (i = 0; i < blocks[0].length; i++) blocks.forEach(function (b, j) { if (i !== slen - ecl || j >= short) out.push(b[i]); });
      return out;
    }
    function build(v, lv, cw, mask) {
      var n = v * 4 + 17, m = [], fn = [], i, j;
      for (i = 0; i < n; i++) { m.push(new Array(n).fill(false)); fn.push(new Array(n).fill(false)); }
      function set(x, y, dark) { m[y][x] = !!dark; fn[y][x] = true; }
      function finder(cx, cy) { for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) { var d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy; if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4); } }
      function align(cx, cy) { for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
      for (i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
      finder(3, 3); finder(n - 4, 3); finder(3, n - 4);
      if (v >= 2) {
        var na = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2, pos = [6];
        for (var p = n - 7; pos.length < na; p -= step) pos.splice(1, 0, p);
        pos.forEach(function (a, ia) { pos.forEach(function (b, ib) { if (!((ia === 0 && ib === 0) || (ia === 0 && ib === na - 1) || (ia === na - 1 && ib === 0))) align(a, b); }); });
      }
      function format(mk) {
        var data = FORMAT[lv] << 3 | mk, rem = data, k;
        for (k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
        var bits = (data << 10 | rem) ^ 0x5412, b = function (q) { return (bits >>> q) & 1; };
        for (k = 0; k <= 5; k++) set(8, k, b(k));
        set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8));
        for (k = 9; k < 15; k++) set(14 - k, 8, b(k));
        for (k = 0; k < 8; k++) set(n - 1 - k, 8, b(k));
        for (k = 8; k < 15; k++) set(8, n - 15 + k, b(k));
        set(8, n - 8, 1);
      }
      format(0);
      if (v >= 7) {
        var rem = v; for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
        var vb = v << 12 | rem;
        for (i = 0; i < 18; i++) { var bit = (vb >>> i) & 1, a = n - 11 + i % 3, b2 = Math.floor(i / 3); set(a, b2, bit); set(b2, a, bit); }
      }
      var k = 0, total = cw.length * 8;
      for (var right = n - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (var vert = 0; vert < n; vert++) for (j = 0; j < 2; j++) {
          var x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
          if (!fn[y][x] && k < total) { m[y][x] = ((cw[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k++; }
        }
      }
      function applyMask(mk) {
        for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
          if (fn[y][x]) continue;
          var inv = mk === 0 ? (x + y) % 2 === 0 : mk === 1 ? y % 2 === 0 : mk === 2 ? x % 3 === 0 : mk === 3 ? (x + y) % 3 === 0 : mk === 4 ? (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0
            : mk === 5 ? x * y % 2 + x * y % 3 === 0 : mk === 6 ? (x * y % 2 + x * y % 3) % 2 === 0 : ((x + y) % 2 + x * y % 3) % 2 === 0;
          if (inv) m[y][x] = !m[y][x];
        }
      }
      function penalty() {
        var res = 0, x, y, dark = 0;
        function runs(get) {
          for (var a = 0; a < n; a++) {
            var color = false, run = 0, hist = [0, 0, 0, 0, 0, 0, 0];
            var add = function (r) { if (hist[0] === 0) r += n; hist.pop(); hist.unshift(r); };
            var count = function () { var c = hist[1], core = c > 0 && hist[2] === c && hist[3] === c * 3 && hist[4] === c && hist[5] === c; return (core && hist[0] >= c * 4 && hist[6] >= c ? 1 : 0) + (core && hist[6] >= c * 4 && hist[0] >= c ? 1 : 0); };
            for (var b = 0; b < n; b++) {
              if (get(a, b) === color) { run++; if (run === 5) res += 3; else if (run > 5) res++; }
              else { add(run); if (!color) res += count() * 40; color = get(a, b); run = 1; }
            }
            if (color) { add(run); run = 0; }
            run += n; add(run); res += count() * 40;
          }
        }
        runs(function (a, b) { return m[a][b]; }); runs(function (a, b) { return m[b][a]; });
        for (y = 0; y < n - 1; y++) for (x = 0; x < n - 1; x++) { var c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) res += 3; }
        for (y = 0; y < n; y++) for (x = 0; x < n; x++) if (m[y][x]) dark++;
        return res + (Math.ceil(Math.abs(dark * 20 - n * n * 10) / (n * n)) - 1) * 10;
      }
      if (mask == null) { var best = 1e9; for (i = 0; i < 8; i++) { applyMask(i); format(i); var pn = penalty(); if (pn < best) { best = pn; mask = i; } applyMask(i); } }
      applyMask(mask); format(mask);
      return { size: n, version: v, level: lv, mask: mask, get: function (x, y) { return m[y][x]; } };
    }
    function matrix(text, o) {
      o = o || {};
      var bytes = utf8(text), fit = function (lv) { for (var v = 1; v <= MAXV; v++) if (bytes.length + (v < 10 ? 2 : 3) <= dataCodewords(v, lv)) return v; return 0; };
      var vl = fit('L'), vm = fit('M'), lv = o.level || (vm && vm <= vl + 1 ? 'M' : 'L'), v = o.version || (lv === 'M' ? vm : vl);
      if (!v) throw new Error('QR: text too long');
      return build(v, lv, codewords(bytes, v, lv), o.mask);
    }
    function svg(text, o) {
      o = o || {};
      var q = matrix(text, o), b = o.border == null ? 3 : o.border, n = q.size + b * 2, d = '';
      for (var y = 0; y < q.size; y++) for (var x = 0; x < q.size; x++) if (q.get(x, y)) { var x0 = x; while (x + 1 < q.size && q.get(x + 1, y)) x++; d += 'M' + (x0 + b) + ' ' + (y + b) + 'h' + (x - x0 + 1) + 'v1h-' + (x - x0 + 1) + 'z'; }
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges">' + (o.light === 'none' ? '' : '<rect width="' + n + '" height="' + n + '" fill="' + (o.light || '#fff') + '"/>') +
        '<path d="' + d + '" fill="' + (o.dark || '#000') + '"/></svg>';
    }
    return { matrix: matrix, svg: svg };
  })();

  /* ---------------------------------------------------------------- small things */
  var ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', STORE = 'deck-sala:' + D.title;
  function rnd(n, set) { var a = new Uint8Array(n), s = ''; W.crypto.getRandomValues(a); set = set || '0123456789abcdef'; for (var i = 0; i < n; i++) s += set[a[i] % set.length]; return s; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function $(sel, el) { return (el || D).querySelector(sel); }
  function saved(v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(STORE) || 'null'); localStorage.setItem(STORE, JSON.stringify(v)); return v; } catch (e) { return v || null; } }
  function base() {   // the app's address as people type it: the outermost page we can read, without the page name or Streamlit Cloud's inner path
    if (CFG.url) return CFG.url.replace(/\/+$/, '') + '/';
    var w = P; try { while (w.parent && w.parent !== w && w.parent.location.href) w = w.parent; } catch (e) {}
    var u = new URL(w.location.href);
    return u.origin + u.pathname.replace(/\/~\/\+(?=\/|$)/, '').replace(/\/apresentador\/?$/i, '/').replace(/\/?$/, '/');
  }
  function audience() { return base() + '?sala=' + code; }
  function presenter(who) { return base() + 'Apresentador?sala=' + code + '&chave=' + key + (who ? '&quem=' + encodeURIComponent(who) : ''); }
  var lock = null;
  function wake() { try { if (!lock && navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { lock = l; l.addEventListener('release', function () { lock = null; }); }, function () {}); } catch (e) {} }
  D.addEventListener('visibilitychange', function () { if (!D.hidden && (micOn || lwant)) wake(); });

  /* ---------------------------------------------------------------- who this page is */
  var con = false, role = '';   // host: the presenting screen · follow: the room's phones · local / remote: the presenter page on this device / on another
  var code = '', key = '', live = false, room = null, roomMark = '', changedAt = 0, everGot = false, joinedAt = 0;
  var AUD = !!CFG.audio && typeof RTCPeerConnection !== 'undefined';
  function who() {   // known once the deck has booted: only then does it say whether it opened as the presenter page
    con = Deck.console !== undefined ? Deck.console != null : typeof W.DECK_CONSOLE === 'string';
    role = con ? (CFG.sala ? 'remote' : 'local') : (CFG.sala ? 'follow' : 'host');
    if (role === 'follow' || role === 'remote') { code = String(CFG.sala).toUpperCase(); key = CFG.chave || ''; return; }
    var c = saved();
    if (role === 'host' && !(c && c.code && c.key)) c = saved({ code: rnd(5, ALPHA), key: rnd(24) });
    if (c && c.code) { code = c.code; key = c.key; }
  }

  /* ---------------------------------------------------------------- the way up and the way down */
  /* The deck's frame and the pipe's frame sit on the same Streamlit page and agree on a channel name through it. The
     name belongs to the page, not to the Streamlit session: when the connection to the server is lost and comes back
     (a restart, a long network gap), nothing here changes, so the deck is not reloaded under the presenter. */
  var PID = (function () { try { var o = P.__deckSala = P.__deckSala || {}; return o.pid = o.pid || rnd(12); } catch (e) { return 'page'; } })();
  var cid = rnd(20), bc = new BroadcastChannel('deck-sala:' + PID), piped = false, out = [], seenMail = {}, useStatic = !!CFG.static, want = {}, gotAt = Date.now(), tAsk = 0;
  bc.onmessage = function (e) {
    var m = e.data || {};
    if (m.dir !== 'down') return;
    if (m.pipe) { piped = true; flush(); }
    if (m.data) { gotAt = Date.now(); down(m.data); }
  };
  function up(m) { m.cid = cid; out.push(m); flush(); }
  function flush() { if (piped) while (out.length) bc.postMessage({ dir: 'up', msg: out.shift() }); }
  var hail = setInterval(function () { if (piped) clearInterval(hail); else bc.postMessage({ dir: 'up', hail: 1 }); }, 300);
  function down(d) {
    if (d.room) onRoom(d.room);
    (d.mail || []).forEach(function (m) { if (!seenMail[m.id]) { seenMail[m.id] = 1; onMail(m); } });
  }
  var appRoot = (function () {   // where this app lives: the page's address without its page name (Streamlit Cloud serves the app under /~/+/)
    try { var u = new URL(P.location.href); return u.origin + u.pathname.replace(/\/apresentador\/?$/i, '/').replace(/[^\/]*$/, ''); } catch (e) { return '/'; }
  })();
  function file(name) {
    return fetch(appRoot + 'app/static/salas/' + name + '.json?' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  var tRoom = 0, tMail = 0, tHi = 0, tBeat = 0, tStat = 0;
  function every() {   // how often this page asks where the presentation is. Past 20 phones each asks a little less often,
    if (role === 'host' || role === 'local') return 2500;   // so a full room never asks the server more than about 40 times a second
    var base = CFG.poll || 500, v = role === 'follow' && room && room.live ? room.v | 0 : 0;
    return Math.max(base, Math.min(1500, 25 * v));
  }
  setInterval(function () {
    var now = Date.now(), slow = D.hidden;
    if (!role) return;
    if (!code) { if (role === 'local') { var c = saved(); if (c && c.code) { code = c.code; key = c.key; join(); } } return; }
    if (useStatic) {
      if (now - tRoom >= (slow ? 4000 : every())) { tRoom = now; file(code).then(function (r) { if (r) down({ room: r }); }); }
      if (Object.keys(want).length && now - tMail >= (slow ? 1500 : 350)) { tMail = now; file('m-' + cid).then(function (r) { if (r) down({ mail: r.msgs }); }); }
      if (!everGot && joinedAt && now - joinedAt > 6000) { useStatic = false; gotAt = tAsk = now; up({ t: 'poll', sala: code }); }   // the files are not reaching us: ask for the slower way
    } else if (now - gotAt > 10000 && now - tAsk > 10000) { tAsk = now; up({ t: 'poll', sala: code }); }   // served through the pipe and silent for a while (a new session after a reconnect): ask again
    if (!con) moved();
    if (role === 'follow' && now - tHi > 60000) { tHi = now; up({ t: 'hi', sala: code }); }
    if (role === 'host' && live && now - tBeat > 8000) sendPos();
    if (micOn && now - tBeat2 > 20000) { tBeat2 = now; up({ t: 'audio', sala: code, key: key, on: true }); }
    if (lstate === 'on' && now - tStat > 2000) { tStat = now; stats(); }
    if (role === 'remote' && Deck.feed && room && room.live && fresh()) Deck.feed(null, feedLabel());
    if (now - paintedAt > 1000) paint();
  }, 125);
  var tBeat2 = 0, paintedAt = 0;

  function join() { joinedAt = Date.now(); want.join = 1; setTimeout(function () { delete want.join; }, 12000); up({ t: 'join', sala: code, role: role === 'host' ? 'host' : role === 'follow' ? 'follow' : 'console', key: key || undefined, deck: D.title, n: Deck.count }); }
  function onMail(m) {
    if (m.t === 'joined') {
      delete want.join;
      if (m.ok) { live = true; if (role === 'host') { want.host = 1; sendPos(); slots(); } keyOk = !!m.key; }
      else if (m.why === 'taken' && role === 'host') { code = rnd(5, ALPHA); saved({ code: code, key: key }); join(); }
      paint();
    }
    else if (m.t === 'cmd' && role === 'host') command(m);
    else if (m.t === 'sig') signal(m);
    else if (m.t === 'micoff' && micOn) { micStop(); say('O microfone passou para outro aparelho.'); }
  }
  var keyOk = false;
  function fresh() { return !!room && Date.now() - changedAt < 30000; }
  function feedLabel() { return 'sala ' + code + (key ? ' · você controla a apresentação' : ' · acompanhando'); }
  function onRoom(r) {
    if (!r || r.sala !== code) return;
    everGot = true;
    var mark = r.live ? r.seq + ':' + r.hb : 'x';
    if (mark !== roomMark) { roomMark = mark; changedAt = Date.now(); }
    room = r;
    if (r.live) {
      if (micOn && !(r.audio && r.audio.on) && Date.now() - tBeat2 > 3000) { tBeat2 = Date.now(); up({ t: 'audio', sala: code, key: key, on: true }); }   // the server forgot the microphone (it restarted): say it again
      if (role === 'follow') follow();
      else if (role === 'remote' && Deck.feed && fresh()) Deck.feed({ i: r.i, k: r.k }, feedLabel());
      audioState();
    }
    paint();
  }

  /* ---------------------------------------------------------------- the presenting screen */
  var posT = 0, deckRoot = D.querySelector('.deck');
  function isBlank() { return Deck.blank ? !!Deck.blank() : !!(deckRoot && deckRoot.classList.contains('is-blank')); }
  function setBlank(v) { if (Deck.blank && isBlank() !== !!v) Deck.blank(!!v); }   // a deck built before the room existed has no way to be told: it keeps its own
  function sendPos() {
    if (role !== 'host' || !code) return;
    var s = Deck.state; if (s.index < 0) return;
    tBeat = Date.now();
    up({ t: 'pos', sala: code, key: key, i: s.index, k: s.step, n: s.count, blank: isBlank() });
  }
  function command(m) {   // from a presenter's phone
    if (m.cmd === 'next') Deck.next(); else if (m.cmd === 'prev') Deck.prev();
    else if (m.cmd === 'go') Deck.go(Math.max(0, Math.min(Deck.count - 1, m.i | 0)), 0);
    else if (m.cmd === 'blank') setBlank(!isBlank());
  }

  /* ---------------------------------------------------------------- following */
  var attached = true, lastSeq = -1, applying = 0, lastInput = 0;
  ['keydown', 'pointerdown', 'touchstart', 'wheel'].forEach(function (ev) { D.addEventListener(ev, function () { lastInput = Date.now(); }, true); });
  try { if (P !== W) P.document.addEventListener('keydown', function () { lastInput = Date.now(); }, true); } catch (e) {}
  function follow() {
    var r = room, s = Deck.state;
    if (!r || !r.live || !attached || r.seq === lastSeq || s.index < 0) return;
    lastSeq = r.seq; applying = Date.now();
    var i = Math.max(0, Math.min(s.count - 1, r.i | 0)), k = r.k | 0;
    if (isBlank() && !r.blank) setBlank(false);
    if (i !== s.index || k !== s.step) {
      var one = (i === s.index && k === s.step + 1) || (i === s.index + 1 && k === 0 && s.step >= s.steps);   // one click ahead: play it as the room saw it
      if (one && !isBlank()) Deck.next(); else Deck.go(i, k);
    }
    if (!isBlank() && r.blank) setBlank(true);
    posMark = mark();
  }
  var posMark = '';
  function mark() { var s = Deck.state; return s.index + ':' + s.step + ':' + isBlank(); }
  function moved() {   // the deck is somewhere new (its own hook says so at once; the timer below catches decks without the hook)
    var m = mark(); if (m === posMark || !role) return; posMark = m;
    if (role === 'host') { clearTimeout(posT); posT = setTimeout(sendPos, 25); return; }
    if (role !== 'follow' || !room || !room.live) return;
    var now = Date.now(), s = Deck.state, same = s.index === room.i && s.step === room.k;
    if (attached && !same && now - applying > 500 && now - lastInput < 900) { attached = false; paint(); }   // the person turned a page: leave them there
    else if (!attached && same) { attached = true; lastSeq = room.seq; paint(); }
  }
  Deck.on('pos', moved);
  function rejoin() { attached = true; lastSeq = -1; follow(); paint(); }

  /* ---------------------------------------------------------------- sound: the microphone side
     One connection per listener, answered a few at a time. Opus mono for voice, 10 ms packets (20 past a full room),
     in-band error correction, no silence suppression. The browser's echo canceller stays off: nothing is played here. */
  var mic = null, micTrack = null, micOn = false, pcs = {}, queue = [], busy = 0;
  function opus(sdp, ptime) {   // voice settings on the Opus line, and the packet time right after it
    var done = false;
    return sdp.replace(/a=(?:max)?ptime:\d+\r?\n/g, '').replace(/a=fmtp:(\d+) ([^\r\n]*)/g, function (all, pt, rest) {
      if (!new RegExp('a=rtpmap:' + pt + ' opus/', 'i').test(sdp)) return all;
      var kv = {}; rest.split(';').forEach(function (p) { var i = p.indexOf('='); if (i > 0) kv[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
      kv.minptime = 10; kv.useinbandfec = 1; kv.usedtx = 0; kv.stereo = 0; kv['sprop-stereo'] = 0; kv.maxaveragebitrate = 32000;
      var line = 'a=fmtp:' + pt + ' ' + Object.keys(kv).map(function (k) { return k + '=' + kv[k]; }).join(';');
      if (!done) { done = true; line += '\r\na=ptime:' + ptime; }
      return line;
    });
  }
  function gathered(pc, ms) {
    return new Promise(function (ok) {
      if (pc.iceGatheringState === 'complete') return ok();
      var t = setTimeout(ok, ms);
      pc.addEventListener('icegatheringstatechange', function () { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
    });
  }
  function listeners() { return Object.keys(pcs).filter(function (k) { return pcs[k].connectionState === 'connected'; }).length; }
  function onAir() { return micOn || !!(AUD && room && room.live && room.audio && room.audio.on); }
  function micStart() {
    if (!AUD || !key || micOn) return;
    var md = P.navigator.mediaDevices || navigator.mediaDevices;
    if (!md || !md.getUserMedia) return say('este endereço não deixa usar o microfone (precisa ser https)');
    md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: !!CFG.limpa, autoGainControl: true, channelCount: 1 } }).then(function (s) {
      mic = s; micTrack = s.getAudioTracks()[0];
      try { micTrack.contentHint = 'speech'; } catch (e) {}
      micTrack.addEventListener('ended', micStop);
      micOn = true; want.mic = 1; tBeat2 = Date.now();
      up({ t: 'audio', sala: code, key: key, on: true });
      wake(); paint();
    }, function (e) { say(e && e.name === 'NotAllowedError' ? 'O navegador não liberou o microfone: permita o microfone para este site e tente de novo.' : 'Microfone indisponível neste aparelho.'); });
  }
  function micStop() {
    if (!micOn) return;
    micOn = false; delete want.mic; queue = [];
    Object.keys(pcs).forEach(function (k) { try { pcs[k].close(); } catch (e) {} }); pcs = {};
    if (mic) mic.getTracks().forEach(function (t) { t.stop(); });
    mic = micTrack = null;
    up({ t: 'audio', sala: code, key: key, on: false });
    paint();
  }
  function pump() {
    while (busy < 4 && queue.length) {
      busy++;
      var done = function () { busy--; pump(); };
      answer(queue.shift()).then(done, done);
    }
  }
  function answer(m) {
    var PC = P.RTCPeerConnection || RTCPeerConnection, from = m.from, pc = new PC({ iceServers: CFG.ice || [] });
    if (pcs[from]) { try { pcs[from].close(); } catch (e) {} }
    pcs[from] = pc;
    pc.onconnectionstatechange = function () {
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && pcs[from] === pc) { try { pc.close(); } catch (e) {} delete pcs[from]; }
      paint();
    };
    var crowd = Math.max(room && room.live ? room.v | 0 : 0, Object.keys(pcs).length);
    var pt = crowd > (CFG.muitos || 16) ? 20 : (CFG.ptime || 10);   // a full room gets half the packets: kinder to the Wi-Fi, about 10 ms more delay
    pc.addTrack(micTrack, mic);
    return pc.setRemoteDescription({ type: 'offer', sdp: opus(m.data.offer, pt) })
      .catch(function () { return pc.setRemoteDescription({ type: 'offer', sdp: m.data.offer }); })   // a browser that refuses the tuned lines still gets the plain ones
      .then(function () { return pc.createAnswer(); })
      .then(function (a) { return pc.setLocalDescription({ type: 'answer', sdp: opus(a.sdp, pt) }).catch(function () { return pc.setLocalDescription(a); }); })
      .then(function () { return gathered(pc, 1500); })
      .then(function () {
        try {
          var s = pc.getSenders()[0], p = s.getParameters();
          if (!p.encodings || !p.encodings.length) p.encodings = [{}];
          p.encodings[0].maxBitrate = 32000; p.encodings[0].priority = 'high'; p.encodings[0].networkPriority = 'high';
          s.setParameters(p).catch(function () {});
        } catch (e) {}
        up({ t: 'sig', sala: code, key: key, to: from, data: { answer: pc.localDescription.sdp } });
      });
  }

  /* ---------------------------------------------------------------- sound: the listening side
     Started by a tap, so the phone lets it play. The smallest buffer the browser accepts. The label is an estimate:
     the buffer and the network as the browser measures them, plus about 50 ms for what it cannot see (packets and
     decoding, about 25 ms measured; microphone and wired output, about 25 ms). Bluetooth adds its own 150–250 ms. */
  var lpc = null, lwant = false, lstate = '', lwhy = '', ltry = 0, ltimer = 0, lsrc = 0, lms = 0, lprev = null, laudio = null;
  function listenStart() {
    if (!AUD) return;
    lwant = true; ltry = 0;
    if (!laudio) { laudio = D.createElement('audio'); laudio.setAttribute('playsinline', ''); laudio.autoplay = true; D.body.appendChild(laudio); }
    connect(); wake();
  }
  function listenStop() {
    lwant = false;
    if (lpc) up({ t: 'sig', sala: code, to: 'src', data: { bye: 1 } });
    drop(); lstate = ''; paint();
  }
  function drop() { clearTimeout(ltimer); if (lpc) { try { lpc.close(); } catch (e) {} } lpc = null; lprev = null; lms = 0; delete want.listen; }
  function connect() {
    drop();
    var pc = lpc = new RTCPeerConnection({ iceServers: CFG.ice || [] }), rx = pc.addTransceiver('audio', { direction: 'recvonly' }).receiver;
    try { rx.jitterBufferTarget = 0; } catch (e) {}
    try { rx.playoutDelayHint = 0; } catch (e) {}
    try { laudio.srcObject = new MediaStream([rx.track]); var pl = laudio.play(); if (pl && pl.catch) pl.catch(function () {}); } catch (e) {}
    lstate = 'wait'; lsrc = room && room.audio ? room.audio.id : 0; want.listen = 1; paint();
    pc.onconnectionstatechange = function () {
      if (pc !== lpc) return;
      if (pc.connectionState === 'connected') { lstate = 'on'; ltry = 0; clearTimeout(ltimer); delete want.listen; }
      else if (pc.connectionState === 'failed') again('esta rede não deixou o som chegar direto (Wi-Fi que isola os aparelhos?). Tente pelos dados móveis.');
      paint();
    };
    pc.createOffer().then(function (o) { return pc.setLocalDescription(o); }).then(function () { return gathered(pc, 2000); }).then(function () {
      if (pc !== lpc) return;
      up({ t: 'sig', sala: code, to: 'src', data: { offer: opus(pc.localDescription.sdp, CFG.ptime || 10) } });
      ltimer = setTimeout(function () { if (pc === lpc && lstate === 'wait') again('o microfone não respondeu'); }, 15000);
    }).catch(function () { again('não consegui preparar o som neste navegador'); });
  }
  function again(why) {
    if (!lwant) return;
    if (++ltry <= 2) { drop(); lstate = 'wait'; setTimeout(function () { if (lwant && !lpc) connect(); }, 700 * ltry); }
    else { drop(); lstate = 'err'; lwhy = why; say(why); }
    paint();
  }
  function signal(m) {
    var d = m.data || {};
    if (d.offer && micOn) { if (Object.keys(pcs).length + queue.length < 160) { queue.push(m); pump(); } }
    else if (d.bye && pcs[m.from]) { try { pcs[m.from].close(); } catch (e) {} delete pcs[m.from]; paint(); }
    else if (d.answer && lpc && lstate === 'wait' && !lpc.currentRemoteDescription) lpc.setRemoteDescription({ type: 'answer', sdp: d.answer }).catch(function () { again('o som não combinou com este navegador'); });
  }
  function audioState() {   // the microphone came on, moved to another device, or went quiet
    var a = room && room.audio;
    if (!lwant || !a) return;
    if (a.on && a.id !== lsrc && lstate !== 'wait') { ltry = 0; connect(); }
    else if (!a.on && lstate !== 'off') { drop(); lstate = 'off'; lsrc = 0; }
  }
  function stats() {
    if (!lpc) return;
    lpc.getStats().then(function (rep) {
      var jb = null, rtt = 0;
      rep.forEach(function (s) {
        if (s.type === 'inbound-rtp' && s.kind === 'audio' && s.jitterBufferEmittedCount) {
          if (lprev && s.jitterBufferEmittedCount > lprev.n) jb = (s.jitterBufferDelay - lprev.d) / (s.jitterBufferEmittedCount - lprev.n) * 1000;
          lprev = { n: s.jitterBufferEmittedCount, d: s.jitterBufferDelay };
        }
        if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime != null) rtt = s.currentRoundTripTime * 1000;
      });
      if (jb != null) { lms = Math.round((jb + rtt / 2 + 50) / 5) * 5; paint(); }
    }).catch(function () {});
  }

  /* ---------------------------------------------------------------- what shows */
  var CSS = '.sala-ui,.sala-ui *{box-sizing:border-box}' +
    '.sala-ui{position:fixed;z-index:2147483600;font:700 12px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#fff}' +
    '#sala-bar{left:max(10px,env(safe-area-inset-left));bottom:max(10px,env(safe-area-inset-bottom));display:flex;flex-wrap:wrap;gap:6px;max-width:calc(100vw - 20px);transition:opacity .5s}' +
    '#sala-bar.rest{opacity:.4}#sala-bar button{all:unset;box-sizing:border-box;cursor:pointer;background:#000;color:#fff;border:1px solid #fff;padding:10px 12px;font:inherit;letter-spacing:inherit;-webkit-tap-highlight-color:transparent}' +
    '#sala-bar button.hot{background:#fff;color:#000}#sala-bar button[hidden]{display:none}#sala-bar i{display:inline-block;width:8px;height:8px;background:#e5484d;margin-right:8px}' +
    '#sala-say{left:max(10px,env(safe-area-inset-left));right:max(10px,env(safe-area-inset-right));bottom:calc(max(10px,env(safe-area-inset-bottom)) + 48px);background:#000;border:1px solid #fff;padding:12px 14px;' +
    'font:500 14px/1.4 system-ui,sans-serif;letter-spacing:0;text-transform:none;max-width:560px}' +
    '#sala-qr{inset:0;background:#000;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:5vmin 7vmin;padding:6vmin;letter-spacing:0;text-transform:none;font-weight:400;cursor:pointer;overflow:auto}' +
    '#sala-qr .sala-q{width:min(62vmin,74vw);background:#fff;line-height:0;flex:0 0 auto}#sala-qr .sala-q svg{display:block;width:100%;height:auto}' +
    '#sala-qr .sala-t{display:flex;flex-direction:column;gap:2.2vmin;max-width:min(80vw,46ch)}' +
    '#sala-qr b{font:800 6.2vmin/1.02 var(--f-display,system-ui),system-ui,sans-serif;letter-spacing:-.01em}' +
    '#sala-qr .sala-u{font:500 2.7vmin/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all;opacity:.85}' +
    '#sala-qr .sala-c{font:800 4.4vmin/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.14em}' +
    '#sala-qr .sala-n{font:500 2.4vmin/1.35 system-ui,sans-serif;opacity:.75}#sala-qr .sala-two{display:flex;flex-wrap:wrap;gap:6vmin;justify-content:center}' +
    '#sala-qr .sala-two>div{display:flex;flex-direction:column;gap:2vmin;align-items:flex-start;max-width:44vmin}#sala-qr .sala-two .sala-q{width:min(40vmin,70vw)}#sala-qr .sala-two b{font-size:3.4vmin}' +
    '#sala-rec{left:max(10px,env(safe-area-inset-left));bottom:max(10px,env(safe-area-inset-bottom));width:10px;height:10px;background:#e5484d}#sala-rec[hidden]{display:none}' +
    '#sala-con{margin-left:auto;display:flex;flex-wrap:wrap;gap:8px;align-items:center;opacity:1!important;margin-right:0!important}#sala-con span{opacity:.75}' +
    '#sala-con button.live{background:#e5484d;border-color:#e5484d;color:#fff}';
  function host() { return con ? D.body : (D.querySelector('.deck') || D.body); }
  function make(tag, id, cls) { var e = D.createElement(tag); if (id) e.id = id; e.className = cls || 'sala-ui deck-ui'; host().appendChild(e); return e; }
  var sayT = 0;
  function say(text) {   // a short notice above the bar; it leaves by itself
    var e = $('#sala-say') || make('div', 'sala-say');
    e.textContent = text; e.hidden = false;
    clearTimeout(sayT); sayT = setTimeout(function () { e.hidden = true; }, 9000);
  }
  var bar = null, pill = null, ear = null, restT = 0, earAsked = 0;
  function stir() { if (!bar) return; bar.classList.remove('rest'); clearTimeout(restT); restT = setTimeout(function () { if (attached && lstate !== 'wait' && lstate !== 'err') bar.classList.add('rest'); }, 5000); }
  function paint() {
    paintedAt = Date.now();
    if (role === 'follow') {
      if (!bar) {
        bar = make('div', 'sala-bar');
        pill = D.createElement('button'); ear = D.createElement('button'); bar.appendChild(pill); bar.appendChild(ear);
        pill.addEventListener('click', function (e) { e.stopPropagation(); if (!attached) rejoin(); stir(); });
        ear.addEventListener('click', function (e) {
          e.stopPropagation(); stir();
          if (lwant && lstate !== 'err') return listenStop();
          if (Date.now() - earAsked > 20000) { earAsked = Date.now(); say('Ponha o fone antes: no alto-falante, o som volta para o microfone. Fone com fio atrasa menos que Bluetooth. Toque de novo para ouvir.'); return paint(); }
          earAsked = 0; var s = $('#sala-say'); if (s) s.hidden = true;
          listenStart();
        });
        D.addEventListener('pointerdown', stir, true);
        stir();
      }
      var ok = room && room.live && fresh();
      pill.innerHTML = !room ? 'ligando…' : !room.live ? 'aguardando a apresentação' : !fresh() ? 'apresentação em pausa' : attached ? '<i></i>ao vivo' : '↺ voltar ao vivo · slide ' + ((room.i | 0) + 1);
      pill.classList.toggle('hot', !!ok && !attached);
      var a = room && room.audio && room.audio.on;
      ear.hidden = !(AUD && (a || lwant));
      ear.textContent = !lwant ? (Date.now() - earAsked < 20000 ? '▶ estou de fone: ouvir' : '▶ ouvir') : lstate === 'wait' ? 'ligando o som…' : lstate === 'on' ? '■ ouvindo' + (lms ? ' · ≈' + lms + ' ms' : '') : lstate === 'off' ? 'som em pausa' : '▶ som: tentar de novo';
      ear.classList.toggle('hot', lwant && lstate === 'on');
    }
    else if (role === 'host') {
      var air = onAir(), rec = $('#sala-rec'); if (air && !rec) rec = make('div', 'sala-rec'); if (rec) rec.hidden = !air;   // the red square: the room's microphone is live, here or on a presenter's device
      var q = $('#sala-qr');
      if (q) {
        var n = $('.sala-n', q), v = room && room.live ? room.v | 0 : 0;
        if (n) n.textContent = (live ? (v === 1 ? '1 pessoa acompanhando' : v + ' pessoas acompanhando') : Date.now() - joinedAt > 12000 ? 'a sala não respondeu: recarregue a página' : 'ligando a sala…') + (AUD ? (micOn ? ' · microfone no ar, ' + listeners() + ' ouvindo' : air ? ' · microfone no ar em outro aparelho' : ' · tecla A liga o microfone') : '');
      }
    }
    else {
      var info = $('#sala-info'), mb = $('#sala-mic');
      if (info) info.textContent = code ? 'sala ' + code + (room && room.live ? ' · ' + (room.v | 0) + ' no celular' : '') + (!micOn && onAir() ? ' · som no ar' : '') : '';
      if (mb) { mb.textContent = micOn ? '■ no ar · ' + listeners() + ' ouvindo' : '● microfone'; mb.classList.toggle('live', micOn); mb.hidden = !(code && key); }
      var tb = $('#sala-tel'); if (tb) tb.hidden = !code;
    }
  }
  function slots() {   // a QR the deck already shows (data-sala-qr) becomes the room's own
    if (!code) return;
    Array.prototype.forEach.call(D.querySelectorAll('[data-sala-qr]'), function (el) {
      var svg = QR.svg(audience(), { dark: el.dataset.dark || '#000', light: el.dataset.light || '#fff', border: el.dataset.border == null ? 3 : +el.dataset.border });
      if (el.tagName === 'IMG') el.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); else el.innerHTML = svg;
    });
  }
  function overlay(html) {
    var q = $('#sala-qr'); if (q) q.remove();
    q = make('div', 'sala-qr'); q.innerHTML = html;
    q.addEventListener('click', function () { q.remove(); });
    return q;
  }
  function roomQr() {
    if ($('#sala-qr')) return $('#sala-qr').remove();
    var url = audience();
    overlay('<div class="sala-q">' + QR.svg(url) + '</div><div class="sala-t"><b>Acompanhe no celular</b><span class="sala-u">' + esc(url.replace(/^https?:\/\//, '')) + '</span>' +
      '<span class="sala-c">sala ' + esc(code) + '</span><span class="sala-n"></span></div>');
    paint();
  }
  function phoneQr() {   // on the presenter page only: this one carries the key, so it never goes on the projector
    if ($('#sala-qr')) return $('#sala-qr').remove();
    var who = ''; try { who = localStorage.getItem('deck-who:' + D.title) || ''; } catch (e) {}
    overlay('<div class="sala-two"><div><div class="sala-q">' + QR.svg(presenter(who)) + '</div><b>Seu celular</b><span class="sala-n">Roteiro' + (who ? ' de ' + esc(who) : '') + ', passar os slides' + (AUD ? ' e microfone' : '') +
      '. Só para quem apresenta: não mostre no projetor.</span></div><div><div class="sala-q">' + QR.svg(audience()) + '</div><b>A turma</b><span class="sala-n">' + esc(audience().replace(/^https?:\/\//, '')) +
      '<br>O mesmo QR aparece no projetor com a tecla Q.</span></div></div>');
  }
  function keys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target; if (t && t.tagName && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    var k = e.key;
    if (k === 'Escape' && $('#sala-qr')) $('#sala-qr').remove();
    else if (role === 'host' && (k === 'q' || k === 'Q')) roomQr();
    else if (role === 'host' && AUD && (k === 'a' || k === 'A')) { if (micOn) micStop(); else micStart(); if (!$('#sala-qr')) say(micOn ? 'microfone desligado' : 'ligando o microfone…'); }
    else return;
    e.preventDefault();
  }

  /* ---------------------------------------------------------------- start */
  function start() {
    who();
    var st = D.createElement('style'); st.textContent = CSS; D.head.appendChild(st);
    D.addEventListener('keydown', keys);
    try { if (P !== W) P.document.addEventListener('keydown', keys, true); } catch (e) {}
    if (con) {
      var whos = $('#dc-whos');
      if (whos) {
        var g = D.createElement('span'); g.id = 'sala-con';
        g.innerHTML = '<span id="sala-info"></span>' + (AUD ? '<button id="sala-mic" hidden></button>' : '') + (role === 'local' ? '<button id="sala-tel" hidden>abrir no celular</button>' : '');
        whos.appendChild(g);
        var mb = $('#sala-mic'), tb = $('#sala-tel');
        if (mb) mb.addEventListener('click', function () { if (micOn) micStop(); else micStart(); });
        if (tb) tb.addEventListener('click', phoneQr);
      }
      if (role === 'remote' && !Deck.feed) say('Este deck foi gerado antes da sala ao vivo: gere de novo para o roteiro acompanhar o projetor.');
      if (role === 'remote' && Deck.remote) Deck.remote(function (cmd, i) { if (key) up({ t: 'cmd', sala: code, key: key, cmd: cmd, i: i | 0 }); else say('este celular só acompanha: abra pelo QR do apresentador para controlar'); });
    }
    if (role === 'follow') slots();
    if (code) join();
    paint();
  }
  if (Deck.ready && Deck.ready.then) Deck.ready.then(start); else start();
  W.DeckSala = { get state() { return { role: role, code: code, live: live, room: room, attached: attached, mic: micOn, listeners: listeners(), listen: lstate, ms: lms, piped: piped, files: useStatic }; }, get pc() { return lpc; }, qr: QR, audience: audience, presenter: presenter, listen: listenStart, mute: listenStop, micOn: micStart, micOff: micStop };
})();
