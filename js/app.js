/* =============================================================================
   Padel Americano — экраны и логика приложения.

   Устройство: одно состояние `state` → функция `render()` собирает HTML экрана →
   все клики ловит один делегированный обработчик по атрибуту data-act.
   Модальные окна живут отдельно в #modal-root, чтобы перерисовка экрана их
   не сбрасывала. Любое изменение турнира сразу пишется в хранилище.
   ============================================================================= */
window.App = window.App || {};
(function (App) {
  'use strict';

  var U = App.U, Store = App.Store, Schedule = App.Schedule, Stats = App.Stats,
    Share = App.Share, Timing = App.Timing, Live = App.Live;
  var esc = U.esc, clamp = U.clamp;

  var LIMITS = {
    players: [4, 32],
    courts: [1, 8],
    points: [4, 64],
    rounds: [1, 40],
    warmupMin: [0, 30],
    changeMin: [0, 15],
    bookingMin: [60, 300]
  };
  var STEPS = { bookingMin: 15 };
  var POINT_PRESETS = [16, 21, 24, 32];

  var state = {
    screen: 'home',     // home | setup | players | tournament
    tab: 'rounds',      // rounds | table | results
    t: null,            // текущий турнир
    roundIndex: 0,
    focus: null,        // подсвеченный игрок
    draft: null,        // черновик настроек нового турнира
    readonly: false,    // турнир открыт по ссылке
    live: null,         // зритель: { id, mode, updatedAt, error }
    liveUnsub: null,    // отписка от потока обновлений
    club: null          // список турниров клуба: { loading, items, error }
  };

  var root, modalRoot, lastScreenKey = '';

  /* --- Помощники модели ---------------------------------------------------- */

  function playerName(t, id) {
    for (var i = 0; i < t.players.length; i++) if (t.players[i].id === id) return t.players[i].name;
    return '—';
  }

  function currentRound() { return state.t.rounds[state.roundIndex]; }

  function persist() {
    if (state.readonly || !state.t) return;
    state.t.currentRound = state.roundIndex;
    Store.save(state.t);
    // Турнир живёт и в облаке: досылаем изменения зрителям и в список клуба.
    if (Live.configured() && !state.t.private) {
      Live.ensureId(state.t);
      Live.pushSoon(state.t, onLivePushed);
    }
  }

  function onLivePushed(err, res) {
    if (err) { U.toast('Не удалось обновить трансляцию', 'err'); return; }
    Store.save(state.t);   // сохраняем отметку времени последней отправки
    if (res && res.renewed) {
      U.toast('Трансляция перезапущена — перешлите новую ссылку', 'err');
      render();
    }
  }

  function tournamentSub(t) {
    return t.players.length + ' ' + U.plural(t.players.length, 'игрок', 'игрока', 'игроков') +
      ' · ' + t.rounds.length + ' ' + U.plural(t.rounds.length, 'раунд', 'раунда', 'раундов') +
      ' · до ' + t.config.points;
  }

  /* --- Общие куски разметки ------------------------------------------------ */

  function appbar(opts) {
    var left = opts.back
      ? '<button class="icon-btn" data-act="' + opts.back + '" aria-label="Назад">‹</button>'
      : '';
    var title = opts.brand
      ? '<div class="appbar__title"><div class="brand"><span class="brand__mark">🎾</span>Padel Americano</div></div>'
      : '<div class="appbar__title"><b>' + esc(opts.title) + '</b>' +
        (opts.sub ? '<span>' + esc(opts.sub) + '</span>' : '') + '</div>';
    return '<header class="appbar">' + left + title + (opts.right || '') + '</header>';
  }

  function themeButton() {
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    return '<button class="icon-btn icon-btn--ghost" data-act="theme" aria-label="Сменить тему">' +
      (light ? '☾' : '☀') + '</button>';
  }

  function stepper(field, label, hint, value, display) {
    var lim = LIMITS[field];
    return '<div class="stepper">' +
      '<div class="stepper__info"><div class="stepper__label">' + esc(label) + '</div>' +
      (hint ? '<div class="stepper__hint">' + esc(hint) + '</div>' : '') + '</div>' +
      '<button class="stepper__btn" data-act="dec" data-arg="' + field + '" ' +
        (value <= lim[0] ? 'disabled' : '') + ' aria-label="Меньше">−</button>' +
      '<div class="stepper__value num">' + esc(display == null ? value : display) + '</div>' +
      '<button class="stepper__btn" data-act="inc" data-arg="' + field + '" ' +
        (value >= lim[1] ? 'disabled' : '') + ' aria-label="Больше">+</button>' +
      '</div>';
  }

  function tabbar() {
    var items = [
      ['rounds', '🎾', 'Раунды'],
      ['table', '📊', 'Таблица'],
      ['results', '🏆', 'Итоги']
    ];
    return '<nav class="tabbar">' + items.map(function (it) {
      return '<button class="tab' + (state.tab === it[0] ? ' is-on' : '') + '" data-act="tab" data-arg="' + it[0] + '">' +
        '<span class="tab__icon">' + it[1] + '</span>' + it[2] + '</button>';
    }).join('') + '</nav>';
  }

  /* --- Экран: главная ------------------------------------------------------ */

  function viewHome() {
    var saved = Store.list();
    var html = appbar({ brand: true, right: themeButton() });
    html += '<main class="content">';

    html += '<section class="hero">' +
      '<h1>Турнир Американо</h1>' +
      '<p>Расписание пар по кортам, счёт матчей и живая турнирная таблица — прямо на телефоне.</p>' +
      '<button class="btn btn--primary btn--lg btn--block" data-act="new">Новый турнир</button>' +
      '</section>';

    html += '<section class="stack">' +
      '<h2 class="section-title"><span>Мои турниры</span>' +
      (saved.length ? '<span>' + saved.length + '</span>' : '') + '</h2>';

    if (!saved.length) {
      html += '<div class="empty"><span class="empty__icon">📋</span>' +
        'Сохранённых турниров пока нет.<br>Создайте первый — он останется на этом устройстве.</div>';
    } else {
      html += '<div class="list">' + saved.map(homeRow).join('') + '</div>';
    }

    html += '<label class="btn btn--ghost btn--block btn--sm">📂 Загрузить из файла' +
      '<input type="file" accept="application/json,.json" data-file="import" hidden></label>';
    html += '</section>';

    html += viewClubSection();

    if (!Store.isPersistent()) {
      html += '<div class="summary"><span class="summary__icon">⚠️</span>' +
        '<span>Браузер запретил сохранение (приватный режим). Данные будут потеряны при перезагрузке — сохраните итоги ссылкой или файлом.</span></div>';
    }

    html += '<p class="muted" style="font-size:12px;text-align:center">' +
      (Live.configured()
        ? (Live.clubCode()
          ? 'Турниры хранятся на устройстве и в облаке клуба. Отключить выгрузку конкретного турнира можно в его меню.'
          : 'Турниры хранятся на устройстве и в облаке — чтобы делиться ссылкой. Отключить выгрузку можно в меню турнира.')
        : 'Данные хранятся только на этом устройстве.') +
      '</p>';
    html += '</main>';
    return html;
  }

  /**
   * Турниры клуба — то, что сыграли на других устройствах.
   * Открываются только на просмотр: редактировать чужое нельзя.
   */
  function viewClubSection() {
    if (!Live.configured()) return '';

    var code = Live.clubCode();
    var html = '<section class="stack">' +
      '<h2 class="section-title"><span>Турниры других</span>' +
      (code ? '<button class="chip chip--player chip--code" data-act="club">клуб: ' + esc(code) + '</button>' : '') +
      '</h2>';

    if (!code) {
      html += '<div class="empty"><span class="empty__icon">👥</span>' +
        'Введите код клуба — и увидите турниры, которые ваши друзья играют на своих устройствах.<br>' +
        'Ваши турниры тоже станут видны им.</div>' +
        '<button class="btn btn--ghost btn--block btn--sm" data-act="club">Ввести код клуба</button>';
      return html + '</section>';
    }

    var club = state.club || {};
    if (club.loading) {
      html += '<div class="empty">Загружаем турниры клуба…</div>';
    } else if (club.error) {
      html += '<div class="empty"><span class="empty__icon">⚠️</span>' + esc(club.error) + '</div>' +
        '<button class="btn btn--ghost btn--block btn--sm" data-act="club-reload">Обновить</button>';
    } else if (!club.items || !club.items.length) {
      html += '<div class="empty">В клубе пока нет чужих турниров.<br>Как только кто-то сыграет — появятся здесь.</div>' +
        '<button class="btn btn--ghost btn--block btn--sm" data-act="club-reload">Обновить</button>';
    } else {
      html += '<div class="list">' + club.items.map(clubRow).join('') + '</div>' +
        '<button class="btn btn--ghost btn--block btn--sm" data-act="club-reload">Обновить</button>';
    }
    return html + '</section>';
  }

  function clubRow(item) {
    var badge = item.status === 'finished'
      ? '<span class="badge badge--done">Итог</span>'
      : '<span class="badge badge--live">Идёт</span>';
    return '<div class="list-row" data-act="club-open" data-arg="' + esc(item.id) + '">' +
      '<div class="list-row__main">' +
      '<div class="list-row__title">' + esc(item.name) + '</div>' +
      '<div class="list-row__sub">' + U.fmtDate(item.createdAt || item.updatedAt) + ' · ' +
      (item.players || '?') + ' ' + U.plural(item.players || 0, 'игрок', 'игрока', 'игроков') + ' · ' +
      (item.rounds || '?') + ' ' + U.plural(item.rounds || 0, 'раунд', 'раунда', 'раундов') +
      '</div></div>' + badge +
      '<span class="list-row__chevron">›</span>' +
      '</div>';
  }

  /** Подтянуть список клуба; свои турниры отсеиваем — они уже выше. */
  function loadClubList() {
    if (!Live.configured() || !Live.clubCode()) { state.club = null; return; }
    state.club = { loading: true };
    render();

    Live.clubList(30).then(function (items) {
      var mine = Live.myUid();
      state.club = {
        loading: false,
        items: items.filter(function (e) { return !mine || e.uid !== mine; })
      };
      render();
    }).catch(function () {
      state.club = { loading: false, error: 'Не удалось загрузить список клуба — проверьте связь.' };
      render();
    });
  }

  function homeRow(t) {
    var st = Stats.compute(t);
    var badge = t.status === 'finished'
      ? '<span class="badge badge--done">Итог</span>'
      : '<span class="badge badge--live">Идёт</span>';
    return '<div class="list-row" data-act="open" data-arg="' + t.id + '">' +
      '<div class="list-row__main">' +
      '<div class="list-row__title">' + esc(t.name) + '</div>' +
      '<div class="list-row__sub">' + U.fmtDate(t.createdAt) + ' · ' + esc(tournamentSub(t)) +
      ' · матчей ' + st.done + '/' + st.total + '</div>' +
      '</div>' + badge +
      '<button class="icon-btn icon-btn--ghost" data-act="row-menu" data-arg="' + t.id + '" aria-label="Действия">⋯</button>' +
      '</div>';
  }

  /* --- Экран: настройки нового турнира ------------------------------------- */

  function newDraft() {
    return {
      name: 'Американо ' + U.fmtDate(Date.now()),
      players: 8,
      courts: 2,
      points: 24,
      rounds: Schedule.suggestRounds(8, 2),
      roundsTouched: false,
      ranking: 'delta',
      names: [],
      // тайминг: по умолчанию ближайший круглый час и стандартная двухчасовая бронь
      timingOn: true,
      startTime: nextRoundHour(),
      warmupMin: Timing.DEFAULTS.warmupMin,
      changeMin: Timing.DEFAULTS.changeMin,
      bookingMin: Timing.DEFAULTS.bookingMin
    };
  }

  /**
   * Поле времени в виде карточки: нативный input оставляем ради системного
   * пикера, но прячем его оформление — иначе он выбивается из остальных строк.
   */
  function timeField(label, hint, value, bind) {
    return '<label class="time-field">' +
      '<span class="time-field__info"><span class="time-field__label">' + esc(label) + '</span>' +
      (hint ? '<span class="time-field__hint">' + esc(hint) + '</span>' : '') + '</span>' +
      '<input class="time-field__input num" type="time" value="' + esc(value) + '" ' +
      'data-bind="' + bind + '" aria-label="' + esc(label) + '">' +
      '</label>';
  }

  /** 120 → «2 ч», 150 → «2:30». */
  function hoursLabel(min) {
    var h = Math.floor(min / 60), m = min % 60;
    if (!h) return min + ' м';
    return m ? h + ':' + String(m).padStart(2, '0') : h + ' ч';
  }

  /** Ближайший будущий круглый час — разумная заготовка для времени старта. */
  function nextRoundHour() {
    var d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return Timing.hhmm(d);
  }

  function roundsHint(d, fullRounds) {
    if (!d.roundsTouched) return 'полный круг: каждый с каждым в паре';
    if (d.rounds === fullRounds) return 'полный круг';
    return d.rounds < fullRounds
      ? 'меньше полного круга (' + fullRounds + ')'
      : 'больше полного круга (' + fullRounds + ') — пойдут повторы';
  }

  /**
   * Про полный круг «каждый играет в паре с каждым»: он складывается только при
   * чётном числе пар, то есть когда игроков 4k или 4k+1.
   */
  function cycleNote(d, fullRounds) {
    var pairs = d.players - 1;
    if (!Schedule.canFullCycle(d.players)) {
      return 'При ' + d.players + ' игроках полный круг не складывается: число пар нечётное, ' +
        'одна пара останется несыгранной. Ближе всего — <b>' + fullRounds + '</b> ' +
        U.plural(fullRounds, 'раунд', 'раунда', 'раундов') + '.';
    }
    if (d.rounds >= fullRounds) {
      return 'За <b>' + fullRounds + '</b> ' + U.plural(fullRounds, 'раунд', 'раунда', 'раундов') +
        ' каждый сыграет в паре с каждым из остальных <b>' + pairs + '</b>' +
        (d.rounds > fullRounds ? '; лишние раунды пойдут на повторы' : '') + '.';
    }
    return 'Для полного круга (каждый с каждым в паре) нужно <b>' + fullRounds + '</b> ' +
      U.plural(fullRounds, 'раунд', 'раунда', 'раундов') + '.';
  }

  /**
   * Тайминг на экране настроек. Длительность раунда не вводится руками: она
   * выводится из брони, разминки и числа раундов — так турнир гарантированно
   * укладывается в оплаченное время.
   */
  function timingSetup(d) {
    var preview = {
      rounds: new Array(d.rounds),
      timing: {
        start: Timing.startEpoch(d.startTime),
        warmupMin: d.warmupMin, changeMin: d.changeMin, bookingMin: d.bookingMin
      }
    };
    var p = Timing.plan(preview);

    var html = '<div class="field">' +
      '<div class="field__label">Тайминг</div>' +
      '<div class="segmented">' +
      '<button class="seg' + (d.timingOn ? ' is-on' : '') + '" data-act="timing-on" data-arg="1">Вести время</button>' +
      '<button class="seg' + (d.timingOn ? '' : ' is-on') + '" data-act="timing-on" data-arg="0">Без тайминга</button>' +
      '</div>';

    if (!d.timingOn) {
      html += '<div class="field__hint">Раунды без расписания по часам — просто счёт и таблица.</div></div>';
      return html;
    }

    html += '</div>';
    html += timeField('Начало турнира', 'со старта идёт разминка', d.startTime, 'startTime');

    html += '<div class="stack stack--tight">' +
      stepper('warmupMin', 'Разминка', 'перед первым раундом', d.warmupMin, d.warmupMin + ' мин') +
      stepper('changeMin', 'Смена кортов', 'пауза между раундами', d.changeMin, d.changeMin + ' мин') +
      stepper('bookingMin', 'Корты забронированы', 'всё окно турнира, шаг 15 мин', d.bookingMin, hoursLabel(d.bookingMin)) +
      '</div>';

    html += '<div class="summary summary--timing' + (p.fits ? '' : ' summary--warn') + '"><span class="summary__icon">' +
      (p.fits ? '⏱' : '⚠️') + '</span><span>' +
      (p.fits
        ? 'Раунд — <b>' + Timing.mmss(p.roundSec) + '</b> (' + d.rounds + ' × ' + Timing.mmss(p.roundSec) +
          ' + разминка ' + d.warmupMin + ' мин + ' + Math.max(0, d.rounds - 1) + ' × ' + d.changeMin +
          ' мин смены). Финиш в <b>' + Timing.hhmm(Timing.finishAt(p)) + '</b>.'
        : 'В бронь не помещается: на раунд остаётся меньше минуты. Добавьте времени, уменьшите разминку, смену или число раундов.') +
      '</span></div>';

    return html;
  }

  /** Переключатель системы определения победителя. */
  function rankingPicker(current, action) {
    var keys = ['delta', 'wins'];
    return '<div class="segmented">' + keys.map(function (k) {
      return '<button class="seg' + (current === k ? ' is-on' : '') + '" data-act="' + action + '" data-arg="' + k + '">' +
        esc(Stats.RANKING[k].title) + '</button>';
    }).join('') + '</div>';
  }

  function viewSetup() {
    var d = state.draft;
    var per = Schedule.matchesPerRound(d.players, d.courts);
    var playing = per * 4;
    var resting = d.players - playing;
    var fullRounds = Schedule.fullCycleRounds(d.players, d.courts);
    var perPlayer = Math.round(d.rounds * playing / d.players * 10) / 10;

    var html = appbar({ back: 'home', title: 'Новый турнир', sub: 'Шаг 1 из 2 — параметры' });
    html += '<main class="content content--cta">';

    html += '<div class="field">' +
      '<label class="field__label" for="tname">Название</label>' +
      '<input id="tname" class="input" type="text" maxlength="40" value="' + esc(d.name) + '" data-bind="name" placeholder="Например: Пятничный падел">' +
      '</div>';

    html += '<div class="stack stack--tight">' +
      stepper('players', 'Участников', 'от 4 до 32 игроков', d.players) +
      stepper('courts', 'Кортов', per < d.courts ? 'больше, чем нужно для ' + d.players + ' игроков' : 'матчей одновременно: ' + per, d.courts) +
      stepper('points', 'Очков в раунде', 'счёт матча всегда в сумме даёт ' + d.points, d.points) +
      stepper('rounds', 'Раундов', roundsHint(d, fullRounds), d.rounds) +
      '</div>';

    html += '<div class="chips">' + POINT_PRESETS.map(function (p) {
      return '<button class="chip' + (d.points === p ? ' chip--on' : '') + '" data-act="preset-points" data-arg="' + p + '">до ' + p + '</button>';
    }).join('') +
      (d.rounds === fullRounds || fullRounds < 1 ? '' :
        '<button class="chip" data-act="preset-rounds" data-arg="' + fullRounds + '">↺ полный круг: ' + fullRounds + '</button>') +
      '</div>';

    html += '<div class="field">' +
      '<div class="field__label">Кто побеждает</div>' +
      rankingPicker(d.ranking, 'draft-ranking') +
      '<div class="field__hint">Место — ' + esc(Stats.RANKING[d.ranking].hint) + '.</div>' +
      '</div>';

    html += timingSetup(d);

    html += '<div class="summary"><span class="summary__icon">ℹ️</span><span>' +
      'В каждом раунде играют <b>' + playing + '</b> ' + U.plural(playing, 'игрок', 'игрока', 'игроков') +
      ' на <b>' + per + '</b> ' + U.plural(per, 'корте', 'кортах', 'кортах') +
      (resting > 0
        ? ', ' + U.plural(resting, 'отдыхает', 'отдыхают', 'отдыхают') +
          ' <b>' + resting + '</b> (' + d.players + ' − ' + per + '×4)'
        : '') + '. ' +
      'Каждый сыграет <b>' + perPlayer + '</b> ' + U.plural(Math.round(perPlayer), 'матч', 'матча', 'матчей') + '. ' +
      cycleNote(d, fullRounds) +
      '</span></div>';

    html += '</main>';
    html += '<div class="cta"><button class="btn btn--primary btn--lg btn--block" data-act="to-players">Дальше: имена игроков</button></div>';
    return html;
  }

  /* --- Экран: имена игроков ------------------------------------------------ */

  function viewPlayers() {
    var d = state.draft;
    var html = appbar({ back: 'setup', title: 'Участники', sub: 'Шаг 2 из 2 — ' + d.players + ' ' + U.plural(d.players, 'игрок', 'игрока', 'игроков') });
    html += '<main class="content content--cta">';

    html += '<div class="btn-row">' +
      '<button class="btn btn--ghost btn--sm" data-act="paste">📋 Вставить списком</button>' +
      '<button class="btn btn--ghost btn--sm" data-act="clear-names">Очистить</button>' +
      '</div>';

    html += '<div class="stack stack--tight">';
    for (var i = 0; i < d.players; i++) {
      html += '<div class="name-row">' +
        '<span class="name-row__num num">' + (i + 1) + '</span>' +
        '<input class="input" type="text" maxlength="24" data-bind="player" data-arg="' + i + '" ' +
        'value="' + esc(d.names[i] || '') + '" placeholder="Игрок ' + (i + 1) + '" ' +
        'autocomplete="off" autocapitalize="words" enterkeyhint="next">' +
        '</div>';
    }
    html += '</div>';

    html += '<p class="field__hint">Пустые поля заполнятся автоматически: «Игрок 1», «Игрок 2»…</p>';
    html += '</main>';
    html += '<div class="cta"><button class="btn btn--primary btn--lg btn--block" data-act="start">Составить расписание</button></div>';
    return html;
  }

  /* --- Экран: турнир ------------------------------------------------------- */

  function viewTournament() {
    var t = state.t;
    var right = state.readonly
      ? themeButton()
      : '<button class="icon-btn" data-act="menu" aria-label="Меню турнира">⋯</button>';
    var sub = tournamentSub(t);
    if (state.live) sub = 'трансляция · ' + t.players.length + ' ' + U.plural(t.players.length, 'игрок', 'игрока', 'игроков');
    else if (state.readonly) sub = 'Просмотр результатов';
    else if (t.live) sub += ' · в эфире';

    var html = appbar({ back: 'home', title: t.name, sub: sub, right: right });
    if (state.live) html += liveBanner();

    if (state.tab === 'rounds') html += viewRounds();
    else if (state.tab === 'table') html += viewTable();
    else html += viewResults();

    html += tabbar();
    return html;
  }

  function viewRounds() {
    var t = state.t;
    var rd = currentRound();
    var rs = Stats.roundState(rd);
    var isLast = state.roundIndex === t.rounds.length - 1;

    var html = '<main class="content content--cta">';

    html += timingStrip(t);

    // Навигация по раундам
    html += '<div class="round-nav">' +
      '<button class="icon-btn" data-act="round-prev" ' + (state.roundIndex === 0 ? 'disabled' : '') + ' aria-label="Предыдущий раунд">‹</button>' +
      '<div class="round-nav__mid">' +
      '<div class="round-nav__title">Раунд ' + (state.roundIndex + 1) + ' из ' + t.rounds.length + '</div>' +
      '<div class="round-nav__sub">' + roundNavSub(t, rs) + '</div>' +
      '</div>' +
      '<button class="icon-btn" data-act="round-next" ' + (isLast ? 'disabled' : '') + ' aria-label="Следующий раунд">›</button>' +
      '</div>';

    // Точки-прогресс по всем раундам
    html += '<div class="dots">' + t.rounds.map(function (r, i) {
      var cls = i === state.roundIndex ? 'dot dot--now' : (Stats.roundState(r).complete ? 'dot dot--done' : 'dot');
      return '<button class="' + cls + '" data-act="goto-round" data-arg="' + i + '" aria-label="Раунд ' + (i + 1) + '"></button>';
    }).join('') + '</div>';

    // Матчи
    html += '<div class="stack">' + rd.matches.map(function (m, i) { return matchCard(m, i); }).join('') + '</div>';

    // Отдыхают
    if (rd.rest && rd.rest.length) {
      html += '<div class="rest-block"><span class="rest-block__label">' +
        U.plural(rd.rest.length, 'Отдыхает', 'Отдыхают', 'Отдыхают') + '</span>' +
        rd.rest.map(function (id) { return playerChip(id); }).join('') + '</div>';
    }

    html += '</main>';

    if (!state.readonly) {
      html += '<div class="cta">';
      if (rs.complete && !isLast) {
        html += '<button class="btn btn--primary btn--lg btn--block" data-act="round-next">Раунд ' + (state.roundIndex + 2) + ' →</button>';
      } else if (rs.complete && isLast) {
        html += '<button class="btn btn--primary btn--lg btn--block" data-act="finish">🏆 Подвести итоги</button>';
      } else {
        html += '<button class="btn btn--ghost btn--lg btn--block" data-act="' + (isLast ? 'finish' : 'round-next') + '">' +
          (isLast ? 'Подвести итоги' : 'Дальше без счёта') + '</button>';
      }
      html += '</div>';
    }
    return html;
  }

  /** Под номером раунда — его плановое окно, если тайминг включён. */
  function roundNavSub(t, rs) {
    var base = rs.complete ? 'сыгран' : 'счёт: ' + rs.done + ' из ' + rs.total;
    if (!Timing.enabled(t)) return base;

    var p = Timing.plan(t);
    if (!p.windows[state.roundIndex]) return base;

    var window = Timing.hhmm(Timing.roundStart(p, state.roundIndex)) + '–' +
      Timing.hhmm(Timing.roundEnd(p, state.roundIndex));
    var delta = Timing.actualDelta(t, state.roundIndex);
    var fact = delta == null ? '' : ' · ' + Timing.deltaLabel(delta);
    return base + ' · ' + window + fact;
  }

  /**
   * Живая полоса тайминга: часы, текущая фаза по плану и отклонение.
   * Обновляется отдельным тиком раз в секунду, без перерисовки всего экрана.
   */
  function timingStrip(t) {
    if (!Timing.enabled(t)) return '';
    var now = new Date();
    return '<button class="' + timingStripClass(t, now) + '" id="timing-strip" data-act="timing" aria-label="Тайминг турнира">' +
      timingStripInner(t, now) + '</button>';
  }

  /**
   * Верхняя строка: слева — сколько осталось на текущий раунд (или насколько
   * он просрочен), справа — во сколько турнир закончится по этому темпу.
   * Часы намеренно не показываем: они есть в статус-баре телефона, а место
   * нужнее под то, что решает — успеваем или нет.
   */
  function timingStripInner(t, now) {
    var p = Timing.plan(t);
    var s = Timing.roundStatus(t, state.roundIndex, now);
    var finished = t.status === 'finished';

    if (finished) {
      var sum = Timing.summary(t);
      return '<div class="timing__main"><div class="timing__value num">' +
        (sum && sum.finish ? Timing.hhmm(sum.finish) : '—') + '</div>' +
        '<div class="timing__label">финиш по факту</div></div>' +
        '<div class="timing__side"><div class="timing__finish num">' +
        Timing.hhmm(Timing.finishAt(p)) + '</div>' +
        '<div class="timing__state">по плану</div></div>';
    }
    if (!s) return '<div class="timing__main"><div class="timing__label">тайминг не рассчитан</div></div>';

    var big, label;
    if (s.state === 'behind') {
      big = '+' + Timing.mmss(s.over);
      label = 'раунд ' + (state.roundIndex + 1) + ' идёт дольше плана';
    } else if (s.state === 'ahead') {
      big = Timing.mmss(s.toStart);
      label = 'раунд ' + (state.roundIndex + 1) + ' начат раньше плана';
    } else {
      big = Timing.mmss(s.left);
      label = 'осталось на раунд ' + (state.roundIndex + 1);
    }

    return '<div class="timing__main">' +
      '<div class="timing__value num">' + big + '</div>' +
      '<div class="timing__label">' + esc(label) + '</div>' +
      '</div>' +
      '<div class="timing__side">' +
      '<div class="timing__finish num">~' + Timing.hhmm(Timing.projectedFinish(t, state.roundIndex, now)) + '</div>' +
      '<div class="timing__state">' + esc(Timing.stateLabel(s)) + '</div>' +
      '</div>';
  }

  /** Состояние тайминга влияет на цвет всей полосы, а не только текста. */
  function timingStripClass(t, now) {
    if (t.status === 'finished') return 'timing is-done';
    var s = Timing.roundStatus(t, state.roundIndex, now);
    return 'timing is-' + (s ? s.state : 'ontime');
  }

  /** Тик: обновляем только полосу, чтобы не трогать остальной экран. */
  function tickClock() {
    var el = document.getElementById('timing-strip');
    if (!el || !state.t || !Timing.enabled(state.t)) return;
    var now = new Date();
    el.className = timingStripClass(state.t, now);
    el.innerHTML = timingStripInner(state.t, now);
  }

  function matchCard(m, index) {
    var t = state.t;
    var scored = Stats.isScored(m);
    var aWin = scored && m.sa > m.sb;
    var bWin = scored && m.sb > m.sa;
    var focused = state.focus && [m.a[0], m.a[1], m.b[0], m.b[1]].indexOf(state.focus) >= 0;

    function teamRow(ids, side, score, win) {
      return '<div class="team-row team-row--' + side + (win ? ' is-winner' : '') + '">' +
        '<div class="team-row__names">' +
        nameButton(ids[0]) + '<span class="team-row__amp">&</span>' + nameButton(ids[1]) +
        '</div>' +
        '<div class="team-row__score num">' + (scored ? score : '–') + '</div>' +
        '</div>';
    }

    return '<div class="match' + (focused ? ' is-focus' : '') + '"' +
      (state.readonly ? '' : ' data-act="score" data-arg="' + index + '"') + '>' +
      '<div class="match__head">' +
      '<span class="match__court">Корт ' + m.court + '</span>' +
      '<span class="match__state' + (scored ? ' match__state--done' : '') + '">' +
      (scored ? '✓ сыгран' : 'до ' + t.config.points) + '</span>' +
      '</div>' +
      teamRow(m.a, 'a', m.sa, aWin) +
      teamRow(m.b, 'b', m.sb, bWin) +
      (state.readonly ? '' : '<div class="match__foot"><button class="btn btn--sm ' +
        (scored ? 'btn--ghost' : 'btn--primary') + ' btn--block" data-act="score" data-arg="' + index + '">' +
        (scored ? 'Изменить счёт' : 'Ввести счёт') + '</button></div>') +
      '</div>';
  }

  function nameButton(id) {
    var on = state.focus === id;
    return '<button class="team-row__player' + (on ? ' is-focus' : '') + '" data-act="focus" data-arg="' + id + '">' +
      esc(playerName(state.t, id)) + '</button>';
  }

  function playerChip(id) {
    var on = state.focus === id;
    return '<button class="chip chip--player' + (on ? ' is-focus' : '') + '" data-act="focus" data-arg="' + id + '">' +
      esc(playerName(state.t, id)) + '</button>';
  }

  /* --- Вкладка: таблица ---------------------------------------------------- */

  function viewTable() {
    var st = Stats.compute(state.t);
    var mode = Stats.RANKING[st.ranking];
    var html = '<main class="content content--tabbed">';

    html += '<h2 class="section-title"><span>Турнирная таблица</span><span>матчей ' + st.done + '/' + st.total + '</span></h2>';
    html += standingsTable(st);
    html += '<div class="summary"><span class="summary__icon">ℹ️</span><span>' +
      '<b>В</b> — победы, <b>Н</b> — ничьи, <b>П</b> — поражения, ' +
      'под именем — забитые и пропущенные очки, <b>Δ</b> — их разница.<br>' +
      'Система турнира: <b>' + esc(mode.short) + '</b> — место ' + esc(mode.hint) + '.' +
      '</span></div>';
    html += '<p class="field__hint">Нажмите на игрока, чтобы подсветить его матчи на вкладке «Раунды».</p>';
    html += '</main>';
    return html;
  }

  /** Ключевой показатель системы выделяется, чтобы было видно, по чему считают места. */
  function standingsTable(st) {
    var winsKey = st.ranking === 'wins' ? ' is-key' : '';
    var deltaKey = st.ranking === 'delta' ? ' is-key' : '';

    var head = '<div class="trow trow--head">' +
      '<div class="tcell">#</div><div class="tcell">Игрок</div>' +
      '<div class="tcell' + winsKey + '">В</div>' +
      '<div class="tcell">Н</div>' +
      '<div class="tcell">П</div>' +
      '<div class="tcell' + deltaKey + '">Δ</div></div>';

    var rows = st.list.map(function (r) {
      var deltaCls = r.delta > 0 ? ' pos' : (r.delta < 0 ? ' neg' : '');
      return '<button class="trow' + (state.focus === r.id ? ' is-focus' : '') + '" data-act="focus" data-arg="' + r.id + '">' +
        '<div class="tcell tcell--rank rank-' + r.rank + '">' + r.rank + '</div>' +
        '<div class="tcell tcell--name">' + esc(r.name) +
        '<span class="tcell__sub num">' + r.pf + ' : ' + r.pa + '</span></div>' +
        '<div class="tcell num' + (winsKey ? ' is-key' : ' muted') + '">' + r.won + '</div>' +
        '<div class="tcell num muted">' + r.drawn + '</div>' +
        '<div class="tcell num muted">' + r.lost + '</div>' +
        '<div class="tcell num tcell--delta' + deltaCls + deltaKey + '">' + U.signed(r.delta) + '</div>' +
        '</button>';
    }).join('');

    return '<div class="table">' + head + rows + '</div>';
  }

  /* --- Вкладка: итоги ------------------------------------------------------ */

  function viewResults() {
    var t = state.t;
    var st = Stats.compute(t);
    var finished = t.status === 'finished';
    var top = st.list.slice(0, 3);
    var html = '<main class="content content--tabbed">';

    if (state.readonly) {
      html += '<div class="summary"><span class="summary__icon">' + (state.live ? '📡' : '🔗') + '</span><span>' +
        (state.live
          ? 'Это трансляция организатора. Можно сохранить копию себе — она перестанет обновляться.'
          : 'Турнир открыт по ссылке. Сохраните его на устройство, чтобы редактировать.') +
        '</span></div>' +
        '<button class="btn btn--ghost btn--block" data-act="import-save">Сохранить копию себе</button>';
    }

    if (!st.done) {
      html += '<div class="empty"><span class="empty__icon">🏆</span>Итоги появятся, когда будет введён счёт хотя бы одного матча.</div>';
      html += '</main>';
      return html;
    }

    // Победитель
    var champ = st.list[0];
    html += '<div class="winner-card">' +
      '<div class="winner-card__cup">🏆</div>' +
      '<div style="min-width:0">' +
      '<div class="winner-card__label">' + (finished ? 'Победитель' : 'Лидирует') + '</div>' +
      '<div class="winner-card__name">' + esc(champ.name) + '</div>' +
      '<div class="winner-card__sub num">' + playerLine(champ) + '</div>' +
      '</div></div>';

    // Пьедестал: 2 – 1 – 3
    if (top.length >= 3) {
      var order = [top[1], top[0], top[2]];
      var medals = { 0: '🥈', 1: '🥇', 2: '🥉' };
      html += '<div class="podium">' + order.map(function (r, i) {
        return '<div class="pod pod--' + (i === 1 ? '1' : (i === 0 ? '2' : '3')) + '">' +
          '<div class="pod__medal">' + medals[i] + '</div>' +
          '<div class="pod__name">' + esc(r.name) + '</div>' +
          '<div class="pod__pts num">' + r.won + 'В · ' + U.signed(r.delta) + '</div>' +
          '</div>';
      }).join('') + '</div>';
    }

    // Сводка
    html += '<div class="stat-grid">' +
      stat(st.done + '/' + st.total, 'матчей сыграно') +
      stat(String(t.players.length), 'участников') +
      stat(String(t.rounds.length), U.plural(t.rounds.length, 'раунд', 'раунда', 'раундов')) +
      '</div>';

    html += timingResults(t);

    html += '<h2 class="section-title"><span>Итоговая таблица</span>' +
      '<span>' + esc(Stats.RANKING[st.ranking].short) + '</span></h2>';
    html += standingsTable(st);

    html += '<div class="stack stack--tight">' +
      '<button class="btn btn--primary btn--lg btn--block" data-act="share">📤 Поделиться результатами</button>' +
      '<div class="btn-row">' +
      '<button class="btn btn--ghost" data-act="copy-link">🔗 Ссылка</button>' +
      '<button class="btn btn--ghost" data-act="copy-text">📋 Текст</button>' +
      '</div>';

    if (!state.readonly) {
      html += finished
        ? '<button class="btn btn--ghost btn--block" data-act="new">Новый турнир</button>'
        : '<button class="btn btn--ghost btn--block" data-act="finish">Завершить турнир</button>';
    }
    html += '</div>';

    html += '</main>';
    return html;
  }

  /** Как турнир прошёл по времени: план против факта. */
  function timingResults(t) {
    var s = Timing.summary(t);
    if (!s) return '';

    var rows = [
      ['Старт', Timing.hhmm(s.start)],
      ['Финиш по плану', Timing.hhmm(s.planFinish)]
    ];
    if (s.finish) {
      rows.push(['Финиш по факту', Timing.hhmm(s.finish)]);
      rows.push(['Отклонение', Timing.deltaLabel(s.delta)]);
    }
    rows.push(['Длительность раунда', Timing.mmss(s.roundSec)]);

    return '<div class="card card--flat"><div class="timing-facts">' +
      rows.map(function (r) {
        return '<div class="timing-facts__row"><span>' + esc(r[0]) + '</span>' +
          '<b class="num">' + esc(r[1]) + '</b></div>';
      }).join('') +
      '</div></div>';
  }

  /** Строка показателей игрока: победы-ничьи-поражения, очки и дельта. */
  function playerLine(r) {
    return r.won + 'В-' + r.drawn + 'Н-' + r.lost + 'П · ' + r.pf + ':' + r.pa + ' · ' + U.signed(r.delta);
  }

  function stat(value, label) {
    return '<div class="stat"><div class="stat__value num">' + esc(value) + '</div>' +
      '<div class="stat__label">' + esc(label) + '</div></div>';
  }

  /* --- Рендер -------------------------------------------------------------- */

  function render() {
    var html;
    if (state.live && !state.t) html = viewLiveWaiting();
    else if (state.screen === 'setup') html = viewSetup();
    else if (state.screen === 'players') html = viewPlayers();
    else if (state.screen === 'tournament' && state.t) html = viewTournament();
    else html = viewHome();

    root.innerHTML = html;

    var key = state.screen + ':' + state.tab;
    if (key !== lastScreenKey) {
      window.scrollTo(0, 0);
      lastScreenKey = key;
    }
  }

  /* --- Модальные окна ------------------------------------------------------ */

  function openSheet(inner) {
    modalRoot.innerHTML = '<div class="scrim" data-sheet-close="1"><div class="sheet">' + inner + '</div></div>';
    document.body.style.overflow = 'hidden';
  }

  function closeSheet() {
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
  }

  function sheetHead(title, sub) {
    return '<div class="sheet__grip"></div><div class="sheet__title">' + esc(title) + '</div>' +
      (sub ? '<div class="sheet__sub">' + esc(sub) + '</div>' : '');
  }

  function confirmSheet(opts) {
    openSheet(
      sheetHead(opts.title, opts.text) +
      '<div class="sheet__actions">' +
      '<button class="btn ' + (opts.danger ? 'btn--danger' : 'btn--primary') + ' btn--lg btn--block" data-act="confirm-yes">' + esc(opts.ok) + '</button>' +
      '<button class="btn btn--ghost btn--block" data-act="sheet-close">Отмена</button>' +
      '</div>'
    );
    pendingConfirm = opts.onOk;
  }
  var pendingConfirm = null;

  /* Ввод счёта: сумма всегда равна очкам раунда, поэтому вторая команда
     считается автоматически — один ползунок описывает результат целиком. */
  function openScoreSheet(mi) {
    var t = state.t, rd = currentRound(), m = rd.matches[mi];
    var P = t.config.points;
    var value = m.sa == null ? Math.round(P / 2) : m.sa;

    function names(ids) { return esc(playerName(t, ids[0])) + ' & ' + esc(playerName(t, ids[1])); }

    openSheet(
      sheetHead('Корт ' + m.court, 'Раунд ' + (state.roundIndex + 1) + ' · матч до ' + P + ' очков') +
      '<div class="sheet__body">' +
      '<div class="score-team score-team--a">' +
      '<div class="score-team__names">' + names(m.a) + '</div>' +
      '<button class="stepper__btn" data-act="score-dec" aria-label="Меньше">−</button>' +
      '<div class="score-team__value num" id="score-a">' + value + '</div>' +
      '<button class="stepper__btn" data-act="score-inc" aria-label="Больше">+</button>' +
      '</div>' +
      '<input type="range" class="score-slider" id="score-range" min="0" max="' + P + '" step="1" value="' + value + '" aria-label="Счёт первой пары">' +
      '<div class="score-team score-team--b">' +
      '<div class="score-team__names">' + names(m.b) + '</div>' +
      '<button class="stepper__btn" data-act="score-inc" aria-label="Меньше">−</button>' +
      '<div class="score-team__value num" id="score-b">' + (P - value) + '</div>' +
      '<button class="stepper__btn" data-act="score-dec" aria-label="Больше">+</button>' +
      '</div>' +
      '<div class="score-hint">Сумма очков матча всегда равна ' + P + '</div>' +
      '</div>' +
      '<div class="sheet__actions">' +
      '<button class="btn btn--primary btn--lg btn--block" data-act="score-save" data-arg="' + mi + '">Сохранить счёт</button>' +
      '<div class="btn-row">' +
      (Stats.isScored(m) ? '<button class="btn btn--ghost" data-act="score-clear" data-arg="' + mi + '">Очистить</button>' : '') +
      '<button class="btn btn--ghost" data-act="sheet-close">Отмена</button>' +
      '</div></div>'
    );

    var range = document.getElementById('score-range');
    range.addEventListener('input', function () { paintScore(parseInt(range.value, 10), P); });
  }

  function paintScore(v, P) {
    document.getElementById('score-a').textContent = v;
    document.getElementById('score-b').textContent = P - v;
    var range = document.getElementById('score-range');
    if (parseInt(range.value, 10) !== v) range.value = v;
  }

  function nudgeScore(delta) {
    var P = state.t.config.points;
    var range = document.getElementById('score-range');
    if (!range) return;
    paintScore(clamp(parseInt(range.value, 10) + delta, 0, P), P);
    U.haptic(8);
  }

  function openMenuSheet() {
    var t = state.t;
    var st = Stats.compute(t);
    var untouched = st.done === 0;

    openSheet(
      sheetHead(t.name, tournamentSub(t)) +
      '<div class="menu-list" style="margin-top:var(--sp-4)">' +
      menuItem('share', '📤', 'Поделиться результатами') +
      menuItem('copy-link', '🔗', 'Скопировать ссылку') +
      menuItem('export', '💾', 'Экспорт в файл JSON') +
      menuItem('rename', '✏️', 'Переименовать') +
      menuItem('ranking', '🎯', 'Система: ' + Stats.RANKING[Stats.ranking(t)].short) +
      menuItem('timing', '⏱', Timing.enabled(t)
        ? 'Тайминг: старт ' + Timing.hhmm(new Date(t.timing.start))
        : 'Тайминг: выключен') +
      (Live.configured()
        ? menuItem('live', '☁️', t.private ? 'В облаке: не выкладывается' : 'В облаке: ссылка и клуб')
        : '') +
      menuItem('add-round', '➕', 'Добавить раунд') +
      menuItem('regen', '🔀', 'Перегенерировать расписание', !untouched) +
      (t.status === 'finished'
        ? menuItem('resume', '▶️', 'Продолжить турнир')
        : menuItem('finish', '🏆', 'Завершить турнир')) +
      menuItem('delete', '🗑', 'Удалить турнир', false, true) +
      '</div>' +
      '<div class="sheet__actions"><button class="btn btn--ghost btn--block" data-act="sheet-close">Закрыть</button></div>'
    );
  }

  function menuItem(act, icon, label, disabled, danger) {
    return '<button class="menu-item' + (danger ? ' menu-item--danger' : '') + '" data-act="' + act + '"' +
      (disabled ? ' disabled' : '') + '><span class="menu-item__icon">' + icon + '</span>' + esc(label) + '</button>';
  }

  function openPasteSheet() {
    openSheet(
      sheetHead('Список игроков', 'По одному имени в строке') +
      '<div class="sheet__body">' +
      '<textarea class="input" id="paste-area" placeholder="Иван&#10;Мария&#10;Пётр&#10;Анна" autocapitalize="words"></textarea>' +
      '</div>' +
      '<div class="sheet__actions">' +
      '<button class="btn btn--primary btn--lg btn--block" data-act="paste-apply">Заполнить</button>' +
      '<button class="btn btn--ghost btn--block" data-act="sheet-close">Отмена</button>' +
      '</div>'
    );
    setTimeout(function () { var a = document.getElementById('paste-area'); if (a) a.focus(); }, 60);
  }

  function openRenameSheet() {
    openSheet(
      sheetHead('Название турнира') +
      '<div class="sheet__body">' +
      '<input class="input" id="rename-input" type="text" maxlength="40" value="' + esc(state.t.name) + '">' +
      '</div>' +
      '<div class="sheet__actions">' +
      '<button class="btn btn--primary btn--lg btn--block" data-act="rename-apply">Сохранить</button>' +
      '<button class="btn btn--ghost btn--block" data-act="sheet-close">Отмена</button>' +
      '</div>'
    );
  }

  /** Правка тайминга уже идущего турнира. */
  function openTimingSheet() {
    var t = state.t;
    var on = Timing.enabled(t);
    var c = Timing.config(t);
    var p = Timing.plan(t);

    openSheet(
      sheetHead('Тайминг турнира', on
        ? 'Раунд ' + Timing.mmss(p.roundSec) + ' · финиш по плану ' + Timing.hhmm(Timing.finishAt(p))
        : 'Сейчас время не отслеживается') +
      '<div class="sheet__body">' +
      (on
        ? timeField('Начало турнира', 'со старта идёт разминка', Timing.timeString(c.start), 'timing-start') +
          timingSheetStepper('warmupMin', 'Разминка', c.warmupMin + ' мин', c.warmupMin) +
          timingSheetStepper('changeMin', 'Смена кортов', c.changeMin + ' мин', c.changeMin) +
          timingSheetStepper('bookingMin', 'Корты забронированы', hoursLabel(c.bookingMin), c.bookingMin) +
          '<div class="score-hint">' +
          (p.fits ? 'Раунд — ' + Timing.mmss(p.roundSec) + ', смена ' + c.changeMin + ' мин.'
            : 'Турнир не помещается в бронь: на раунд остаётся меньше минуты.') +
          '</div>'
        : '<div class="score-hint">Включите, чтобы видеть часы, отклонение от графика и прогноз финиша.</div>') +
      '</div>' +
      '<div class="sheet__actions">' +
      (on
        ? '<button class="btn btn--ghost btn--block" data-act="timing-off">Выключить тайминг</button>'
        : '<button class="btn btn--primary btn--lg btn--block" data-act="timing-enable">Включить тайминг</button>') +
      '<button class="btn btn--ghost btn--block" data-act="sheet-close">Закрыть</button>' +
      '</div>'
    );
  }

  function timingSheetStepper(field, label, display, value) {
    var lim = LIMITS[field];
    return '<div class="stepper">' +
      '<div class="stepper__info"><div class="stepper__label">' + esc(label) + '</div></div>' +
      '<button class="stepper__btn" data-act="timing-dec" data-arg="' + field + '" ' +
        (value <= lim[0] ? 'disabled' : '') + ' aria-label="Меньше">−</button>' +
      '<div class="stepper__value num">' + esc(display) + '</div>' +
      '<button class="stepper__btn" data-act="timing-inc" data-arg="' + field + '" ' +
        (value >= lim[1] ? 'disabled' : '') + ' aria-label="Больше">+</button>' +
      '</div>';
  }

  /**
   * Запасной путь, когда браузер отказал в буфере обмена: показываем ссылку
   * целиком. Повторное нажатие «Скопировать» уже идёт прямо из жеста, поэтому
   * обычно срабатывает.
   */
  var pendingLink = null;
  function openLinkSheet(url) {
    pendingLink = url;
    openSheet(
      sheetHead('Ссылка для зрителей', 'Браузер не дал скопировать сам — нажмите ещё раз или выделите вручную') +
      '<div class="sheet__body"><div class="live-link live-link--select num">' + esc(url) + '</div></div>' +
      '<div class="sheet__actions">' +
      '<button class="btn btn--primary btn--lg btn--block" data-act="copy-again">Скопировать</button>' +
      '<button class="btn btn--ghost btn--block" data-act="sheet-close">Закрыть</button>' +
      '</div>'
    );
  }

  /** Облако: ссылка для зрителей и запрет выкладывать этот турнир. */
  function openLiveSheet() {
    var t = state.t;
    var published = !t.private && !!(t.live && t.live.id);
    openSheet(
      sheetHead('Турнир в облаке', t.private
        ? 'Этот турнир остаётся только на устройстве'
        : 'Зрители видят таблицу и раунды вживую, менять ничего не могут') +
      '<div class="sheet__body">' +
      (published
        ? '<div class="live-link live-link--select num">' + esc(Live.viewUrl(t.live.id)) + '</div>' +
          '<div class="score-hint">Обновления уходят сами после каждого введённого счёта' +
          (t.live.syncedAt ? ' · последняя отправка в ' + Timing.hhmmss(new Date(t.live.syncedAt)) : '') + '.' +
          (Live.clubCode() ? ' Турнир виден в списке клуба «' + esc(Live.clubCode()) + '».' : '') +
          '</div>'
        : '<div class="score-hint">Турнир никуда не отправляется: ни ссылки для зрителей, ни списка клуба. ' +
          'Включите, если хотите показать результаты.</div>') +
      '</div>' +
      '<div class="sheet__actions">' +
      (published ? '<button class="btn btn--primary btn--lg btn--block" data-act="live-share">🔗 Скопировать ссылку</button>' : '') +
      '<button class="btn btn--ghost btn--block" data-act="live-private">' +
      (t.private ? 'Выкладывать в облако' : 'Не выкладывать этот турнир') + '</button>' +
      '<button class="btn btn--ghost btn--block" data-act="sheet-close">Закрыть</button>' +
      '</div>'
    );
  }

  /** Настройка клуба: общий код, по которому видно турниры друг друга. */
  function openClubSheet() {
    var code = Live.clubCode();
    openSheet(
      sheetHead('Клуб', 'Общий код для тех, кто играет вместе') +
      '<div class="sheet__body">' +
      '<input class="input" id="club-input" type="text" maxlength="40" autocapitalize="none" ' +
      'autocomplete="off" spellcheck="false" placeholder="например, friday-padel" value="' + esc(code) + '">' +
      '<div class="score-hint">Все, у кого введён этот код, видят турниры друг друга и могут их смотреть — ' +
      'но не редактировать. Код нигде не публикуется, поэтому придумайте неочевидный: ' +
      'кто его знает, тот видит игры клуба.</div>' +
      '</div>' +
      '<div class="sheet__actions">' +
      '<button class="btn btn--primary btn--lg btn--block" data-act="club-save">Сохранить</button>' +
      '<div class="btn-row">' +
      '<button class="btn btn--ghost" data-act="club-generate">Придумать код</button>' +
      (code ? '<button class="btn btn--ghost" data-act="club-leave">Выйти из клуба</button>' : '') +
      '</div>' +
      '<button class="btn btn--ghost btn--block" data-act="sheet-close">Отмена</button>' +
      '</div>'
    );
  }

  function openRankingSheet() {
    var current = Stats.ranking(state.t);
    openSheet(
      sheetHead('Кто побеждает', 'Влияет только на порядок мест — счёт матчей не меняется') +
      '<div class="sheet__body">' +
      rankingPicker(current, 'set-ranking') +
      '<div class="stack stack--tight">' +
      ['delta', 'wins'].map(function (k) {
        return '<div class="field__hint"><b>' + esc(Stats.RANKING[k].title) + '</b> — место ' + esc(Stats.RANKING[k].hint) + '.</div>';
      }).join('') +
      '</div></div>' +
      '<div class="sheet__actions"><button class="btn btn--ghost btn--block" data-act="sheet-close">Закрыть</button></div>'
    );
  }

  function openRowMenu(id) {
    var t = Store.get(id);
    if (!t) return;
    openSheet(
      sheetHead(t.name, U.fmtDateTime(t.createdAt)) +
      '<div class="menu-list" style="margin-top:var(--sp-4)">' +
      menuItem('row-open', '▶️', 'Открыть') +
      menuItem('row-share', '📤', 'Поделиться') +
      menuItem('row-delete', '🗑', 'Удалить', false, true) +
      '</div>' +
      '<div class="sheet__actions"><button class="btn btn--ghost btn--block" data-act="sheet-close">Закрыть</button></div>'
    );
    menuTargetId = id;
  }
  var menuTargetId = null;

  /* --- Действия ------------------------------------------------------------ */

  function createTournament() {
    var d = state.draft;
    var players = [];
    for (var i = 0; i < d.players; i++) {
      var name = (d.names[i] || '').trim();
      players.push({ id: 'p' + i, name: name || 'Игрок ' + (i + 1) });
    }
    var seed = (Date.now() ^ Math.floor(Math.random() * 0xffffff)) >>> 0;
    var t = {
      id: U.uid(),
      name: (d.name || '').trim() || 'Американо',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      status: 'running',
      config: { courts: d.courts, points: d.points, rounds: d.rounds, seed: seed, ranking: d.ranking },
      timing: d.timingOn ? {
        start: Timing.startEpoch(d.startTime),
        warmupMin: d.warmupMin,
        changeMin: d.changeMin,
        bookingMin: d.bookingMin,
        actual: {}
      } : null,
      players: players,
      rounds: Schedule.generate(players.map(function (p) { return p.id; }), d.courts, d.rounds, seed),
      currentRound: 0
    };
    Store.save(t);
    state.t = t;
    state.readonly = false;
    state.roundIndex = 0;
    state.tab = 'rounds';
    state.screen = 'tournament';
    state.draft = null;
    render();
    // Турнир сразу уезжает в облако: ссылка работает с первого раунда,
    // а в клубе он появляется, не дожидаясь «Поделиться».
    if (Live.configured()) { Live.ensureId(t); publishInBackground(); }
  }

  function openTournament(id) {
    var t = Store.get(id);
    if (!t) return;
    state.t = t;
    state.readonly = false;
    state.focus = null;
    state.roundIndex = clamp(t.currentRound || 0, 0, t.rounds.length - 1);
    state.tab = t.status === 'finished' ? 'results' : 'rounds';
    state.screen = 'tournament';
    Store.setActive(id);
    render();
  }

  function goRound(i) {
    var target = clamp(i, 0, state.t.rounds.length - 1);
    // Шаг ровно на следующий раунд и есть момент, когда предыдущий доигран.
    if (target === state.roundIndex + 1) logRoundFinished(state.roundIndex);
    state.roundIndex = target;
    persist();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /**
   * Записать фактическое окончание раунда в лог.
   * Только если счёт всех матчей раунда выставлен: «Дальше без счёта» — это
   * не доигранный раунд, и портить им статистику времени незачем.
   */
  function logRoundFinished(index) {
    if (state.readonly || !Timing.enabled(state.t)) return false;
    var rd = state.t.rounds[index];
    if (!rd || !Stats.roundState(rd).complete) return false;
    var now = new Date();
    if (now.getTime() < state.t.timing.start) return false;   // турнир ещё не начался
    return Timing.markRoundDone(state.t, index, now);
  }

  /**
   * Ссылка для зрителей — синхронно, без ожидания сети.
   *
   * Буфер обмена и системное «Поделиться» доступны только пока браузер считает
   * жест пользователя действующим, а публикация занимает секунду-две. Поэтому
   * ссылку собираем сразу (идентификатор трансляции генерируется на устройстве),
   * а данные отправляем следом.
   */
  function shareableLink() {
    if (!state.readonly && Live.configured() && !state.t.private) {
      return Live.viewUrl(Live.ensureId(state.t));
    }
    return Share.link(state.t);   // null, если турнир не помещается в адрес
  }

  /** Отправка состояния вдогонку за уже отданной ссылкой. */
  function publishInBackground() {
    if (state.readonly || !Live.configured() || state.t.private || !state.t.live) return;
    Live.publish(state.t).then(function (res) {
      Store.save(state.t);
      if (res.renewed) U.toast('Трансляция перезапущена — перешлите новую ссылку', 'err');
      render();
    }).catch(function () {
      U.toast('Ссылка скопирована, но данные не ушли — проверьте связь', 'err');
    });
  }

  function shareResults() {
    var url = shareableLink();
    if (!url) { U.toast('Турнир слишком большой для ссылки — используйте экспорт', 'err'); return; }
    var text = Share.summary(state.t, url);

    if (navigator.share) {
      navigator.share({ title: 'Американо — ' + state.t.name, text: text }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        Share.copy(text).then(
          function () { U.toast('Результаты и ссылка скопированы', 'ok'); },
          function () { openLinkSheet(url); }
        );
      });
    } else {
      Share.copy(text).then(
        function () { U.toast('Результаты и ссылка скопированы', 'ok'); },
        function () { openLinkSheet(url); }
      );
    }
    publishInBackground();
  }

  function copyLink() {
    var url = shareableLink();
    if (!url) { U.toast('Турнир слишком большой для ссылки — используйте экспорт', 'err'); return; }

    Share.copy(url).then(
      function () { U.toast(state.t.live ? 'Ссылка на трансляцию скопирована' : 'Ссылка скопирована', 'ok'); },
      function () { openLinkSheet(url); }   // буфер запрещён — показываем ссылку целиком
    );
    publishInBackground();
  }

  /* --- Зритель: живой просмотр по ссылке ----------------------------------- */

  /**
   * Открытие ссылки трансляции. Данные приходят потоком, поэтому страницу
   * обновлять не нужно: таблица и раунды меняются сами, а после «Завершить
   * турнир» у зрителя появляются итоги.
   */
  function startViewing(id) {
    state.readonly = true;
    state.screen = 'tournament';
    state.tab = 'table';
    state.t = null;
    state.live = { id: id, mode: 'connecting', updatedAt: null, error: null };

    if (!Live.configured()) {
      state.live.error = 'Трансляции не настроены в этой версии приложения.';
      render();
      return;
    }
    render();

    if (state.liveUnsub) state.liveUnsub();
    state.liveUnsub = Live.subscribe(id, {
      onData: function (t, updatedAt) {
        var keepRound = state.roundIndex;
        state.t = t;
        state.roundIndex = clamp(keepRound, 0, Math.max(0, t.rounds.length - 1));
        state.live.updatedAt = updatedAt;
        state.live.error = null;
        if (state.live.mode === 'connecting') state.live.mode = 'live';
        render();
      },
      onMode: function (mode) {
        state.live.mode = mode;
        render();
      },
      onMissing: function () {
        state.live.error = 'Трансляция не найдена — возможно, организатор её ещё не начал.';
        render();
      },
      onError: function () {
        state.live.error = 'Нет связи с трансляцией, пробуем снова…';
        render();
      }
    });
  }

  function stopViewing() {
    if (state.liveUnsub) state.liveUnsub();
    state.liveUnsub = null;
    state.live = null;
  }

  /** Экран ожидания, пока не пришли первые данные. */
  function viewLiveWaiting() {
    var html = appbar({ back: 'home', title: 'Трансляция', sub: 'подключаемся…', right: themeButton() });
    html += '<main class="content">';
    html += '<div class="empty"><span class="empty__icon">📡</span>' +
      (state.live && state.live.error
        ? esc(state.live.error)
        : 'Подключаемся к трансляции турнира.<br>Результаты появятся здесь автоматически.') +
      '</div>';
    html += '<button class="btn btn--ghost btn--block" data-act="home">На главную</button>';
    html += '</main>';
    return html;
  }

  /** Полоса состояния трансляции у зрителя. */
  function liveBanner() {
    if (!state.live) return '';
    var mode = state.live.mode;
    var text = state.live.error ? state.live.error
      : (state.t && state.t.status === 'finished'
        ? 'Турнир завершён — это итоговые результаты'
        : (mode === 'poll' ? 'Обновляется каждые 15 секунд' : 'Результаты обновляются вживую'));
    var stamp = state.live.updatedAt ? ' · ' + Timing.hhmmss(new Date(state.live.updatedAt)) : '';
    return '<div class="live-banner' + (state.live.error ? ' is-error' : '') + '">' +
      '<span class="live-banner__dot"></span>' +
      '<span>' + esc(text + stamp) + '</span>' +
      '</div>';
  }

  function applyTheme(name) {
    document.documentElement.setAttribute('data-theme', name);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', name === 'light' ? '#f2f4f7' : '#0b0c0e');
    Store.setTheme(name);
  }

  /* --- Обработчики --------------------------------------------------------- */

  var ACTIONS = {
    /* Общее */
    home: function () {
      if (state.live) { stopViewing(); Share.clearHash(); state.readonly = false; state.t = null; }
      else if (state.readonly) { Share.clearHash(); state.readonly = false; state.t = null; }
      state.screen = 'home';
      state.focus = null;
      render();
      loadClubList();
    },
    theme: function () {
      applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
      render();
    },
    new: function () {
      state.draft = newDraft();
      state.screen = 'setup';
      render();
    },
    open: function (arg) { openTournament(arg); },
    'row-menu': function (arg) { openRowMenu(arg); },

    /* Настройки */
    inc: function (arg) { changeSetting(arg, +1); },
    dec: function (arg) { changeSetting(arg, -1); },
    'preset-points': function (arg) {
      state.draft.points = parseInt(arg, 10);
      render();
    },
    'preset-rounds': function (arg) {
      state.draft.rounds = clamp(parseInt(arg, 10), LIMITS.rounds[0], LIMITS.rounds[1]);
      state.draft.roundsTouched = true;
      U.haptic(6);
      render();
    },
    'draft-ranking': function (arg) {
      state.draft.ranking = arg === 'wins' ? 'wins' : 'delta';
      U.haptic(6);
      render();
    },
    'timing-on': function (arg) {
      state.draft.timingOn = arg === '1';
      U.haptic(6);
      render();
    },
    'to-players': function () { state.screen = 'players'; render(); },
    setup: function () { state.screen = 'setup'; render(); },
    paste: function () { openPasteSheet(); },
    'clear-names': function () { state.draft.names = []; render(); },
    start: function () { createTournament(); },

    /* Турнир */
    tab: function (arg) { state.tab = arg; render(); },
    menu: function () { openMenuSheet(); },
    'round-prev': function () { goRound(state.roundIndex - 1); },
    'round-next': function () { goRound(state.roundIndex + 1); },
    'goto-round': function (arg) { goRound(parseInt(arg, 10)); },
    focus: function (arg) {
      state.focus = state.focus === arg ? null : arg;
      U.haptic(6);
      render();
    },
    score: function (arg) { if (!state.readonly) openScoreSheet(parseInt(arg, 10)); },

    /* Ввод счёта */
    'score-inc': function () { nudgeScore(+1); },
    'score-dec': function () { nudgeScore(-1); },
    'score-save': function (arg) {
      var range = document.getElementById('score-range');
      var v = clamp(parseInt(range.value, 10) || 0, 0, state.t.config.points);
      var m = currentRound().matches[parseInt(arg, 10)];
      m.sa = v;
      m.sb = state.t.config.points - v;
      persist();
      closeSheet();
      U.haptic(14);
      render();
      var rs = Stats.roundState(currentRound());
      if (rs.complete) U.toast('Раунд ' + (state.roundIndex + 1) + ' сыгран', 'ok');
    },
    'score-clear': function (arg) {
      var m = currentRound().matches[parseInt(arg, 10)];
      m.sa = null; m.sb = null;
      persist();
      closeSheet();
      render();
    },

    /* Меню турнира */
    share: function () { closeSheet(); shareResults(); },
    'copy-link': function () { closeSheet(); copyLink(); },
    'copy-text': function () {
      Share.copy(Share.summary(state.t))
        .then(function () { U.toast('Скопировано', 'ok'); })
        .catch(function () { U.toast('Не удалось скопировать', 'err'); });
    },
    export: function () { closeSheet(); Share.download(state.t); },
    rename: function () { openRenameSheet(); },
    ranking: function () { openRankingSheet(); },
    timing: function () { openTimingSheet(); },
    live: function () { openLiveSheet(); },
    'live-share': function () {
      closeSheet();
      copyLink();
    },
    'copy-again': function () {
      if (!pendingLink) { closeSheet(); return; }
      Share.copy(pendingLink).then(
        function () { closeSheet(); U.toast('Ссылка скопирована', 'ok'); },
        function () { U.toast('Браузер не разрешает копирование — выделите ссылку вручную', 'err'); }
      );
    },
    'live-private': function () {
      closeSheet();
      var t = state.t;
      if (!t.private) {
        confirmSheet({
          title: 'Не выкладывать этот турнир?',
          text: 'Турнир и его карточку удалим из облака: ссылка перестанет открываться, из списка клуба он пропадёт. Счёт и таблица на устройстве останутся.',
          ok: 'Не выкладывать',
          danger: true,
          onOk: function () {
            Live.remove(t).catch(function () { /* уже могло не быть в облаке */ });
            Live.stop(t);
            t.private = true;
            persist();
            render();
            U.toast('Турнир остался только на устройстве');
          }
        });
        return;
      }
      t.private = false;
      persist();               // publish уедет фоном, id создастся заново
      publishInBackground();
      render();
      U.toast('Турнир снова выкладывается', 'ok');
    },

    /* Клуб */
    club: function () { openClubSheet(); },
    'club-generate': function () {
      var input = document.getElementById('club-input');
      if (input) input.value = Live.suggestClubCode();
    },
    'club-save': function () {
      var input = document.getElementById('club-input');
      var code = (input.value || '').trim();
      Live.setClubCode(code);
      closeSheet();
      loadClubList();
      if (code) {
        // свои турниры сразу появятся у остальных участников клуба
        Store.list().forEach(function (t) {
          if (!t.private && t.live && t.live.id) Live.publish(t).catch(function () {});
        });
        U.toast('Клуб «' + code + '» подключён', 'ok');
      } else {
        render();
      }
    },
    'club-leave': function () {
      Live.setClubCode('');
      state.club = null;
      closeSheet();
      render();
      U.toast('Вы вышли из клуба');
    },
    'club-reload': function () { loadClubList(); },
    'club-open': function (arg) { startViewing(arg); },
    'timing-inc': function (arg) { changeTiming(arg, +1); },
    'timing-dec': function (arg) { changeTiming(arg, -1); },
    'timing-enable': function () {
      state.t.timing = {
        start: Timing.startEpoch(nextRoundHour()),
        warmupMin: Timing.DEFAULTS.warmupMin,
        changeMin: Timing.DEFAULTS.changeMin,
        bookingMin: Timing.DEFAULTS.bookingMin,
        actual: {}
      };
      persist();
      openTimingSheet();
      render();
    },
    'timing-off': function () {
      confirmSheet({
        title: 'Выключить тайминг?',
        text: 'Часы, план раундов и отметки времени будут удалены. Счёт и таблица не изменятся.',
        ok: 'Выключить',
        danger: true,
        onOk: function () {
          state.t.timing = null;
          persist();
          render();
        }
      });
    },
    'set-ranking': function (arg) {
      state.t.config.ranking = arg === 'wins' ? 'wins' : 'delta';
      persist();
      closeSheet();
      render();
      U.toast('Победитель определяется ' + Stats.RANKING[state.t.config.ranking].short, 'ok');
    },
    'rename-apply': function () {
      var input = document.getElementById('rename-input');
      var v = (input.value || '').trim();
      if (v) { state.t.name = v; persist(); }
      closeSheet();
      render();
    },
    'add-round': function () {
      state.t.rounds.push(Schedule.appendRound(state.t));
      state.t.config.rounds = state.t.rounds.length;
      state.roundIndex = state.t.rounds.length - 1;
      state.tab = 'rounds';
      persist();
      closeSheet();
      render();
      U.toast('Добавлен раунд ' + state.t.rounds.length, 'ok');
    },
    regen: function () {
      closeSheet();
      confirmSheet({
        title: 'Перегенерировать расписание?',
        text: 'Пары и корты во всех раундах будут составлены заново.',
        ok: 'Перегенерировать',
        onOk: function () {
          var t = state.t;
          t.config.seed = (Date.now() ^ Math.floor(Math.random() * 0xffffff)) >>> 0;
          t.rounds = Schedule.generate(t.players.map(function (p) { return p.id; }), t.config.courts, t.rounds.length, t.config.seed);
          state.roundIndex = 0;
          persist();
          render();
          U.toast('Расписание обновлено', 'ok');
        }
      });
    },
    finish: function () {
      closeSheet();
      logRoundFinished(state.roundIndex);   // последний раунд, если он доигран
      state.t.status = 'finished';
      state.tab = 'results';
      persist();
      render();
      U.haptic([12, 60, 12]);
    },
    resume: function () {
      closeSheet();
      state.t.status = 'running';
      state.tab = 'rounds';
      persist();
      render();
    },
    delete: function () {
      closeSheet();
      confirmSheet({
        title: 'Удалить турнир?',
        text: 'Данные «' + state.t.name + '» будут удалены с устройства безвозвратно.',
        ok: 'Удалить',
        danger: true,
        onOk: function () {
          Store.remove(state.t.id);
          state.t = null;
          state.screen = 'home';
          render();
          U.toast('Турнир удалён');
        }
      });
    },

    /* Меню строки на главной */
    'row-open': function () { closeSheet(); openTournament(menuTargetId); },
    'row-share': function () {
      var t = Store.get(menuTargetId);
      closeSheet();
      if (t) Share.share(t).then(function (r) { if (r === 'copied') U.toast('Результаты скопированы', 'ok'); });
    },
    'row-delete': function () {
      var t = Store.get(menuTargetId);
      closeSheet();
      if (!t) return;
      confirmSheet({
        title: 'Удалить турнир?',
        text: '«' + t.name + '» будет удалён безвозвратно.',
        ok: 'Удалить',
        danger: true,
        onOk: function () { Store.remove(t.id); render(); U.toast('Турнир удалён'); }
      });
    },

    /* Импорт по ссылке */
    'import-save': function () {
      var t = state.t;
      stopViewing();          // копия живёт своей жизнью, поток больше не нужен
      t.imported = false;
      t.id = U.uid();
      delete t.live;          // чужую трансляцию мы продолжать не можем
      Store.save(t);
      state.readonly = false;
      Share.clearHash();
      render();
      U.toast('Копия сохранена на устройстве', 'ok');
    },

    /* Служебное */
    'sheet-close': function () { closeSheet(); },
    'confirm-yes': function () {
      var fn = pendingConfirm;
      pendingConfirm = null;
      closeSheet();
      if (fn) fn();
    },
    'paste-apply': function () {
      var area = document.getElementById('paste-area');
      var names = (area.value || '').split('\n')
        .map(function (s) { return s.trim(); })
        .filter(function (s) { return s.length; });
      if (names.length > state.draft.players) {
        state.draft.players = clamp(names.length, LIMITS.players[0], LIMITS.players[1]);
        syncRounds();
      }
      state.draft.names = names.slice(0, state.draft.players);
      closeSheet();
      render();
    }
  };

  /** Правка тайминга у идущего турнира — прямо в открытом окне настроек. */
  function changeTiming(field, dir) {
    var lim = LIMITS[field];
    var step = STEPS[field] || 1;
    var c = state.t.timing;
    c[field] = clamp((c[field] == null ? Timing.DEFAULTS[field] : c[field]) + dir * step, lim[0], lim[1]);
    persist();
    U.haptic(6);
    openTimingSheet();
    render();
  }

  function changeSetting(field, dir) {
    var d = state.draft;
    var lim = LIMITS[field];
    var step = STEPS[field] || 1;
    d[field] = clamp(d[field] + dir * step, lim[0], lim[1]);

    if (field === 'rounds') d.roundsTouched = true;
    if (field === 'players') {
      // корты не должны превышать реальное число одновременных матчей
      d.courts = clamp(d.courts, 1, Math.max(1, Math.floor(d.players / 4)));
      d.names = d.names.slice(0, d.players);
      syncRounds();
    }
    if (field === 'courts') {
      d.courts = clamp(d.courts, 1, Math.max(1, Math.floor(d.players / 4)));
      syncRounds();
    }
    U.haptic(6);
    render();
  }

  function syncRounds() {
    var d = state.draft;
    if (!d.roundsTouched) d.rounds = Schedule.suggestRounds(d.players, d.courts);
  }

  function onClick(e) {
    var closer = e.target.closest ? e.target.closest('[data-sheet-close]') : null;
    if (closer && e.target === closer) { closeSheet(); return; }

    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el || el.hasAttribute('disabled')) return;

    var act = el.getAttribute('data-act');
    var fn = ACTIONS[act];
    if (!fn) return;
    e.preventDefault();
    fn(el.getAttribute('data-arg'));
  }

  /** Загрузка ранее выгруженного JSON: турнир получает новый id, оригинал не трогаем. */
  function onFile(e) {
    var input = e.target;
    if (!input.getAttribute || input.getAttribute('data-file') !== 'import') return;
    var file = input.files && input.files[0];
    if (!file) return;

    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        if (!data || !Array.isArray(data.players) || !Array.isArray(data.rounds) || !data.config) {
          throw new Error('формат не распознан');
        }
        data.id = U.uid();
        data.updatedAt = Date.now();
        Store.save(data);
        openTournament(data.id);
        U.toast('Турнир загружен', 'ok');
      } catch (err) {
        U.toast('Не удалось прочитать файл', 'err');
      }
      input.value = '';
    };
    reader.onerror = function () { U.toast('Не удалось прочитать файл', 'err'); };
    reader.readAsText(file);
  }

  /* Поля ввода не вызывают перерисовку — иначе теряется фокус и каретка. */
  function onInput(e) {
    var el = e.target;
    var bind = el.getAttribute && el.getAttribute('data-bind');
    if (!bind) return;

    // Время старта уже идущего турнира: пересчитываем план сразу.
    if (bind === 'timing-start') {
      if (!state.t || !state.t.timing || !el.value) return;
      state.t.timing.start = Timing.startEpoch(el.value, state.t.timing.start);
      persist();
      render();
      return;
    }

    if (!state.draft) return;
    if (bind === 'name') state.draft.name = el.value;
    if (bind === 'player') state.draft.names[parseInt(el.getAttribute('data-arg'), 10)] = el.value;
    if (bind === 'startTime' && el.value) {
      state.draft.startTime = el.value;
      renderTimingSummaryOnly();
    }
  }

  /** Обновить только сводку тайминга в настройках — чтобы поле времени не теряло фокус. */
  function renderTimingSummaryOnly() {
    var box = document.querySelector('.summary--timing');
    if (!box) return;
    var fresh = document.createElement('div');
    fresh.innerHTML = timingSetup(state.draft);
    var updated = fresh.querySelector('.summary--timing');
    if (updated) box.outerHTML = updated.outerHTML;
  }

  /** Вставили ссылку трансляции или снимка в открытую вкладку. */
  function onHashChange() {
    var liveId = Live.idFromHash();
    if (liveId) {
      if (state.live && state.live.id === liveId) return;
      stopViewing();
      startViewing(liveId);
      return;
    }

    var shared = Share.readFromHash();
    if (shared) {
      stopViewing();
      state.t = shared;
      state.readonly = true;
      state.screen = 'tournament';
      state.tab = 'results';
      state.roundIndex = 0;
      render();
      return;
    }

    // Хеш очистили, а мы смотрели чужой турнир — возвращаемся к своим.
    if (state.live || state.readonly) {
      stopViewing();
      state.readonly = false;
      state.t = null;
      state.screen = 'home';
      render();
    }
  }

  function onKeydown(e) {
    if (e.key === 'Escape' && modalRoot.innerHTML) closeSheet();
    if (e.key === 'Enter' && e.target.matches && e.target.matches('#rename-input')) ACTIONS['rename-apply']();
  }

  /* --- Запуск -------------------------------------------------------------- */

  function boot() {
    root = document.getElementById('app');
    modalRoot = document.getElementById('modal-root');
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

    var saved = Store.getTheme();
    var prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    applyTheme(saved || (prefersLight ? 'light' : 'dark'));

    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onFile);
    document.addEventListener('keydown', onKeydown);
    // Ссылку часто вставляют в уже открытую вкладку: меняется только хеш,
    // страница не перезагружается — реагируем сами.
    window.addEventListener('hashchange', onHashChange);
    setInterval(tickClock, 1000);

    var liveId = Live.idFromHash();
    if (liveId) { startViewing(liveId); return; }

    var shared = Share.readFromHash();
    if (shared) {
      state.t = shared;
      state.readonly = true;
      state.screen = 'tournament';
      state.tab = 'results';
    } else {
      var active = Store.getActive();
      if (active && active.rounds && active.rounds.length) {
        state.t = active;
        state.roundIndex = clamp(active.currentRound || 0, 0, active.rounds.length - 1);
        state.tab = active.status === 'finished' ? 'results' : 'rounds';
        state.screen = 'tournament';
      }
    }

    render();
    if (state.screen === 'home') loadClubList();

    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () { /* офлайн-режим необязателен */ });
      });
    }
  }

  App.boot = boot;
  App.state = state; // удобно смотреть из консоли

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.App);
