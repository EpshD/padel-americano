/* =============================================================================
   Трансляция результатов: организатор пишет, зрители смотрят вживую.

   Хранилище — Firebase Realtime Database, но без SDK: у неё есть REST, а поток
   изменений отдаётся как Server-Sent Events, который браузер умеет читать
   штатным EventSource. Приложение остаётся без зависимостей и без сборки.

   Разделение прав:
   - зритель читает `t/<id>` анонимно, писать не может — так решают правила базы;
   - организатор подписывается анонимно (Firebase Anonymous Auth) и получает uid,
     который записывается в саму запись; правило разрешает перезапись только
     владельцу этого uid. Токен и uid лежат в localStorage устройства.

   Сама запись — та же компактная упаковка турнира, что уходит в ссылку-снимок
   (App.Share.encode), поэтому формат один на оба способа поделиться.
   ============================================================================= */
window.App = window.App || {};
(function (App) {
  'use strict';

  var U = App.U;
  var AUTH_KEY = 'padel_americano_live_auth';
  var CLUB_KEY = 'padel_americano_club';
  var SIGN_UP = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=';
  var REFRESH = 'https://securetoken.googleapis.com/v1/token?key=';
  var PUSH_DELAY = 1500;   // не дёргаем базу на каждый тап — досылаем пачкой

  function config() {
    var c = App.LiveConfig || {};
    return { apiKey: (c.apiKey || '').trim(), databaseURL: (c.databaseURL || '').replace(/\/+$/, '') };
  }

  /** Настроена ли трансляция: без ключей всё тихо откатывается на снимки. */
  function configured() {
    var c = config();
    return !!(c.apiKey && c.databaseURL);
  }

  function recordUrl(id, token) {
    return config().databaseURL + '/t/' + encodeURIComponent(id) + '.json' +
      (token ? '?auth=' + encodeURIComponent(token) : '');
  }

  /* --- Клуб: общий список турниров для своих ------------------------------- */

  /**
   * Клуб — это ветка базы, путь к которой знают только свои.
   *
   * Список турниров лежит в /clubs/<хеш кода>, и не зная кода, его не найти:
   * перечислить сами клубы правила не позволяют. Поэтому код играет роль пароля
   * и в репозитории его нет — он живёт только на устройствах участников.
   * Путь считаем как SHA-256 от кода: в запросах не светится читаемое слово,
   * а регистр и лишние пробелы перестают иметь значение.
   */
  function clubCode() {
    try { return localStorage.getItem(CLUB_KEY) || ''; } catch (e) { return ''; }
  }

  function setClubCode(code) {
    clubHashCache = null;
    try {
      if (code) localStorage.setItem(CLUB_KEY, code.trim());
      else localStorage.removeItem(CLUB_KEY);
    } catch (e) { /* приватный режим */ }
  }

  var clubHashCache = null;

  function clubHash() {
    var code = clubCode().trim().toLowerCase().replace(/\s+/g, ' ');
    if (!code) return Promise.resolve(null);
    if (clubHashCache && clubHashCache.code === code) return Promise.resolve(clubHashCache.hash);

    var bytes = new TextEncoder().encode('padel-americano-club:' + code);
    return crypto.subtle.digest('SHA-256', bytes).then(function (buf) {
      var hex = Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('').slice(0, 32);
      clubHashCache = { code: code, hash: hex };
      return hex;
    });
  }

  /** Случайный код для тех, кто заводит клуб первым. */
  function suggestClubCode() {
    var alphabet = 'abcdefghijkmnopqrstuvwxyz23456789';
    var bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += alphabet[bytes[i] % alphabet.length];
      if (i === 3 || i === 6) out += '-';
    }
    return out;
  }

  function clubUrl(hash, id, token) {
    return config().databaseURL + '/clubs/' + hash + (id ? '/' + encodeURIComponent(id) : '') + '.json' +
      (token ? '?auth=' + encodeURIComponent(token) : '');
  }

  /** Короткая карточка турнира в списке клуба — без имён игроков и счёта. */
  function indexEntry(t, uid) {
    return {
      uid: uid,
      name: String(t.name || 'Американо').slice(0, 80),
      players: t.players.length,
      rounds: t.rounds.length,
      status: t.status === 'finished' ? 'finished' : 'running',
      createdAt: t.createdAt || Date.now(),
      updatedAt: Date.now()
    };
  }

  /** Список турниров клуба, свежие сверху. */
  function clubList(limit) {
    return clubHash().then(function (hash) {
      if (!hash) return [];
      var url = clubUrl(hash) + '?orderBy=' + encodeURIComponent('"updatedAt"') +
        '&limitToLast=' + (limit || 30);
      return fetch(url, { cache: 'no-store' }).then(readJson).then(function (data) {
        if (!data) return [];
        return Object.keys(data).map(function (id) {
          var e = data[id];
          e.id = id;
          return e;
        }).sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      });
    });
  }

  /* --- Анонимная учётка организатора --------------------------------------- */

  function readAuth() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY)) || null; } catch (e) { return null; }
  }

  /** Кто мы для базы: по нему отличаем свои турниры от чужих в списке клуба. */
  function myUid() {
    var a = readAuth();
    return a ? a.uid : null;
  }

  function writeAuth(a) {
    try { localStorage.setItem(AUTH_KEY, JSON.stringify(a)); } catch (e) { /* приватный режим */ }
  }

  function storeTokens(data, uid) {
    var auth = {
      uid: uid || data.localId || data.user_id,
      idToken: data.idToken || data.id_token,
      refreshToken: data.refreshToken || data.refresh_token,
      expiresAt: Date.now() + (parseInt(data.expiresIn || data.expires_in, 10) || 3600) * 1000 - 60000
    };
    writeAuth(auth);
    return auth;
  }

  function signUp() {
    return fetch(SIGN_UP + config().apiKey, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnSecureToken: true })
    }).then(readJson).then(function (data) { return storeTokens(data); });
  }

  function refresh(auth) {
    return fetch(REFRESH + config().apiKey, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(auth.refreshToken)
    }).then(readJson).then(function (data) { return storeTokens(data, auth.uid); });
  }

  function readJson(res) {
    return res.json().then(function (data) {
      if (!res.ok) {
        var msg = (data && data.error && (data.error.message || data.error)) || res.status;
        throw new Error('Firebase: ' + msg);
      }
      return data;
    });
  }

  /** Действующий токен: заводим учётку при первом обращении, потом продлеваем. */
  function auth() {
    var a = readAuth();
    if (!a || !a.refreshToken) return signUp();
    if (a.expiresAt && a.expiresAt > Date.now()) return Promise.resolve(a);
    return refresh(a).catch(function () { return signUp(); });
  }

  /* --- Публикация ---------------------------------------------------------- */

  function newId() {
    // 12 символов из криптостойкого источника: ссылку не подберут перебором
    var alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var bytes = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function viewUrl(id) {
    return location.origin + location.pathname + '#live=' + id;
  }

  function write(t, a) {
    return fetch(recordUrl(t.live.id, a.idToken), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: a.uid,
        payload: App.Share.encode(t),
        updatedAt: Date.now()
      })
    }).then(readJson);
  }

  function startFresh(t) {
    t.live = { id: newId(), startedAt: Date.now() };
  }

  /**
   * Идентификатор трансляции, не дожидаясь сети.
   *
   * Он генерируется на устройстве, поэтому ссылку можно отдать (и положить в
   * буфер) сразу по нажатию кнопки, пока браузер ещё считает жест пользователя
   * действующим. Отправка данных идёт следом.
   */
  function ensureId(t) {
    if (!t.live || !t.live.id) startFresh(t);
    return t.live.id;
  }

  /**
   * Отправить текущее состояние турнира. Возвращает ссылку для зрителей и
   * признак `renewed` — трансляцию пришлось начать заново.
   *
   * Запись принадлежит анонимной учётке устройства: правила базы пускают только
   * её. Если учётка потерялась (очистили данные сайта, сменили устройство,
   * приватное окно), старую запись уже не обновить — заводим новую трансляцию,
   * а приложение говорит, что ссылка изменилась.
   */
  function publish(t) {
    if (!configured()) return Promise.reject(new Error('Трансляция не настроена'));
    if (!t.live || !t.live.id) startFresh(t);

    return auth().then(function (a) {
      var renewed = false;
      if (t.live.uid && t.live.uid !== a.uid) { startFresh(t); renewed = true; }
      t.live.uid = a.uid;

      return write(t, a)
        .catch(function (err) {
          // Запись занята другой учёткой — начинаем трансляцию заново.
          if (!/permission denied/i.test(err.message || '')) throw err;
          startFresh(t);
          t.live.uid = a.uid;
          renewed = true;
          return write(t, a);
        })
        .then(function () { return renewed; });
    }).then(function (renewed) {
      t.live.syncedAt = Date.now();
      return updateIndex(t).then(function () {
        return { id: t.live.id, url: viewUrl(t.live.id), renewed: renewed };
      });
    });
  }

  /** Обновить карточку турнира в списке клуба (если код задан). */
  function updateIndex(t) {
    return clubHash().then(function (hash) {
      if (!hash || !t.live || !t.live.id) return null;
      return auth().then(function (a) {
        return fetch(clubUrl(hash, t.live.id, a.idToken), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(indexEntry(t, a.uid))
        }).then(readJson);
      });
    }).catch(function () { return null; });   // список — не повод ронять публикацию
  }

  /** Убрать турнир из облака: и запись, и карточку в клубе. */
  function remove(t) {
    if (!configured() || !t.live || !t.live.id) return Promise.resolve();
    var id = t.live.id;
    return auth().then(function (a) {
      var jobs = [fetch(recordUrl(id, a.idToken), { method: 'DELETE' })];
      return clubHash().then(function (hash) {
        if (hash) jobs.push(fetch(clubUrl(hash, id, a.idToken), { method: 'DELETE' }));
        return Promise.all(jobs);
      });
    });
  }

  var pushTimer = null;
  var pending = null;

  /**
   * Досылать изменения, пока трансляция включена.
   * Копим правки полторы секунды: за ввод счёта прилетает несколько подряд.
   */
  function pushSoon(t, onDone) {
    if (!configured() || !t || !t.live || !t.live.id) return;
    pending = t;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      var target = pending;
      pending = null;
      publish(target)
        .then(function (res) { if (onDone) onDone(null, res); })
        .catch(function (err) { if (onDone) onDone(err); });
    }, PUSH_DELAY);
  }

  function stop(t) {
    clearTimeout(pushTimer);
    pending = null;
    if (t) delete t.live;
  }

  /* --- Просмотр ------------------------------------------------------------ */

  /**
   * Подписка зрителя. Realtime Database отдаёт изменения потоком SSE, поэтому
   * страница обновляется сама. Если поток недоступен — падаем на опрос.
   */
  function subscribe(id, handlers) {
    var url = recordUrl(id);
    var closed = false;
    var pollTimer = null;
    var source = null;

    function deliver(record) {
      if (closed) return;
      if (!record || !record.payload) { handlers.onMissing && handlers.onMissing(); return; }
      try {
        handlers.onData(App.Share.decode(record.payload), record.updatedAt || Date.now());
      } catch (e) {
        handlers.onError && handlers.onError(e);
      }
    }

    function startPolling() {
      if (closed || pollTimer) return;
      handlers.onMode && handlers.onMode('poll');
      var tick = function () {
        fetch(url, { cache: 'no-store' })
          .then(readJson)
          .then(deliver)
          .catch(function (e) { handlers.onError && handlers.onError(e); });
      };
      tick();
      pollTimer = setInterval(tick, 15000);
    }

    try {
      source = new EventSource(url);
      source.addEventListener('put', function (e) {
        var msg = JSON.parse(e.data);
        // корень пришёл целиком либо обновилось одно поле — нас интересует запись
        if (msg.path === '/') deliver(msg.data);
        else if (msg.data && msg.data.payload) deliver(msg.data);
        else fetch(url).then(readJson).then(deliver).catch(function () {});
      });
      source.addEventListener('patch', function () {
        fetch(url).then(readJson).then(deliver).catch(function () {});
      });
      source.addEventListener('open', function () { handlers.onMode && handlers.onMode('live'); });
      source.onerror = function () {
        if (closed) return;
        // поток отвалился (офлайн, прокси режет SSE) — переходим на опрос
        if (source.readyState === 2) { source.close(); source = null; startPolling(); }
      };
    } catch (e) {
      startPolling();
    }

    return function unsubscribe() {
      closed = true;
      if (source) source.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }

  /** Разовое чтение — для первого показа, пока поток не установился. */
  function fetchOnce(id) {
    return fetch(recordUrl(id), { cache: 'no-store' }).then(readJson);
  }

  /** Идентификатор трансляции из адреса, если страницу открыли по ссылке. */
  function idFromHash() {
    var m = (location.hash || '').match(/^#live=([A-Za-z0-9]+)$/);
    return m ? m[1] : null;
  }

  App.Live = {
    configured: configured,
    ensureId: ensureId,
    publish: publish,
    pushSoon: pushSoon,
    stop: stop,
    remove: remove,
    clubCode: clubCode,
    setClubCode: setClubCode,
    suggestClubCode: suggestClubCode,
    clubList: clubList,
    myUid: myUid,
    subscribe: subscribe,
    fetchOnce: fetchOnce,
    viewUrl: viewUrl,
    idFromHash: idFromHash
  };
})(window.App);
