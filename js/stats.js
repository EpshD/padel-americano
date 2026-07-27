/* =============================================================================
   Статистика и турнирная таблица.

   Место определяется по набранным очкам (классика Американо), при равенстве —
   по дельте (забито минус пропущено), затем по числу побед, затем по имени.
   Одинаковые показатели дают одно и то же место (делёж).
   ============================================================================= */
window.App = window.App || {};
(function (App) {
  'use strict';

  function isScored(m) {
    return m && m.sa != null && m.sb != null;
  }

  function roundState(rd) {
    var done = 0;
    rd.matches.forEach(function (m) { if (isScored(m)) done++; });
    return { done: done, total: rd.matches.length, complete: done === rd.matches.length && rd.matches.length > 0 };
  }

  function emptyRow(p) {
    return {
      id: p.id, name: p.name,
      played: 0, won: 0, lost: 0, drawn: 0,
      pf: 0, pa: 0, delta: 0, rank: 0
    };
  }

  /** Полный расчёт: строки таблицы + прогресс турнира. */
  function compute(t) {
    var rows = {};
    t.players.forEach(function (p) { rows[p.id] = emptyRow(p); });

    var done = 0, total = 0;

    t.rounds.forEach(function (rd) {
      rd.matches.forEach(function (m) {
        total++;
        if (!isScored(m)) return;
        done++;
        addTeam(rows, m.a, m.sa, m.sb);
        addTeam(rows, m.b, m.sb, m.sa);
      });
    });

    var list = t.players.map(function (p) {
      var r = rows[p.id];
      r.delta = r.pf - r.pa;
      return r;
    });

    var mode = ranking(t);
    list.sort(mode === 'wins' ? byWins : byDelta);

    var rank = 0;
    list.forEach(function (r, i) {
      var prev = list[i - 1];
      var same = prev && prev.delta === r.delta && prev.won === r.won;
      rank = same ? prev.rank : i + 1;
      r.rank = rank;
    });

    return {
      list: list, done: done, total: total,
      complete: total > 0 && done === total,
      ranking: mode
    };
  }

  /* Системы определения победителя (выбираются при создании турнира). */
  var RANKING = {
    delta: {
      title: 'По дельте',
      short: 'по дельте',
      /* продолжение фразы «место …» — подставляется в подписи разных экранов */
      hint: 'по разнице забитых и пропущенных очков; при равенстве — по числу побед',
      key: 'delta'
    },
    wins: {
      title: 'По играм',
      short: 'по играм',
      hint: 'по числу выигранных матчей; при равенстве — по дельте',
      key: 'won'
    }
  };

  /** Система турнира; у турниров, созданных раньше выбора, — по дельте. */
  function ranking(t) {
    return t && t.config && t.config.ranking === 'wins' ? 'wins' : 'delta';
  }

  function byDelta(a, b) {
    return (b.delta - a.delta) || (b.won - a.won) || a.name.localeCompare(b.name, 'ru');
  }

  function byWins(a, b) {
    return (b.won - a.won) || (b.delta - a.delta) || a.name.localeCompare(b.name, 'ru');
  }

  function addTeam(rows, ids, scored, conceded) {
    ids.forEach(function (id) {
      var r = rows[id];
      if (!r) return;
      r.played++;
      r.pf += scored;
      r.pa += conceded;
      if (scored > conceded) r.won++;
      else if (scored < conceded) r.lost++;
      else r.drawn++;
    });
  }

  App.Stats = {
    compute: compute, roundState: roundState, isScored: isScored,
    ranking: ranking, RANKING: RANKING
  };
})(window.App);
