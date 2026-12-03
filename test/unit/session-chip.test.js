/**
 * Unit tests for dashboard/session-chip.js: the HUD text for the attached Claude Code session
 * (waiting, live with started and last row times, a late older row, a reset, a History replay,
 * and the hidden states for Demo, Cursor and a bridge that is down).
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const SOURCE = path.resolve(__dirname, "..", "..", "dashboard", "session-chip.js");
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(SOURCE, "utf8"), sandbox, { filename: SOURCE });
const C = sandbox.window.WorkshopSessionChip;

const ON = { claudeSource: true, connected: true, replayStart: null };
/* Local times, so the expected HH:MM does not depend on the machine's zone. */
const at = (h, m) => new Date(2026, 11, 3, h, m, 0).toISOString();
/* The helper runs in a vm context, so copy its result into this realm before deep compares. */
const view = (s, o) => {
  const r = C.view(s, o);
  return { show: r.show, text: r.text };
};
const hm = (h, m) => C.hhmm(new Date(2026, 11, 3, h, m, 0).getTime());
const note = (s, iso, source) => C.noteRow(s, { iso, source });

test("connected with no row yet says it waits for the first reply", () => {
  const s = C.create();
  assert.deepEqual(view(s, ON), { show: true, text: "New session · waiting for first reply" });
});

test("first row sets started and last row to the same time", () => {
  const s = note(C.create(), at(14, 2));
  assert.equal(view(s, ON).text, "Live · started 14:02 · last row 14:02");
});

test("later rows move last row forward and keep started", () => {
  const s = C.create();
  note(s, at(14, 2));
  note(s, at(14, 5));
  assert.equal(view(s, ON).text, "Live · started 14:02 · last row 14:05");
});

test("a late older row does not move last row backwards or started forwards", () => {
  const s = C.create();
  note(s, at(14, 5));
  note(s, at(14, 1));
  assert.equal(view(s, ON).text, "Live · started 14:01 · last row 14:05");
  note(s, at(14, 3));
  assert.equal(view(s, ON).text, "Live · started 14:01 · last row 14:05");
});

test("a reset drops the previous session's times and waits again", () => {
  const s = C.create();
  note(s, at(14, 2));
  C.reset(s);
  assert.equal(view(s, ON).text, "New session · waiting for first reply");
  note(s, at(15, 0));
  assert.equal(view(s, ON).text, "Live · started 15:00 · last row 15:00");
});

test("the bridge's own status line does not end the wait or move the times", () => {
  const s = C.create();
  note(s, at(15, 0), "bridge");
  assert.equal(view(s, ON).text, "New session · waiting for first reply");
  note(s, at(14, 2), "session");
  note(s, at(15, 0), "bridge");
  assert.equal(view(s, ON).text, "Live · started 14:02 · last row 14:02");
});

test("bad or missing row times are ignored", () => {
  const s = C.create();
  note(s, "not a date");
  note(s, undefined);
  assert.equal(view(s, ON).text, "New session · waiting for first reply");
});

test("a History replay shows the session's start time, whatever the live state", () => {
  const s = C.create();
  note(s, at(14, 2));
  const replayStart = new Date(2026, 11, 2, 9, 7, 0).getTime();
  assert.deepEqual(view(s, Object.assign({}, ON, { replayStart })), {
    show: true,
    text: "Replay · 09:07"
  });
});

test("Leaving replay (replayStart null) restores the live text", () => {
  const s = C.create();
  note(s, at(14, 2));
  const replaying = view(s, Object.assign({}, ON, { replayStart: 0 }));
  assert.equal(replaying.text.startsWith("Replay · "), true);
  assert.equal(view(s, ON).text, "Live · started 14:02 · last row 14:02");
});

test("hidden for Demo, Cursor, and a bridge that is down", () => {
  const s = C.create();
  note(s, at(14, 2));
  assert.deepEqual(view(s, { claudeSource: false, connected: true, replayStart: null }), {
    show: false,
    text: ""
  });
  assert.deepEqual(view(s, { claudeSource: true, connected: false, replayStart: null }), {
    show: false,
    text: ""
  });
  assert.equal(view(s, { claudeSource: false, connected: true, replayStart: 0 }).show, false);
});

test("hhmm pads single digits", () => {
  assert.equal(hm(9, 5), "09:05");
});
