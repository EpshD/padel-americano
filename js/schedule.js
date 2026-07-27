/* =============================================================================
   Генератор расписания Американо.

   ГЛАВНОЕ ПРАВИЛО: каждый игрок должен сыграть в паре с каждым другим ровно
   один раз — с поправкой на вместимость кортов.

   Арифметика полного круга (n игроков, m матчей за раунд = min(корты, n/4)):
   - пар всего            C(n,2) = n(n-1)/2
   - каждый матч закрывает 2 партнёрства (пара A и пара B)
   - матчей на полный круг M = n(n-1)/4
   - раундов              R = M / m       (вверх, если не делится)
   - играет за раунд      4m, отдыхает    n - 4m
   - матчей у игрока      n - 1           (по одному на каждого партнёра)
   - отдыхов у игрока     R - (n - 1)

   Отсюда: R = n(n-1)/(4m) — это же выражение получается из баланса отдыхов
   R*(n - 4m) = n*(R - (n-1)). Житейская формула «отдыхающие + (n-1)» точна
   ровно тогда, когда n = 4m или n = 4m+1, то есть когда отдыхает 0 или 1
   игрок: 9 игроков на 2 корта — как раз этот случай (1 + 8 = 9 раундов).
   При 12 игроках на 2 кортах она уже занижает: нужно 17 раундов, а не 15.

   Полный круг вообще возможен только при чётном числе пар, то есть при
   n % 4 равном 0 или 1. При n % 4 = 2 или 3 одна пара неизбежно останется
   несыгранной — приложение об этом честно предупреждает.

   Как строим: жадное начальное расписание (раунд за раундом) + локальный
   поиск обменами игроков между раундами, кортами и «скамейкой». Стоимость
   штрафует повторные партнёрства (квадратично, вес 100), повторных соперников
   (вес 1) и неравное число сыгранных матчей (вес 400).
   ============================================================================= */
window.App = window.App || {};
(function (App) {
  'use strict';

  var U = App.U;
  var W_PARTNER = 100;
  var W_OPPONENT = 1;
  var W_BALANCE = 400;

  function matrix(n) {
    var m = new Array(n);
    for (var i = 0; i < n; i++) m[i] = new Array(n).fill(0);
    return m;
  }

  /* --- Арифметика турнира -------------------------------------------------- */

  /** Матчей одновременно: ограничение и по кортам, и по числу игроков. */
  function matchesPerRound(playersCount, courts) {
    return Math.max(0, Math.min(courts, Math.floor(playersCount / 4)));
  }

  /** Отдыхают в каждом раунде: игроки минус места на кортах. */
  function restingPerRound(playersCount, courts) {
    return playersCount - matchesPerRound(playersCount, courts) * 4;
  }

  /** Возможен ли полный круг «каждый с каждым в паре» (нужно чётное число пар). */
  function canFullCycle(playersCount) {
    var mod = playersCount % 4;
    return mod === 0 || mod === 1;
  }

  /** Матчей на полный круг: n(n-1)/4 (при n%4 = 2,3 одна пара лишняя — отбрасываем). */
  function fullCycleMatches(playersCount) {
    return Math.floor(playersCount * (playersCount - 1) / 4);
  }

  /** Раундов на полный круг при заданном числе кортов. */
  function fullCycleRounds(playersCount, courts) {
    var per = matchesPerRound(playersCount, courts);
    if (per < 1) return 0;
    return Math.ceil(fullCycleMatches(playersCount) / per);
  }

  /** Рекомендация для экрана настроек. */
  function suggestRounds(playersCount, courts) {
    return U.clamp(fullCycleRounds(playersCount, courts), 1, 40);
  }

  /* --- Состояние расписания ------------------------------------------------ */

  /**
   * Расписание держим «плоско»: на каждый раунд массив слотов
   * (4 подряд = один матч: A1 A2 B1 B2) плюс список отдыхающих.
   * Рядом инкрементально живут матрицы встреч и общая стоимость — это позволяет
   * оценивать обмен игроками за десяток операций вместо полного пересчёта.
   */
  function newState(n, m, rounds) {
    var st = {
      n: n, m: m, rounds: rounds, size: 4 * m,
      slots: [], rest: [], inRound: [],
      partner: matrix(n), opponent: matrix(n),
      played: new Array(n).fill(0),
      target: rounds * 4 * m / n,
      cost: 0,
      repeats: 0,   // сколько пар сыграли вместе больше одного раза
      covered: 0    // сколько пар сыграли вместе хотя бы раз
    };
    for (var r = 0; r < rounds; r++) {
      st.slots.push(new Array(st.size).fill(-1));
      st.rest.push([]);
      st.inRound.push(new Uint8Array(n));
    }
    return st;
  }

  function bumpPair(st, mat, x, y, weight, sign) {
    var before = mat[x][y];
    var after = before + sign;
    st.cost += weight * (after * after - before * before);
    mat[x][y] = after;
    mat[y][x] = after;
    if (mat === st.partner) {
      if (after === 1 && before === 0) st.covered++;
      else if (after === 0 && before === 1) st.covered--;
      // repeats — суммарный «избыток» встреч: сколько партнёрств потрачено впустую
      st.repeats += Math.max(0, after - 1) - Math.max(0, before - 1);
    }
  }

  function bumpPlayed(st, player, sign) {
    var before = st.played[player] - st.target;
    var after = before + sign;
    st.cost += W_BALANCE * (after * after - before * before);
    st.played[player] += sign;
  }

  /** Учесть (sign +1) или снять (sign -1) вклад матча k раунда r. */
  function touchMatch(st, r, k, sign) {
    var s = st.slots[r];
    var a1 = s[4 * k], a2 = s[4 * k + 1], b1 = s[4 * k + 2], b2 = s[4 * k + 3];
    bumpPair(st, st.partner, a1, a2, W_PARTNER, sign);
    bumpPair(st, st.partner, b1, b2, W_PARTNER, sign);
    bumpPair(st, st.opponent, a1, b1, W_OPPONENT, sign);
    bumpPair(st, st.opponent, a1, b2, W_OPPONENT, sign);
    bumpPair(st, st.opponent, a2, b1, W_OPPONENT, sign);
    bumpPair(st, st.opponent, a2, b2, W_OPPONENT, sign);
  }

  /* --- Обмены (обратимы повторным вызовом) --------------------------------- */

  function replaceInRest(st, r, from, to) {
    var list = st.rest[r];
    var i = list.indexOf(from);
    if (i >= 0) list[i] = to;
  }

  /** Поменять местами игроков в двух слотах (в одном раунде или в разных). */
  function swapSlots(st, r1, i1, r2, i2) {
    var k1 = (i1 / 4) | 0, k2 = (i2 / 4) | 0;
    var sameMatch = (r1 === r2 && k1 === k2);

    touchMatch(st, r1, k1, -1);
    if (!sameMatch) touchMatch(st, r2, k2, -1);

    var a = st.slots[r1][i1], b = st.slots[r2][i2];
    st.slots[r1][i1] = b;
    st.slots[r2][i2] = a;
    if (r1 !== r2) {
      st.inRound[r1][a] = 0; st.inRound[r1][b] = 1;
      st.inRound[r2][b] = 0; st.inRound[r2][a] = 1;
      // Игрок в раунде либо играет, либо отдыхает: скамейки обоих раундов
      // обязаны переехать вместе со слотами, иначе один и тот же игрок окажется
      // и на корте, и на скамейке — и следующий же обмен с отдыхающим его удвоит.
      replaceInRest(st, r1, b, a);
      replaceInRest(st, r2, a, b);
    }

    touchMatch(st, r1, k1, 1);
    if (!sameMatch) touchMatch(st, r2, k2, 1);
  }

  /** Посадить игрока из слота на скамейку, а отдыхающего — на его место. */
  function swapWithRest(st, r, slot, restIndex) {
    var k = (slot / 4) | 0;
    touchMatch(st, r, k, -1);

    var a = st.slots[r][slot], b = st.rest[r][restIndex];
    st.slots[r][slot] = b;
    st.rest[r][restIndex] = a;
    st.inRound[r][a] = 0;
    st.inRound[r][b] = 1;
    bumpPlayed(st, a, -1);
    bumpPlayed(st, b, 1);

    touchMatch(st, r, k, 1);
  }

  /* --- Жадное начальное расписание ----------------------------------------- */

  /** Стоимость раскладки одного раунда по текущим матрицам встреч. */
  function roundCost(arr, st, m) {
    var P = st.partner, O = st.opponent, cost = 0;
    for (var k = 0; k < m; k++) {
      var a1 = arr[4 * k], a2 = arr[4 * k + 1], b1 = arr[4 * k + 2], b2 = arr[4 * k + 3];
      var p1 = P[a1][a2], p2 = P[b1][b2];
      cost += W_PARTNER * (p1 * p1 + p2 * p2);
      var o1 = O[a1][b1], o2 = O[a1][b2], o3 = O[a2][b1], o4 = O[a2][b2];
      cost += W_OPPONENT * (o1 * o1 + o2 * o2 + o3 * o3 + o4 * o4);
    }
    return cost;
  }

  /** Расставить выбранных игроков по кортам и командам с минимумом повторов. */
  function arrangeRound(playing, st, m, rng) {
    var size = m * 4;
    var best = playing.slice(), bestCost = Infinity;

    for (var attempt = 0; attempt < 8; attempt++) {
      var arr = U.shuffle(playing.slice(), rng);
      var cost = roundCost(arr, st, m);
      var sweeps = 0, improved = true;

      while (improved && sweeps++ < 24) {
        improved = false;
        for (var i = 0; i < size - 1; i++) {
          for (var j = i + 1; j < size; j++) {
            var a = arr[i], b = arr[j];
            arr[i] = b; arr[j] = a;
            var c = roundCost(arr, st, m);
            if (c < cost - 1e-9) { cost = c; improved = true; }
            else { arr[i] = a; arr[j] = b; }
          }
        }
        if (cost === 0) break;
      }

      if (cost < bestCost) { bestCost = cost; best = arr.slice(); }
      if (bestCost === 0) break;
    }
    return best;
  }

  /** Заполнить всё расписание раунд за раундом: играют те, кто меньше играл. */
  function greedyFill(st, rng) {
    var n = st.n, size = st.size;
    var restStreak = new Array(n).fill(0);

    for (var r = 0; r < st.rounds; r++) {
      var order = U.shuffle(U.range(n), rng).sort(function (a, b) {
        return (st.played[a] - st.played[b]) || (restStreak[b] - restStreak[a]);
      });
      var playing = arrangeRound(order.slice(0, size), st, st.m, rng);
      var resting = order.slice(size);

      for (var i = 0; i < size; i++) {
        var p = playing[i];
        st.slots[r][i] = p;
        st.inRound[r][p] = 1;
        bumpPlayed(st, p, 1);
        restStreak[p] = 0;
      }
      st.rest[r] = resting;
      for (var q = 0; q < resting.length; q++) restStreak[resting[q]]++;
      for (var k = 0; k < st.m; k++) touchMatch(st, r, k, 1);
    }
  }

  /* --- Доводка обменами по всему расписанию -------------------------------- */

  /**
   * Жадная сборка смотрит только назад: удачное начало может загнать последние
   * раунды в повторы. Здесь игроков уже можно переставлять между раундами —
   * принимаем обмен, если он не ухудшил стоимость (равные проходят, чтобы
   * выбираться с плато).
   */
  function refine(st, rng, iterations, deadline, escape) {
    var restCount = st.n - st.size;
    var goal = idealCoverage(st.n, st.rounds, st.m);
    var bad = [];   // позиции игроков, чьё партнёрство уже повторялось

    for (var it = 0; it < iterations; it++) {
      if ((it & 511) === 0) {
        if (isOptimal(st, goal)) break;
        if (deadline && now() > deadline) break;
        collectRepeated(st, bad);
      }

      // Изредка пропускаем откат ухудшения — иначе поиск залипает в локальном
      // минимуме, из которого одиночный обмен уже не выводит.
      var tolerate = escape && rng() < escape;
      var before = tolerate ? Infinity : st.cost;

      if (restCount > 0 && rng() < 0.3) {
        var r = (rng() * st.rounds) | 0;
        var slot = (rng() * st.size) | 0;
        var restIndex = (rng() * restCount) | 0;
        swapWithRest(st, r, slot, restIndex);
        if (st.cost > before) swapWithRest(st, r, slot, restIndex);
        continue;
      }

      // Бить по больному: один конец обмена берём из уже повторившейся пары —
      // случайные обмены на больших составах сходятся заметно медленнее.
      var pos1;
      if (bad.length && rng() < 0.75) pos1 = bad[(rng() * bad.length) | 0];
      else pos1 = (rng() * (st.rounds * st.size)) | 0;
      var pos2 = (rng() * (st.rounds * st.size)) | 0;

      var r1 = (pos1 / st.size) | 0, i1 = pos1 % st.size;
      var r2 = (pos2 / st.size) | 0, i2 = pos2 % st.size;
      if (r1 === r2 && i1 === i2) continue;
      if (r1 !== r2) {
        var a = st.slots[r1][i1], b = st.slots[r2][i2];
        if (st.inRound[r1][b] || st.inRound[r2][a]) continue; // игрок не может быть на двух кортах
      }
      swapSlots(st, r1, i1, r2, i2);
      if (st.cost > before) swapSlots(st, r1, i1, r2, i2);
    }
  }

  /** Лучшее, что вообще достижимо при данном числе раундов. */
  function idealCoverage(n, rounds, m) {
    var partnerships = 2 * rounds * m;
    var pairs = n * (n - 1) / 2;
    return {
      covered: Math.min(pairs, partnerships),
      repeats: Math.max(0, partnerships - pairs),
      spread: (rounds * 4 * m) % n === 0 ? 0 : 1
    };
  }

  function isOptimal(st, goal) {
    return st.covered >= goal.covered && st.repeats <= goal.repeats && spread(st) <= goal.spread;
  }

  /** Копия расписания без матриц — только то, из чего собирается результат. */
  function snapshot(st) {
    return {
      rounds: st.rounds,
      m: st.m,
      slots: st.slots.map(function (s) { return s.slice(); }),
      rest: st.rest.map(function (r) { return r.slice(); }),
      covered: st.covered,
      repeats: st.repeats,
      spread: spread(st),
      cost: st.cost
    };
  }

  function reachedGoal(snap, goal) {
    return !!snap && snap.covered >= goal.covered && snap.repeats <= goal.repeats && snap.spread <= goal.spread;
  }

  /** Разных пар — больше, повторов и разброса по матчам — меньше. */
  function pickBetter(a, b) {
    if (!a) return b;
    if (!b) return a;
    if (b.covered !== a.covered) return b.covered > a.covered ? b : a;
    if (b.repeats !== a.repeats) return b.repeats < a.repeats ? b : a;
    if (b.spread !== a.spread) return b.spread < a.spread ? b : a;
    return b.cost < a.cost ? b : a;
  }

  var now = (typeof performance !== 'undefined' && performance.now)
    ? function () { return performance.now(); }
    : function () { return Date.now(); };

  function collectRepeated(st, out) {
    out.length = 0;
    for (var r = 0; r < st.rounds; r++) {
      var s = st.slots[r];
      for (var k = 0; k < st.m; k++) {
        var base = 4 * k;
        if (st.partner[s[base]][s[base + 1]] > 1) {
          out.push(r * st.size + base, r * st.size + base + 1);
        }
        if (st.partner[s[base + 2]][s[base + 3]] > 1) {
          out.push(r * st.size + base + 2, r * st.size + base + 3);
        }
      }
    }
  }

  function spread(st) {
    var mx = st.played[0], mn = st.played[0];
    for (var i = 1; i < st.n; i++) {
      if (st.played[i] > mx) mx = st.played[i];
      if (st.played[i] < mn) mn = st.played[i];
    }
    return mx - mn;
  }

  /* --- Сборка результата --------------------------------------------------- */

  function toRounds(st, playerIds, courts) {
    var out = [];
    for (var r = 0; r < st.rounds; r++) {
      var matches = [];
      for (var k = 0; k < st.m; k++) {
        matches.push({
          court: ((k + r) % courts) + 1,
          a: [playerIds[st.slots[r][4 * k]], playerIds[st.slots[r][4 * k + 1]]],
          b: [playerIds[st.slots[r][4 * k + 2]], playerIds[st.slots[r][4 * k + 3]]],
          sa: null,
          sb: null
        });
      }
      out.push({
        matches: matches,
        rest: st.rest[r].map(function (i) { return playerIds[i]; })
      });
    }
    return out;
  }

  /** Полное расписание турнира: несколько попыток, берём лучшую. */
  function generate(playerIds, courts, roundsCount, seed) {
    var n = playerIds.length;
    var m = matchesPerRound(n, courts);
    if (m < 1 || roundsCount < 1) return [];

    var iterations = U.clamp(8000 + roundsCount * m * 2500, 8000, 220000);
    var goal = idealCoverage(n, roundsCount, m);
    var deadline = now() + 1200;   // потолок на генерацию: она делается один раз
    var best = null;

    /* Попытка = случайная сборка + доводка. Залипший поиск дешевле перезапустить
       с другого места, чем бесконечно трясти одно и то же состояние, поэтому
       крутим попытки, пока не выйдем на теоретический оптимум или время. */
    for (var a = 0; a < 60; a++) {
      var rng = U.mulberry32((seed + a * 104729) >>> 0);
      var state = newState(n, m, roundsCount);
      greedyFill(state, rng);
      refine(state, rng, iterations, deadline, a === 0 ? 0 : 0.02);
      best = pickBetter(best, snapshot(state));
      if (reachedGoal(best, goal) || now() > deadline) break;
    }
    return toRounds(best, playerIds, courts);
  }

  /* --- Дозапись раунда к готовому турниру ---------------------------------- */

  /** Счётчики встреч по уже составленным раундам. */
  function stateFromTournament(t, extraRounds) {
    var ids = t.players.map(function (p) { return p.id; });
    var index = {};
    ids.forEach(function (id, i) { index[id] = i; });

    var m = matchesPerRound(ids.length, t.config.courts);
    var st = newState(ids.length, m, t.rounds.length + (extraRounds || 0));

    t.rounds.forEach(function (rd, r) {
      rd.matches.forEach(function (mt, k) {
        var pos = [mt.a[0], mt.a[1], mt.b[0], mt.b[1]];
        for (var i = 0; i < 4; i++) {
          var p = index[pos[i]];
          st.slots[r][4 * k + i] = p;
          st.inRound[r][p] = 1;
          bumpPlayed(st, p, 1);
        }
        touchMatch(st, r, k, 1);
      });
      st.rest[r] = ids.map(function (id, i) { return i; }).filter(function (i) { return !st.inRound[r][i]; });
    });

    return { st: st, ids: ids };
  }

  /** Ещё один раунд в конец, с памятью обо всех прошлых встречах. */
  function appendRound(t) {
    var built = stateFromTournament(t, 1);
    var st = built.st;
    var r = t.rounds.length;
    var rng = U.mulberry32(((t.config.seed || 1) + r * 7919) >>> 0);

    var order = U.shuffle(U.range(st.n), rng).sort(function (a, b) {
      return st.played[a] - st.played[b];
    });
    var playing = arrangeRound(order.slice(0, st.size), st, st.m, rng);
    var resting = order.slice(st.size);

    for (var i = 0; i < st.size; i++) {
      st.slots[r][i] = playing[i];
      st.inRound[r][playing[i]] = 1;
      bumpPlayed(st, playing[i], 1);
    }
    st.rest[r] = resting;
    for (var k = 0; k < st.m; k++) touchMatch(st, r, k, 1);

    var rounds = toRounds(st, built.ids, t.config.courts);
    return rounds[r];
  }

  /* --- Диагностика --------------------------------------------------------- */

  /** Насколько расписание близко к идеалу «каждый с каждым ровно раз». */
  function analyze(t) {
    var ids = t.players.map(function (p) { return p.id; });
    var index = {};
    ids.forEach(function (id, i) { index[id] = i; });

    var n = ids.length;
    var P = matrix(n);
    var played = new Array(n).fill(0);

    t.rounds.forEach(function (rd) {
      rd.matches.forEach(function (mt) {
        var a1 = index[mt.a[0]], a2 = index[mt.a[1]];
        var b1 = index[mt.b[0]], b2 = index[mt.b[1]];
        P[a1][a2]++; P[a2][a1]++;
        P[b1][b2]++; P[b2][b1]++;
        [a1, a2, b1, b2].forEach(function (i) { played[i]++; });
      });
    });

    var repeats = 0, maxSame = 0, covered = 0;
    for (var i = 0; i < n; i++) {
      for (var j = i + 1; j < n; j++) {
        var c = P[i][j];
        if (c > 0) covered++;
        if (c > 1) repeats += c - 1;
        if (c > maxSame) maxSame = c;
      }
    }

    // Целостность: никто не должен оказаться дважды в одном раунде.
    var conflicts = 0;
    t.rounds.forEach(function (rd) {
      var seen = new Uint8Array(n);
      rd.matches.forEach(function (mt) {
        [mt.a[0], mt.a[1], mt.b[0], mt.b[1]].forEach(function (id) {
          var i = index[id];
          if (i === undefined || seen[i]) conflicts++;
          else seen[i] = 1;
        });
      });
    });

    return {
      totalPairs: n * (n - 1) / 2,
      coveredPairs: covered,
      repeatPartners: repeats,
      maxSamePartner: maxSame,
      conflicts: conflicts,
      played: played,
      minPlayed: Math.min.apply(null, played),
      maxPlayed: Math.max.apply(null, played)
    };
  }

  App.Schedule = {
    generate: generate,
    appendRound: appendRound,
    suggestRounds: suggestRounds,
    fullCycleRounds: fullCycleRounds,
    fullCycleMatches: fullCycleMatches,
    canFullCycle: canFullCycle,
    matchesPerRound: matchesPerRound,
    restingPerRound: restingPerRound,
    analyze: analyze
  };
})(window.App);
