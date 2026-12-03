/**
 * Keeps the Daily bench on the bridge's day total (GET /api/claude/today) while the page is Live on
 * Claude Code: all of today's sessions of the selected project, not just what this window received.
 * Until the first total arrives, and after leaving, the bench shows this window's own figures.
 * test/unit/claude-day.test.js.
 */
(function () {
  "use strict";

  /** A live row asks for a new total after this long (the rows in between share the request). */
  var AFTER_ROW_MS = 15000;
  /** Also asked on its own this often, for other sessions of the project and for midnight. */
  var EVERY_MS = 60000;

  /**
   * @param {{cards: () => any, fetchTotal: () => Promise<any>, active: () => boolean,
   *   projectId: () => (string|null), setTimeout?: Function, clearTimeout?: Function}} d
   *   fetchTotal resolves to the response body, or null when the bridge refused.
   */
  function create(d) {
    var later = d.setTimeout || window.setTimeout.bind(window);
    var cancel = d.clearTimeout || window.clearTimeout.bind(window);
    var key = "";
    var seq = 0;
    var rowTimer = null;
    var tickTimer = null;

    function stopTimers() {
      if (rowTimer !== null) cancel(rowTimer);
      if (tickTimer !== null) cancel(tickTimer);
      rowTimer = null;
      tickTimer = null;
    }

    function tick() {
      if (tickTimer !== null) cancel(tickTimer);
      tickTimer = later(function () {
        tickTimer = null;
        sync();
      }, EVERY_MS);
    }

    function refresh() {
      var mine = ++seq;
      var asked = key;
      return d.fetchTotal().then(
        function (body) {
          /* a late answer (another project, left Live) or one for another project is dropped */
          if (mine !== seq || asked !== key) return;
          if (!body || !body.ok || body.projectId !== asked) return;
          var cards = d.cards();
          if (!cards || typeof cards.setDayTotal !== "function") return;
          cards.setDayTotalMode(true);
          cards.setDayTotal(body);
        },
        function () {
          /* the bridge is away: keep what is shown, the next tick asks again */
        }
      );
    }

    /** Call when the mode, source or project may have changed, and on (re)connect. */
    function sync() {
      var next = d.active() ? String(d.projectId() || "") : "";
      if (next !== key) {
        stopTimers();
        seq++;
        key = next;
        var cards = d.cards();
        if (cards && typeof cards.setDayTotalMode === "function") cards.setDayTotalMode(false);
      }
      if (!key) return Promise.resolve();
      tick();
      return refresh();
    }

    /** A live (not catch-up, not History replay) row was applied. */
    function liveRow() {
      if (!key || rowTimer !== null) return;
      rowTimer = later(function () {
        rowTimer = null;
        refresh();
      }, AFTER_ROW_MS);
    }

    return { sync: sync, liveRow: liveRow };
  }

  window.ClaudeDay = { create: create, AFTER_ROW_MS: AFTER_ROW_MS, EVERY_MS: EVERY_MS };
})();
