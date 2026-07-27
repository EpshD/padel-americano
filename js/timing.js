/* =============================================================================
   Тайминг турнира: во сколько начинаем, сколько идёт раунд, успеваем ли.

   Модель времени взята из брони корта: турнир целиком должен уложиться в
   оплаченное окно, поэтому длительность раунда не задаётся вручную, а выводится:

       игра = бронь − разминка − (раундов − 1) × смена
       раунд = игра / раундов

   Дальше строится сетка окон: разминка, потом каждый раунд со своей паузой на
   смену кортов. По ней считаются две вещи, ради которых всё и затевалось:
   отклонение от графика (успеваем или горим) и прогноз времени финиша.

   Факт пишется сам: момент перехода к следующему раунду в приложении и есть
   момент, когда предыдущий раунд доигран — отдельной кнопки «раунд завершён»
   не нужно.
   ============================================================================= */
window.App = window.App || {};
(function (App) {
  'use strict';

  var U = App.U;

  var DEFAULTS = {
    startTime: '20:00',   // время начала (разминки), ЧЧ:ММ
    warmupMin: 5,         // разминка перед первым раундом
    changeMin: 2,         // смена кортов между раундами
    bookingMin: 120       // сколько всего забронированы корты
  };

  /** Порог, ниже которого считаем, что идём ровно по графику. */
  var ON_TIME = 20;

  function config(t) {
    var c = (t && t.timing) || {};
    return {
      start: c.start || null,                                            // epoch ms начала разминки
      warmupMin: c.warmupMin == null ? DEFAULTS.warmupMin : c.warmupMin,
      changeMin: c.changeMin == null ? DEFAULTS.changeMin : c.changeMin,
      bookingMin: c.bookingMin == null ? DEFAULTS.bookingMin : c.bookingMin,
      actual: c.actual || {}                                             // индекс раунда → epoch ms фактического конца
    };
  }

  function enabled(t) {
    return !!(t && t.timing && t.timing.start);
  }

  /** Сетка окон: [{start, end}] в секундах от начала разминки. */
  function plan(t) {
    var c = config(t);
    var rounds = t.rounds ? t.rounds.length : 0;
    var warmupSec = c.warmupMin * 60;
    var changeSec = c.changeMin * 60;
    var bookingSec = c.bookingMin * 60;
    var playSec = bookingSec - warmupSec - Math.max(0, rounds - 1) * changeSec;
    var roundSec = rounds > 0 ? playSec / rounds : 0;

    var windows = [];
    var cursor = warmupSec;
    for (var i = 0; i < rounds; i++) {
      windows.push({ start: cursor, end: cursor + roundSec });
      cursor += roundSec + changeSec;
    }

    return {
      start: c.start,
      rounds: rounds,
      warmupSec: warmupSec,
      changeSec: changeSec,
      bookingSec: bookingSec,
      roundSec: roundSec,
      windows: windows,
      endSec: windows.length ? windows[windows.length - 1].end : warmupSec,
      actual: c.actual,
      /** Влезает ли турнир в бронь: при длинных раскладах раунд может уйти в минус. */
      fits: roundSec >= 60
    };
  }

  function at(p, sec) { return new Date(p.start + sec * 1000); }
  function roundStart(p, index) { return at(p, p.windows[index].start); }
  function roundEnd(p, index) { return at(p, p.windows[index].end); }
  function finishAt(p) { return at(p, p.endSec); }

  /**
   * Что должно происходить прямо сейчас по плану.
   * before — ещё не начали, warmup — разминка, round — идёт раунд,
   * change — смена кортов перед раундом, over — бронь закончилась.
   */
  function phaseAt(t, now) {
    var p = plan(t);
    if (!p.start) return { phase: 'off' };

    var off = (now - p.start) / 1000;
    if (off < 0) return { phase: 'before', left: -off, plan: p };
    if (off < p.warmupSec) return { phase: 'warmup', left: p.warmupSec - off, plan: p };

    for (var i = 0; i < p.windows.length; i++) {
      if (off < p.windows[i].start) return { phase: 'change', round: i, left: p.windows[i].start - off, plan: p };
      if (off < p.windows[i].end) return { phase: 'round', round: i, left: p.windows[i].end - off, plan: p };
    }
    return { phase: 'over', over: off - p.endSec, plan: p };
  }

  /**
   * Положение относительно ВЫБРАННОГО раунда — единственный источник правды
   * для верхней строки.
   *
   * Считаем всегда от того раунда, который открыт на экране: он и есть тот,
   * который сейчас играется. Поэтому переключение раундов вперёд и назад сразу
   * меняет картину, а накопленная история переходов ни на что не влияет.
   *
   *   сейчас раньше окна раунда  → опережаем (раунд ещё не должен был начаться)
   *   сейчас внутри окна         → по графику, показываем остаток
   *   сейчас позже окна          → отстаём на величину просрочки
   *
   * shift — сдвиг всего расписания: плюс — отстаём, минус — опережаем.
   */
  function roundStatus(t, roundIndex, now) {
    var p = plan(t);
    if (!p.start || !p.windows[roundIndex]) return null;

    var startsAt = roundStart(p, roundIndex);
    var endsAt = roundEnd(p, roundIndex);

    if (now < startsAt) {
      var ahead = (startsAt - now) / 1000;
      return {
        state: ahead > ON_TIME ? 'ahead' : 'ontime',
        left: (endsAt - now) / 1000,
        toStart: ahead,
        shift: -ahead,
        plan: p
      };
    }
    if (now < endsAt) {
      return { state: 'ontime', left: (endsAt - now) / 1000, shift: 0, plan: p };
    }
    var over = (now - endsAt) / 1000;
    return {
      state: over > ON_TIME ? 'behind' : 'ontime',
      left: 0,
      over: over,
      shift: over,
      plan: p
    };
  }

  /** Прогноз финиша: план, сдвинутый на текущее отклонение. */
  function projectedFinish(t, roundIndex, now) {
    var p = plan(t);
    if (!p.start) return null;
    var s = roundStatus(t, roundIndex, now);
    return new Date(finishAt(p).getTime() + (s ? s.shift : 0) * 1000);
  }

  /**
   * Состояние одним словом — без величины: она уже стоит крупно слева,
   * повторять её второй раз в той же строке незачем.
   */
  function stateLabel(s) {
    if (!s) return '';
    if (s.state === 'behind') return 'отстаём';
    if (s.state === 'ahead') return 'опережаем';
    return 'по графику';
  }

  /** Отметить фактический конец раунда (идемпотентно: повторный вызов не перезаписывает). */
  function markRoundDone(t, roundIndex, when) {
    if (!enabled(t)) return false;
    t.timing.actual = t.timing.actual || {};
    if (t.timing.actual[roundIndex] != null) return false;
    t.timing.actual[roundIndex] = (when || new Date()).getTime();
    return true;
  }

  function clearRoundDone(t, roundIndex) {
    if (t && t.timing && t.timing.actual) delete t.timing.actual[roundIndex];
  }

  /** Дельта по факту: на сколько раунд закончился раньше (+) или позже (−) плана. */
  function actualDelta(t, roundIndex) {
    var p = plan(t);
    var stamp = p.actual[roundIndex];
    if (!p.start || stamp == null || !p.windows[roundIndex]) return null;
    return (roundEnd(p, roundIndex) - stamp) / 1000;
  }

  /** Итоги по времени: старт, факт финиша, отклонение. */
  function summary(t) {
    var p = plan(t);
    if (!p.start) return null;

    var lastIndex = -1;
    Object.keys(p.actual).forEach(function (k) { if (+k > lastIndex) lastIndex = +k; });

    return {
      start: new Date(p.start),
      planFinish: finishAt(p),
      finish: lastIndex >= 0 ? new Date(p.actual[lastIndex]) : null,
      delta: lastIndex >= 0 ? actualDelta(t, lastIndex) : null,
      roundSec: p.roundSec,
      fits: p.fits
    };
  }

  /* --- Формат ------------------------------------------------------------- */

  function two(n) { return String(n).padStart(2, '0'); }
  function hhmm(d) { return two(d.getHours()) + ':' + two(d.getMinutes()); }
  function hhmmss(d) { return hhmm(d) + ':' + two(d.getSeconds()); }

  /** Секунды → «12:05» (или «1:02:05», если больше часа). */
  function mmss(sec) {
    var s = Math.max(0, Math.round(Math.abs(sec)));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    return h > 0 ? h + ':' + two(m) + ':' + two(s % 60) : m + ':' + two(s % 60);
  }

  /** Дельта раунда: «раньше на 1:20» / «позже на 0:40» / «точно по плану». */
  function deltaLabel(sec) {
    if (Math.abs(sec) < ON_TIME) return 'точно по плану';
    return (sec > 0 ? 'раньше на ' : 'позже на ') + mmss(sec);
  }

  /** ЧЧ:ММ + дата привязки → epoch ms. */
  function startEpoch(timeStr, baseDate) {
    var parts = String(timeStr || DEFAULTS.startTime).split(':');
    var d = new Date(baseDate || Date.now());
    d.setHours(parseInt(parts[0], 10) || 0, parseInt(parts[1], 10) || 0, 0, 0);
    return d.getTime();
  }

  function timeString(epoch) {
    return epoch ? hhmm(new Date(epoch)) : DEFAULTS.startTime;
  }

  App.Timing = {
    DEFAULTS: DEFAULTS,
    ON_TIME: ON_TIME,
    config: config,
    enabled: enabled,
    plan: plan,
    roundStart: roundStart,
    roundEnd: roundEnd,
    finishAt: finishAt,
    phaseAt: phaseAt,
    roundStatus: roundStatus,
    stateLabel: stateLabel,
    projectedFinish: projectedFinish,
    markRoundDone: markRoundDone,
    clearRoundDone: clearRoundDone,
    actualDelta: actualDelta,
    summary: summary,
    hhmm: hhmm,
    hhmmss: hhmmss,
    mmss: mmss,
    deltaLabel: deltaLabel,
    startEpoch: startEpoch,
    timeString: timeString
  };
})(window.App);
