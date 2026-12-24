/**
 * The one owner of the effort shown on the five cards and the HUD chip. Two stores, live and
 * replay, each a slot -> word map plus the slot that acted last. Live keeps the time of that
 * act, because the catch-up does not apply rows in time order. Pure: no DOM. app.js feeds it
 * and paints what view() returns. Loaded before app.js and exposed as window.WorkshopEffort.
 */
(function (global) {
  "use strict";

  var SLOTS = ["opus", "advisor", "worker", "explorer", "researcher"];
  var WORD_RE = /^[a-z]{1,12}$/;
  /* Lit bars of six. A valid word not listed here is shown as text with no bars. */
  var BARS = { low: 1, medium: 3, high: 4, xhigh: 5, max: 6 };
  var SAMPLES = {
    opus: "high",
    advisor: "high",
    worker: "medium",
    explorer: "low",
    researcher: "low"
  };
  var NONE = "–";

  function isSlot(slot) {
    return SLOTS.indexOf(slot) >= 0;
  }

  function validWord(word) {
    return typeof word === "string" && WORD_RE.test(word) ? word : "";
  }

  function emptyStore() {
    var words = {};
    SLOTS.forEach(function (slot) {
      words[slot] = "";
    });
    return { words: words, actor: null, actorAt: null };
  }

  /**
   * Moves who acted, unless that would go back in time. `at` is ms, or null for an untimed row,
   * which counts only until a timed one has; on a tie the later call wins. True when who changed.
   */
  function act(store, slot, at) {
    if (store.actorAt !== null && (at === null || at < store.actorAt)) return false;
    store.actorAt = at;
    if (store.actor === slot) return false;
    store.actor = slot;
    return true;
  }

  /** profiles: the RoleProfiles object; read on every view() so apply() takes effect. */
  function create(profiles) {
    var live = emptyStore();
    var replay = null;

    function current() {
      return replay || live;
    }

    function setLive(map) {
      if (!map || typeof map !== "object" || Array.isArray(map)) return;
      SLOTS.forEach(function (slot) {
        var own = Object.prototype.hasOwnProperty.call(map, slot);
        live.words[slot] = own ? validWord(map[slot]) : "";
      });
    }

    /**
     * One applied row. The row's effort is kept only for a replay: in Live the bridge's map is
     * the single source, so a late backlog row cannot put an old value back. Returns true only
     * when a word or who acted changed, so the page repaints only then.
     */
    function noteRow(ev, cardRole, isReplay) {
      if (!ev || ev.source === "bridge" || !isSlot(cardRole)) return false;
      var store = replay && isReplay ? replay : live;
      var word = validWord(ev.effort);
      var changed = false;
      if (store === replay && word && store.words[cardRole] !== word) {
        store.words[cardRole] = word;
        changed = true;
      }
      if (ev.actor === "none") return changed;
      var actor = ev.actor === "parent" ? "opus" : cardRole;
      /* A replay follows applied order: its store never gets a time. */
      var ms = store === live && ev.untimed !== true ? Date.parse(ev.iso) : NaN;
      return act(store, actor, isNaN(ms) ? null : ms) || changed;
    }

    /** hello's `acted`: who acted last by the bridge's count. Always the Live store. */
    function setActed(acted) {
      if (!acted || typeof acted !== "object" || !isSlot(acted.slot)) return;
      var at = acted.at;
      if (at !== null && !(typeof at === "number" && isFinite(at))) return;
      act(live, acted.slot, at);
    }

    function beginReplay() {
      if (!replay) replay = emptyStore();
    }

    function endReplay() {
      replay = null;
    }

    function clearView() {
      if (replay) replay = emptyStore();
      else {
        live.actor = null;
        live.actorAt = null;
      }
    }

    function clearLive() {
      live = emptyStore();
    }

    function noteActor(slot) {
      if (!isSlot(slot)) return;
      current().actor = slot;
      current().actorAt = null;
    }

    function nameOf(slot) {
      var table = profiles || global.RoleProfiles;
      return (table && table.label(slot)) || slot;
    }

    function entry(kind, slot) {
      var word = "";
      if (kind === "demo") word = slot ? SAMPLES[slot] : "";
      else if (kind === "claude") word = slot ? current().words[slot] : "";
      var bars = Object.prototype.hasOwnProperty.call(BARS, word) ? BARS[word] : 0;
      var text = word || NONE;
      var who = slot ? nameOf(slot) : "";
      var detail;
      if (kind === "demo") {
        detail = slot
          ? "A sample level for " + who + " in the Demo, not a measurement."
          : "The Demo shows sample levels, not measurements.";
      } else if (kind !== "claude") {
        detail = "Cursor transcripts do not record an effort.";
      } else if (word) {
        detail = "The newest effort recorded in the transcript for " + who + ".";
      } else {
        detail = slot
          ? "No effort recorded yet for " + who + "."
          : "No effort recorded yet: no agent has acted.";
      }
      return {
        text: text,
        bars: bars,
        level: bars ? word : "",
        tip: (who ? who + " effort" : "Effort") + " · " + text,
        detail: detail
      };
    }

    /** kind: "claude", "demo", or "cursor" (also any other value). */
    function view(kind) {
      var cards = {};
      SLOTS.forEach(function (slot) {
        cards[slot] = entry(kind, slot);
      });
      return { cards: cards, chip: entry(kind, current().actor) };
    }

    return {
      setLive: setLive,
      setActed: setActed,
      noteRow: noteRow,
      beginReplay: beginReplay,
      endReplay: endReplay,
      clearView: clearView,
      clearLive: clearLive,
      noteActor: noteActor,
      view: view
    };
  }

  global.WorkshopEffort = { create: create };
})(typeof window !== "undefined" ? window : globalThis);
