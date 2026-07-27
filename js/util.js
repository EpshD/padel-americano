/* Мелкие утилиты: DOM, случайность (детерминированная), формат, тосты. */
window.App = window.App || {};
(function (App) {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ESC[c]; });
  }

  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

  function uid() {
    return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }

  /** Детерминированный ГПСЧ: одно и то же зерно → одно и то же расписание. */
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), 1 | t);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rng) {
    var r = rng || Math.random;
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function range(n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push(i);
    return out;
  }

  var dateFmt = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
  var timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
  function fmtDate(ts) { return dateFmt.format(new Date(ts)); }
  function fmtDateTime(ts) { return dateFmt.format(new Date(ts)) + ', ' + timeFmt.format(new Date(ts)); }

  /** Русская форма множественного числа: plural(5, 'игрок', 'игрока', 'игроков'). */
  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
    return many;
  }

  function signed(n) { return (n > 0 ? '+' : '') + n; }

  var toastTimer = null;
  function toast(message, kind) {
    var root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = '<div class="toast toast--' + (kind || 'info') + '">' + esc(message) + '</div>';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { root.innerHTML = ''; }, 2600);
  }

  function haptic(pattern) {
    if (navigator.vibrate) { try { navigator.vibrate(pattern || 10); } catch (e) { /* не критично */ } }
  }

  App.U = {
    $: $, $$: $$, esc: esc, clamp: clamp, uid: uid,
    mulberry32: mulberry32, shuffle: shuffle, range: range,
    fmtDate: fmtDate, fmtDateTime: fmtDateTime, plural: plural, signed: signed,
    toast: toast, haptic: haptic
  };
})(window.App);
