/* =============================================================================
   Обмен результатами.

   Ссылка самодостаточна: весь турнир упакован в хеш адреса (#t=...), поэтому
   работает на статичном хостинге вроде GitHub Pages — сервер и база не нужны.
   Формат компактный (индексы игроков вместо id), кодировка — URL-safe base64
   поверх UTF-8, так что кириллица в именах не ломается.
   ============================================================================= */
window.App = window.App || {};
(function (App) {
  'use strict';

  var U = App.U;
  var MAX_URL = 8000; // дальше ссылка рискует не пережить мессенджеры

  function b64encode(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64decode(s) {
    var norm = s.replace(/-/g, '+').replace(/_/g, '/');
    while (norm.length % 4) norm += '=';
    var bin = atob(norm);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  /** Турнир → компактный объект (игроки как индексы). */
  /** Тайминг в ссылку: время старта плюс смещения фактических концов раундов. */
  function packTiming(t) {
    if (!t.timing || !t.timing.start) return null;
    var c = t.timing;
    var actual = c.actual || {};
    var offsets = t.rounds.map(function (rd, i) {
      return actual[i] == null ? -1 : Math.round((actual[i] - c.start) / 1000);
    });
    return [c.start, c.warmupMin, c.changeMin, c.bookingMin, offsets];
  }

  function unpackTiming(tm) {
    if (!tm) return null;
    var actual = {};
    (tm[4] || []).forEach(function (off, i) {
      if (off >= 0) actual[i] = tm[0] + off * 1000;
    });
    return {
      start: tm[0], warmupMin: tm[1], changeMin: tm[2], bookingMin: tm[3], actual: actual
    };
  }

  function pack(t) {
    var idx = {};
    t.players.forEach(function (p, i) { idx[p.id] = i; });
    return {
      tm: packTiming(t),
      v: 1,
      n: t.name,
      d: t.createdAt,
      s: t.status,
      c: [t.config.courts, t.config.points, t.config.rounds, t.config.seed || 0, t.config.ranking || 'delta'],
      p: t.players.map(function (p) { return p.name; }),
      r: t.rounds.map(function (rd) {
        return rd.matches.map(function (m) {
          return [m.court, idx[m.a[0]], idx[m.a[1]], idx[m.b[0]], idx[m.b[1]],
            m.sa == null ? -1 : m.sa, m.sb == null ? -1 : m.sb];
        });
      })
    };
  }

  function unpack(o) {
    if (!o || !o.p || !o.r) throw new Error('bad payload');
    var players = o.p.map(function (name, i) { return { id: 'p' + i, name: String(name) }; });
    var ids = players.map(function (p) { return p.id; });

    var rounds = o.r.map(function (ms) {
      var used = {};
      var matches = ms.map(function (m) {
        [m[1], m[2], m[3], m[4]].forEach(function (i) { used[i] = true; });
        return {
          court: m[0],
          a: [ids[m[1]], ids[m[2]]],
          b: [ids[m[3]], ids[m[4]]],
          sa: m[5] < 0 ? null : m[5],
          sb: m[6] < 0 ? null : m[6]
        };
      });
      var rest = ids.filter(function (id, i) { return !used[i]; });
      return { matches: matches, rest: rest };
    });

    return {
      id: U.uid(),
      name: o.n || 'Американо',
      createdAt: o.d || Date.now(),
      updatedAt: Date.now(),
      status: o.s || 'finished',
      config: {
        courts: o.c[0], points: o.c[1], rounds: o.c[2], seed: o.c[3],
        ranking: o.c[4] === 'wins' ? 'wins' : 'delta'
      },
      timing: unpackTiming(o.tm),
      players: players,
      rounds: rounds,
      currentRound: 0,
      imported: true
    };
  }

  function encode(t) { return b64encode(JSON.stringify(pack(t))); }
  function decode(code) { return unpack(JSON.parse(b64decode(code))); }

  function baseUrl() {
    return location.origin + location.pathname;
  }

  /** Ссылка на результаты; null, если данные слишком объёмные для адреса. */
  function link(t) {
    var url = baseUrl() + '#t=' + encode(t);
    return url.length > MAX_URL ? null : url;
  }

  /** Текстовая сводка — для мессенджера. `urlOverride` подставляет ссылку трансляции. */
  function summary(t, urlOverride) {
    var st = App.Stats.compute(t);
    var medals = ['🥇', '🥈', '🥉'];
    var lines = [];

    lines.push('🎾 Американо — «' + t.name + '»');
    lines.push(U.fmtDate(t.createdAt) + ' · ' + t.players.length + ' ' +
      U.plural(t.players.length, 'игрок', 'игрока', 'игроков') + ' · ' +
      t.rounds.length + ' ' + U.plural(t.rounds.length, 'раунд', 'раунда', 'раундов') +
      ' · до ' + t.config.points + ' очков');
    lines.push('Места — ' + App.Stats.RANKING[st.ranking].short);
    lines.push('');

    st.list.forEach(function (r) {
      var place = r.rank <= 3 ? medals[r.rank - 1] : r.rank + '.';
      lines.push(place + ' ' + r.name + ' — ' + r.won + 'В-' + r.drawn + 'Н-' + r.lost + 'П · ' +
        r.pf + ':' + r.pa + ' · ' + U.signed(r.delta));
    });

    if (!st.complete) lines.push('\nСыграно матчей: ' + st.done + ' из ' + st.total);

    var url = urlOverride || link(t);
    if (url) { lines.push(''); lines.push(url); }
    return lines.join('\n');
  }

  function copy(text) {
    // Clipboard API отказывает вне пользовательского жеста и в части браузеров —
    // тогда пробуем старый способ через скрытое поле.
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      ok ? resolve() : reject(new Error('copy failed'));
    });
  }

  /** Системный «Поделиться», с откатом на копирование в буфер. */
  function share(t) {
    var text = summary(t);
    if (navigator.share) {
      return navigator.share({ title: 'Американо — ' + t.name, text: text })
        .then(function () { return 'shared'; })
        .catch(function (err) {
          if (err && err.name === 'AbortError') return 'cancelled';
          return copy(text).then(function () { return 'copied'; });
        });
    }
    return copy(text).then(function () { return 'copied'; });
  }

  function download(t) {
    var blob = new Blob([JSON.stringify(t, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'americano-' + t.name.replace(/[^\wа-яА-ЯёЁ-]+/g, '_') + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /** Прочитать турнир из адреса (#t=...), если он там есть. */
  function readFromHash() {
    var hash = location.hash || '';
    var m = hash.match(/^#t=(.+)$/);
    if (!m) return null;
    try { return decode(m[1]); } catch (e) { return null; }
  }

  function clearHash() {
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    else location.hash = '';
  }

  App.Share = {
    encode: encode, decode: decode, link: link, summary: summary,
    share: share, copy: copy, download: download,
    readFromHash: readFromHash, clearHash: clearHash
  };
})(window.App);
