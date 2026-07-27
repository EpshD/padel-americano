/* =============================================================================
   Хранилище турниров: localStorage + запасной вариант в памяти
   (приватный режим Safari умеет запрещать запись).
   Формат: { v, tournaments: { id: tournament }, activeId }
   ============================================================================= */
window.App = window.App || {};
(function (App) {
  'use strict';

  var KEY = 'padel_americano_v1';
  var THEME_KEY = 'padel_americano_theme';
  var memory = null;         // используется, если localStorage недоступен
  var persistent = true;

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { persistent = false; return null; }
  }
  function safeSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { persistent = false; return false; }
  }

  function blank() { return { v: 1, tournaments: {}, activeId: null }; }

  function readAll() {
    if (memory) return memory;
    var raw = safeGet(KEY);
    var db = blank();
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.tournaments) db = parsed;
      } catch (e) { /* повреждённые данные — начинаем с чистого листа */ }
    }
    memory = db;
    return db;
  }

  function writeAll(db) {
    memory = db;
    safeSet(KEY, JSON.stringify(db));
  }

  function list() {
    var db = readAll();
    return Object.keys(db.tournaments)
      .map(function (id) { return db.tournaments[id]; })
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
  }

  function get(id) {
    var db = readAll();
    return db.tournaments[id] || null;
  }

  function save(t) {
    var db = readAll();
    t.updatedAt = Date.now();
    db.tournaments[t.id] = t;
    db.activeId = t.id;
    writeAll(db);
    return t;
  }

  function remove(id) {
    var db = readAll();
    delete db.tournaments[id];
    if (db.activeId === id) db.activeId = null;
    writeAll(db);
  }

  function setActive(id) {
    var db = readAll();
    db.activeId = id;
    writeAll(db);
  }

  function getActive() {
    var db = readAll();
    return db.activeId ? db.tournaments[db.activeId] || null : null;
  }

  function getTheme() { return safeGet(THEME_KEY); }
  function setTheme(name) { safeSet(THEME_KEY, name); }

  /** false — данные живут только до перезагрузки страницы. */
  function isPersistent() { readAll(); return persistent; }

  App.Store = {
    list: list, get: get, save: save, remove: remove,
    setActive: setActive, getActive: getActive,
    getTheme: getTheme, setTheme: setTheme,
    isPersistent: isPersistent
  };
})(window.App);
