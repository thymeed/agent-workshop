/**
 * HUD chip that says which Claude Code session the view is attached to: live (started and
 * last row times), waiting for a first reply after a connect or reset, or a History replay of an
 * older session. Pure: no DOM. app.js feeds it row times and reads the text back. Loaded before
 * app.js and exposed as window.WorkshopSessionChip.
 */
(function (global) {
  "use strict";

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  /** Local HH:MM, the same clock the Session Log shows. */
  function hhmm(ms) {
    var d = new Date(ms);
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  /** A fresh attachment: no rows yet. */
  function create() {
    return { started: null, last: null };
  }

  /** A reset (new session) drops the previous session's times. */
  function reset(state) {
    state.started = null;
    state.last = null;
    return state;
  }

  /**
   * One applied row ({ iso, source }). Earliest row sets started; a late older row never moves last
   * back. The bridge's own status lines are not session rows: they carry the time they were sent.
   */
  function noteRow(state, row) {
    var iso = row && row.source !== "bridge" ? row.iso : null;
    var t = typeof iso === "string" ? Date.parse(iso) : NaN;
    if (!isFinite(t)) return state;
    if (state.started === null || t < state.started) state.started = t;
    if (state.last === null || t > state.last) state.last = t;
    return state;
  }

  /**
   * The chip for the current view. opts: claudeSource (Claude Code tree), connected (bridge up),
   * replayStart (ms of a History replay's session start, or null when Live).
   * Returns { show, text }; hidden for Demo, Cursor, or a bridge that is down.
   */
  function view(state, opts) {
    opts = opts || {};
    if (!opts.claudeSource || !opts.connected) return { show: false, text: "" };
    if (opts.replayStart !== null && opts.replayStart !== undefined) {
      return { show: true, text: "Replay · " + hhmm(opts.replayStart) };
    }
    if (state.started === null) {
      return { show: true, text: "New session · waiting for first reply" };
    }
    return {
      show: true,
      text: "Live · started " + hhmm(state.started) + " · last row " + hhmm(state.last)
    };
  }

  global.WorkshopSessionChip = {
    create: create,
    reset: reset,
    noteRow: noteRow,
    view: view,
    hhmm: hhmm
  };
})(typeof window !== "undefined" ? window : globalThis);
