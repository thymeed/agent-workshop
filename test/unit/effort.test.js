/**
 * Unit tests for dashboard/effort.js (the effort state), AgentCards.setEffort (one card's
 * paint) and the card markup. Browser scripts run in vm sandboxes: no browser, no DOM.
 */
"use strict";

const fs = require("node:fs");
const { actedAfter, eventFromRow } = require("../../lib/claude-code-wire");
const Parser = require("../../lib/claude-code-parse");
const L = require("../helpers/claude-lines");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

const SLOTS = ["opus", "advisor", "worker", "explorer", "researcher"];
const NONE = "–";

function load() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for (const f of ["role-profiles.js", "effort.js"]) {
    vm.runInContext(read("dashboard", f), sandbox, { filename: f });
  }
  const w = sandbox.window;
  const e = w.WorkshopEffort.create(w.RoleProfiles);
  /* Copied into this realm before deep compares. */
  const view = (kind) => JSON.parse(JSON.stringify(e.view(kind || "claude")));
  const words = (kind) => {
    const v = view(kind);
    return SLOTS.map((s) => v.cards[s].text);
  };
  return { e, view, words, profiles: w.RoleProfiles };
}

const all = (word) => Object.fromEntries(SLOTS.map((s) => [s, word]));
const dashes = SLOTS.map(() => NONE);

test("each known word lights its bars, an unknown valid word shows with none", () => {
  const t = load();
  const table = { low: 1, medium: 3, high: 4, xhigh: 5, max: 6 };
  for (const [word, bars] of Object.entries(table)) {
    t.e.setLive({ opus: word });
    const c = t.view().cards.opus;
    assert.deepEqual([c.text, c.bars, c.level], [word, bars, word]);
  }
  for (const word of ["turbo", "constructor", "abcdefghijkl", "a"]) {
    t.e.setLive({ opus: word });
    const c = t.view().cards.opus;
    assert.deepEqual([c.text, c.bars, c.level], [word, 0, ""]);
  }
});

test("a malformed value is unknown", () => {
  const t = load();
  const bad = [
    3,
    null,
    {},
    ["high"],
    "",
    "Medium",
    "abcdefghijklm",
    "<b>high</b>",
    "high\n",
    "hi\u200bgh",
    "x".repeat(100000)
  ];
  for (const value of bad) {
    t.e.setLive(all("high"));
    t.e.setLive({ opus: value });
    const c = t.view().cards.opus;
    assert.deepEqual([c.text, c.bars, c.level], [NONE, 0, ""], String(value).slice(0, 20));
  }
});

test("only the five slots and own properties are read; prototype keys change nothing", () => {
  const t = load();
  t.e.setLive(Object.create({ opus: "high" }));
  assert.deepEqual(t.words(), dashes);
  t.e.setLive(JSON.parse('{"__proto__":"max","constructor":"max","opus":"low"}'));
  assert.deepEqual(t.words(), ["low", NONE, NONE, NONE, NONE]);
  assert.deepEqual(Object.keys(t.view().cards), SLOTS);
  t.e.beginReplay();
  for (const key of ["__proto__", "constructor", "nobody"]) {
    t.e.noteRow({ effort: "max" }, key, true);
    t.e.noteRow({ effort: "max", actor: "parent" }, key, true);
    t.e.noteActor(key);
  }
  assert.deepEqual(t.words(), dashes);
  assert.equal(t.view().chip.tip, "Effort · " + NONE);
  assert.equal({}.effort, undefined);
});

test("setLive replaces the map, and a non-object argument changes nothing", () => {
  const t = load();
  t.e.setLive(all("high"));
  for (const bad of [undefined, null, "low", 4, ["low"]]) t.e.setLive(bad);
  assert.deepEqual(t.words(), Array(5).fill("high"));
  t.e.setLive({ opus: "", worker: "low" });
  assert.deepEqual(t.words(), [NONE, NONE, "low", NONE, NONE]);
});

test("a live row's effort leaves the map alone, a replay row's effort is shown", () => {
  const t = load();
  t.e.setLive({ worker: "low" });
  t.e.noteRow({ effort: "max" }, "worker", false);
  t.e.noteRow({ effort: "max" }, "worker", true);
  assert.equal(t.view().cards.worker.text, "low");
  t.e.beginReplay();
  assert.deepEqual(t.words(), dashes);
  t.e.noteRow({ effort: "max" }, "worker", true);
  assert.equal(t.view().cards.worker.text, "max");
  assert.equal(t.view().chip.text, "max");
  t.e.noteRow({ effort: "Bad" }, "worker", true);
  t.e.noteRow({}, "worker", true);
  assert.equal(t.view().cards.worker.text, "max", "a row without a valid effort keeps it");
  t.e.noteRow({ effort: "high" }, "advisor", false);
  assert.equal(t.view().cards.advisor.text, NONE, "a live row is not a replay row");
  t.e.endReplay();
  assert.equal(t.view().cards.worker.text, "low");
});

test("who acted: prompt, spawned and bridge rows do not count, parent is the Lead", () => {
  const t = load();
  t.e.setLive({ opus: "high", worker: "low" });
  const chip = () => t.view().chip.text;
  assert.equal(chip(), NONE);
  t.e.noteRow({}, "worker", false);
  assert.equal(chip(), "low", "a finish row points at the subagent");
  t.e.noteRow({ actor: "none" }, "opus", false);
  t.e.noteRow({ source: "bridge" }, "opus", false);
  t.e.noteRow(null, "opus", false);
  assert.equal(chip(), "low");
  t.e.noteRow({ actor: "parent" }, "worker", false);
  assert.equal(chip(), "high");
});

test("noteRow is true only when a word or who acted changed", () => {
  const t = load();
  const note = (ev, role, isReplay) => t.e.noteRow(ev, role, isReplay);
  assert.equal(note({}, "worker", false), true);
  assert.equal(note({ effort: "max" }, "worker", false), false, "a live word is not stored");
  assert.equal(note({ actor: "parent" }, "worker", false), true);
  assert.equal(note({ actor: "none" }, "worker", false), false);
  assert.equal(note({ source: "bridge" }, "worker", false), false);
  assert.equal(note(null, "worker", false), false);
  assert.equal(note({}, "nobody", false), false);
  t.e.beginReplay();
  assert.equal(note({ effort: "low" }, "worker", true), true);
  assert.equal(note({ effort: "low" }, "worker", true), false);
  assert.equal(note({ effort: "high" }, "worker", true), true, "the word alone changed");
  assert.equal(note({ effort: "max", actor: "none" }, "worker", true), true, "no actor, new word");
  assert.equal(note({ effort: "max", actor: "none" }, "worker", true), false);
  assert.equal(note({}, "advisor", true), true, "who acted alone changed");
});

test("an actor with no known effort shows a dash, not the previous agent's word", () => {
  const t = load();
  t.e.setLive({ opus: "high" });
  t.e.noteActor("opus");
  assert.equal(t.view().chip.text, "high");
  t.e.noteActor("advisor");
  assert.equal(t.view().chip.text, NONE);
  assert.equal(t.view().chip.bars, 0);
});

test("setLive during a replay shows only after endReplay; begin and end are repeatable", () => {
  const t = load();
  t.e.setLive({ opus: "low" });
  t.e.noteActor("opus");
  t.e.beginReplay();
  t.e.noteRow({ effort: "high" }, "opus", true);
  t.e.beginReplay();
  t.e.setLive({ opus: "max" });
  assert.equal(t.view().cards.opus.text, "high", "a second begin keeps the replay store");
  assert.equal(t.view().chip.text, "high");
  t.e.endReplay();
  t.e.endReplay();
  assert.equal(t.view().cards.opus.text, "max");
  assert.equal(t.view().chip.text, "max");
});

test("clearView empties the replay store, or only the last actor when Live", () => {
  const t = load();
  t.e.setLive({ opus: "low" });
  t.e.noteActor("opus");
  t.e.beginReplay();
  t.e.noteRow({ effort: "high" }, "opus", true);
  t.e.clearView();
  assert.deepEqual(t.words(), dashes, "scrub back drops the replayed values");
  assert.equal(t.view().chip.text, NONE);
  t.e.endReplay();
  assert.equal(t.view().chip.text, "low", "the Live actor was kept");
  t.e.clearView();
  assert.equal(t.view().chip.text, NONE);
  assert.equal(t.view().cards.opus.text, "low");
});

test("clearLive empties the map and the last actor", () => {
  const t = load();
  t.e.setLive(all("high"));
  t.e.noteActor("worker");
  t.e.clearLive();
  assert.deepEqual(t.words(), dashes);
  t.e.setLive(all("high"));
  assert.equal(t.view().chip.text, NONE);
});

test("demo shows sample levels, cursor shows dashes, both say so", () => {
  const t = load();
  t.e.setLive(all("max"));
  assert.deepEqual(t.words("demo"), ["high", "high", "medium", "low", "low"]);
  assert.equal(t.view("demo").chip.text, NONE, "before Play");
  assert.match(t.view("demo").chip.detail, /sample/);
  t.e.noteActor("worker");
  const chip = t.view("demo").chip;
  assert.deepEqual([chip.text, chip.bars], ["medium", 3]);
  assert.match(chip.detail, /sample.*not a measurement/);
  assert.match(t.view("demo").cards.opus.detail, /sample/);
  for (const kind of ["cursor", "other"]) {
    assert.deepEqual(t.words(kind), dashes);
    assert.equal(t.view(kind).chip.text, NONE);
    assert.match(t.view(kind).chip.detail, /do not record/);
    assert.match(t.view(kind).cards.opus.detail, /do not record/);
  }
});

test("tooltips name the agent from the profile that is active at the call", () => {
  const t = load();
  t.e.setLive({ opus: "high" });
  assert.equal(t.view().cards.opus.tip, "Opus effort · high");
  t.profiles.apply("claude-code");
  const cards = t.view().cards;
  assert.equal(cards.opus.tip, "Lead effort · high");
  assert.match(cards.opus.detail, /newest effort recorded in the transcript for Lead/);
  assert.match(cards.advisor.detail, /No effort recorded yet for Planner/);
});

function el(kids = {}) {
  const attrs = {};
  return {
    attrs,
    textContent: "",
    querySelector: (sel) => kids[sel] || null,
    querySelectorAll: () => [],
    setAttribute: (k, v) => (attrs[k] = String(v)),
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k) => k in attrs,
    removeAttribute: (k) => delete attrs[k]
  };
}

test("setEffort paints one card, and refreshRoleTips leaves its tooltip as painted", () => {
  const word = el();
  const bars = el();
  const box = el({ ".effort-word": word, ".effort-bars": bars });
  const card = el({ ".effort": box });
  /* Cards init needs a real DOM, so the sandbox exposes the card table for the stub. */
  const src = read("dashboard", "cards.js").replace(
    "var cards = {};",
    "var cards = (global.stubCards = {});"
  );
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(read("dashboard", "safe-html.js"), sandbox);
  vm.runInContext(read("dashboard", "role-profiles.js"), sandbox);
  vm.runInContext(src, sandbox);
  sandbox.window.document = { getElementById: () => null };
  sandbox.document = sandbox.window.document;
  sandbox.window.stubCards.opus = card;
  const Cards = sandbox.window.AgentCards;
  Cards.setEffort("opus", { text: "<i>", level: "", tip: "T", detail: "D" });
  assert.equal(word.textContent, "<i>", "written as text");
  assert.equal(bars.attrs["data-level"], "");
  Cards.setEffort("opus", { text: "max", level: "max", tip: "Lead · max", detail: "Seen." });
  Cards.refreshRoleTips();
  assert.equal(word.textContent, "max");
  assert.equal(bars.attrs["data-level"], "max");
  assert.deepEqual(box.attrs, { "data-tip": "Lead · max", "data-tip-detail": "Seen." });
  Cards.setEffort("nobody", { text: "low" });
  Cards.setEffort("opus");
  assert.equal(word.textContent, "max");
});

test("the markup has the sample levels, one word element per card and a dash chip", () => {
  const html = read("model-routing-dashboard.html");
  const words = [...html.matchAll(/<span class="effort-word">([a-z]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(words, ["high", "high", "medium", "low", "low"]);
  assert.match(html, /<strong id="hudEffort">–<\/strong>/);
  assert.ok(html.indexOf("dashboard/effort.js") > 0);
  assert.ok(html.indexOf("dashboard/effort.js") < html.indexOf("dashboard/app.js"));
});

test("each card's static effort tooltip and word equal what the Demo view paints", () => {
  const t = load();
  const cards = t.view("demo").cards;
  const html = read("model-routing-dashboard.html").replace(/\r\n/g, "\n");
  const found = [
    ...html.matchAll(
      /class="effort"\s+data-tip="([^"]*)"\s+data-tip-detail="([^"]*)"[\s\S]*?data-level="(\w+)"[\s\S]*?class="effort-word">(\w+)</g
    )
  ].map((m) => m.slice(1));
  assert.deepEqual(
    found,
    SLOTS.map((s) => [cards[s].tip, cards[s].detail, cards[s].level, cards[s].text])
  );
});

test("the stylesheet lights bars for the five known words only", () => {
  const css = read("dashboard", "styles.css");
  const levels = [...css.matchAll(/\.effort-bars\[data-level="(\w+)"\]/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(levels)].sort(), ["high", "low", "max", "medium", "xhigh"]);
});

const iso = (min) => `2026-01-01T00:${String(min).padStart(2, "0")}:00.000Z`;
/** The Lead at "high", the Worker at "low": the chip's word says who acted. */
function actorStore() {
  const t = load();
  t.e.setLive({ opus: "high", worker: "low" });
  const note = (slot, at, replayed) =>
    t.e.noteRow(
      { actor: slot === "opus" ? "parent" : undefined, iso: at },
      slot,
      Boolean(replayed)
    );
  return { t, note, chip: () => t.view().chip.text };
}

test("actor time: an older child row does not take the chip from a newer parent row", () => {
  const { note, chip } = actorStore();
  note("opus", iso(10));
  assert.equal(note("worker", iso(5), true), false);
  assert.equal(chip(), "high");
  note("worker", iso(11));
  assert.equal(chip(), "low");
});

test("actor time: a later row of the same actor moves the remembered time", () => {
  const { note, chip } = actorStore();
  note("opus", iso(1));
  note("opus", iso(10));
  note("worker", iso(5));
  assert.equal(chip(), "high");
});

test("actor time: on equal times the later-applied row wins", () => {
  const { note, chip } = actorStore();
  note("opus", iso(10));
  note("worker", iso(10));
  assert.equal(chip(), "low");
});

/* [name, times applied in turn (null: untimed), index of the one that must stand] */
const ORDER = [
  ["untimed after nothing", [null], 0],
  ["untimed after untimed wins", [null, null], 1],
  ["untimed after timed is ignored", [10, null], 0],
  ["timed after untimed wins", [null, 1], 1],
  ["equal times: the later one wins", [10, 10], 1],
  ["an older time never wins", [10, 5], 0]
];
const WHO = ["opus", "worker"];

test("actor time: page and bridge apply the same order rule to timed and untimed rows", () => {
  for (const [name, times, stands] of ORDER) {
    const { t, chip } = actorStore();
    let acted = null;
    times.forEach((sec, i) => {
      /* An untimed row carries a now-like iso, newer than every timed one. */
      const row = sec === null ? { iso: iso(59), untimed: true } : { iso: iso(sec) };
      const actor = i === 0 ? "parent" : undefined;
      t.e.noteRow({ ...row, actor }, WHO[i], false);
      acted = actedAfter(acted, { ...row, actor, role: WHO[i] });
    });
    assert.equal(chip(), stands ? "low" : "high", name);
    assert.equal(acted.slot, WHO[stands], name);
    assert.equal(acted.at, times[stands] === null ? null : Date.parse(iso(times[stands])), name);
  }
});

test("actor time: a row with a missing or bad iso counts as untimed on page and bridge", () => {
  for (const bad of [undefined, "", "not a time"]) {
    const { note, chip } = actorStore();
    note("opus", iso(10));
    note("worker", bad);
    assert.equal(chip(), "high", String(bad));
    const acted = actedAfter({ slot: "opus", at: 1 }, { role: "worker", iso: bad });
    assert.deepEqual(acted, { slot: "opus", at: 1 }, String(bad));
  }
});

test("actedAfter: none and bridge events never count, parent is opus, unknown roles are ignored", () => {
  const prev = { slot: "worker", at: 1 };
  for (const ev of [
    { actor: "none", role: "parent" },
    { source: "bridge", role: "parent" },
    { role: "__proto__" }
  ]) {
    assert.equal(actedAfter(prev, { ...ev, iso: iso(10) }), prev, JSON.stringify(ev));
  }
  for (const ev of [{ actor: "parent", role: "worker" }, { role: "parent" }]) {
    assert.equal(actedAfter(prev, { ...ev, iso: iso(10) }).slot, "opus", JSON.stringify(ev));
  }
});

test("setActed: a valid value moves the chip by time, a bad one is ignored", () => {
  const { t, note, chip } = actorStore();
  note("opus", iso(10));
  const later = Date.parse(iso(20));
  for (const bad of [
    undefined,
    null,
    [],
    "worker",
    { slot: "nobody", at: later },
    { slot: "__proto__", at: later },
    { slot: "worker" },
    { slot: "worker", at: NaN },
    { slot: "worker", at: Infinity },
    { slot: "worker", at: String(later) }
  ]) {
    t.e.setActed(bad);
    assert.equal(chip(), "high", JSON.stringify(bad));
  }
  t.e.setActed({ slot: "worker", at: null });
  assert.equal(chip(), "high", "untimed after timed");
  t.e.setActed({ slot: "worker", at: later });
  assert.equal(chip(), "low");
  note("opus", iso(19));
  assert.equal(chip(), "low", "the time from setActed is remembered");
});

test("setActed during a replay changes only the Live values shown after it ends", () => {
  const { t, chip } = actorStore();
  t.e.beginReplay();
  t.e.noteRow({ effort: "max", actor: "parent", iso: iso(1) }, "opus", true);
  t.e.setActed({ slot: "worker", at: Date.parse(iso(2)) });
  assert.equal(chip(), "max");
  t.e.endReplay();
  assert.equal(chip(), "low");
});

test("actor time: the replay store still follows an older row", () => {
  const { t, chip } = actorStore();
  t.e.beginReplay();
  t.e.noteRow({ effort: "max", actor: "parent", iso: iso(10) }, "opus", true);
  t.e.noteRow({ effort: "medium", iso: iso(5) }, "worker", true);
  assert.equal(chip(), "medium");
});

test("actor time: clearView, clearLive and noteActor forget the remembered time", () => {
  for (const clear of ["clearView", "clearLive", "noteActor"]) {
    const { t, note, chip } = actorStore();
    note("opus", iso(10));
    if (clear === "noteActor") t.e.noteActor("opus");
    else t.e[clear]();
    if (clear === "clearLive") t.e.setLive({ opus: "high", worker: "low" });
    note("worker", iso(5));
    assert.equal(chip(), "low", clear);
  }
});

test("parser and wire: only a row without a usable time of its own is marked untimed", () => {
  const read = L.assistant([L.toolUse("toolu_u", "Read", { file_path: "a.txt" })]);
  const events = (timestamp) =>
    Parser.parseLine({ ...JSON.parse(read), timestamp }, Parser.createState()).map(eventFromRow);
  for (const [timestamp, untimed] of [
    ["2026-01-01T00:00:00.000Z", false],
    [undefined, true],
    ["not a time", true]
  ]) {
    const rows = events(timestamp);
    assert.ok(rows.length, "rows for " + timestamp);
    for (const ev of rows) assert.equal(ev.untimed, untimed || undefined, String(timestamp));
  }
  const ts = "2026-01-01T00:00:00.000Z";
  assert.equal(eventFromRow({ ts, untimed: true }).untimed, true);
  for (const row of [{ ts, untimed: "yes" }, { ts }]) {
    assert.ok(!("untimed" in eventFromRow(row)), JSON.stringify(row));
  }
  for (const row of [{}, { ts: "not a time" }]) {
    assert.equal(eventFromRow(row).untimed, true, JSON.stringify(row));
  }
});
