/**
 * lib/claude-code-day.js: today's tokens and subagents over all sessions of one project folder.
 * Times are built from the local midnight of a fixed "now", so no time zone matters.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { dayTotals } = require("../../lib/claude-code-day");
const { mkTmp, rmTmp } = require("../helpers/tmp");

const NOW = new Date(2026, 5, 15, 12, 0, 0).getTime();
const MIDNIGHT = new Date(2026, 5, 15).getTime();
const NEXT = new Date(2026, 5, 16).getTime();
const HOUR = 3600 * 1000;
const EARLY = MIDNIGHT + HOUR;
const YESTERDAY = MIDNIGHT - HOUR;

const dirs = [];
test.after(() => dirs.forEach(rmTmp));
function project() {
  const dir = mkTmp("day-proj-demo-");
  dirs.push(dir);
  return dir;
}

/** One assistant line; t = null leaves the timestamp out. */
function say(id, t, usage, text) {
  return JSON.stringify({
    type: "assistant",
    ...(t === null ? {} : { timestamp: new Date(t).toISOString() }),
    message: {
      id,
      model: "claude-opus-5-5",
      content: [{ type: "text", text: text || "ok" }],
      usage: {
        input_tokens: usage[0],
        output_tokens: usage[1],
        cache_read_input_tokens: usage[2] || 0,
        cache_creation_input_tokens: usage[3] || 0
      }
    }
  });
}

function plant(file, lines, mtimeMs = NOW) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join("\n") + "\n");
  fs.utimesSync(file, mtimeMs / 1000, mtimeMs / 1000);
  return fs.statSync(file).size;
}
const session = (dir, name, lines, mtimeMs) =>
  plant(path.join(dir, name + ".jsonl"), lines, mtimeMs);
const child = (dir, name, agent, lines) =>
  plant(path.join(dir, name, "subagents", "agent-" + agent + ".jsonl"), lines);
const run = (dir, caps) => dayTotals(dir, { now: () => NOW, caps });
const total = (tokens, subagents, reasons = []) => ({
  day: "2026-06-15",
  tokens,
  subagents,
  partial: reasons.length > 0,
  reasons
});

test("empty folder: zero, not partial", () => {
  assert.deepStrictEqual(run(project()), total(0, 0));
});

test("two sessions today add all four parts; an old mtime is not read", () => {
  const dir = project();
  session(dir, "a", [say("m1", EARLY, [1, 2, 3, 4])]);
  session(dir, "b", [say("m2", EARLY, [100, 200])]);
  session(dir, "old", [say("m3", EARLY, [5000, 5000])], MIDNIGHT - 1000);
  assert.deepStrictEqual(run(dir), total(310, 0));
});

test("day edges: midnight counts, the next midnight does not; mtime exactly midnight is read", () => {
  const dir = project();
  session(
    dir,
    "a",
    [
      say("m1", MIDNIGHT - 1, [1, 0]),
      say("m2", MIDNIGHT, [10, 0]),
      say("m3", NEXT - 1, [100, 0]),
      say("m4", NEXT, [1000, 0])
    ],
    MIDNIGHT
  );
  assert.deepStrictEqual(run(dir), total(110, 0));
});

test("repeated lines count once; across midnight only today's growth counts", () => {
  const dir = project();
  session(dir, "a", [
    say("cross", YESTERDAY, [100, 10]),
    say("cross", EARLY, [100, 50]),
    say("m1", EARLY, [7, 3]),
    say("m1", EARLY, [7, 3]),
    say("m1", null, [7, 8])
  ]);
  /* cross: 40 grown today; m1: 10, then 5 grown on a line with no time of its own */
  assert.deepStrictEqual(run(dir), total(55, 0));
});

test("a line with no timestamp takes the previous row's time", () => {
  const dir = project();
  session(dir, "a", [say("m1", YESTERDAY, [1, 0]), say("m2", null, [500, 0])]);
  assert.deepStrictEqual(run(dir), total(0, 0));
});

test("a line copied into a second session counts once", () => {
  const dir = project();
  session(dir, "a", [say("m1", EARLY, [10, 5])]);
  session(dir, "b", [say("m1", EARLY, [10, 5])]);
  assert.deepStrictEqual(run(dir), total(15, 0));
});

test("subagents: started today counts, started yesterday adds only today's tokens", () => {
  const dir = project();
  session(dir, "a", [say("p", EARLY, [1, 0])]);
  child(dir, "a", "new", [say("c1", EARLY, [10, 0])]);
  child(dir, "a", "old", [say("c2", YESTERDAY, [1000, 0]), say("c3", EARLY, [100, 0])]);
  assert.deepStrictEqual(run(dir), total(111, 1));
});

test("a child whose first line is too long for the start read uses its first row", () => {
  const dir = project();
  session(dir, "a", [say("p", EARLY, [1, 0])]);
  child(dir, "a", "long", [say("c1", EARLY, [10, 0], "x".repeat(70 * 1024))]);
  assert.deepStrictEqual(run(dir), total(11, 1));
});

test("session cap: exact limit is whole, one past it drops the oldest", () => {
  const dir = project();
  session(dir, "a", [say("m1", EARLY, [1, 0])], NOW - 2000);
  session(dir, "b", [say("m2", EARLY, [10, 0])], NOW - 1000);
  assert.deepStrictEqual(run(dir, { maxSessions: 2 }), total(11, 0));
  session(dir, "c", [say("m3", EARLY, [100, 0])], NOW);
  assert.deepStrictEqual(run(dir, { maxSessions: 2 }), total(110, 0, ["too-many-sessions"]));
});

test("default session cap is 50, not the History list's 20", () => {
  const dir = project();
  for (let i = 0; i < 50; i += 1) session(dir, "s" + i, [say("m" + i, EARLY, [1, 0])]);
  assert.deepStrictEqual(run(dir), total(50, 0));
  session(dir, "s50", [say("m50", EARLY, [1, 0])], NOW - 1000);
  assert.deepStrictEqual(run(dir), total(50, 0, ["too-many-sessions"]));
});

test("per-session byte cap covers parent and children", () => {
  const dir = project();
  const a = session(dir, "a", [say("p", EARLY, [1, 0])]);
  const c = child(dir, "a", "x", [say("c1", EARLY, [10, 0])]);
  assert.deepStrictEqual(run(dir, { maxSessionBytes: a + c }), total(11, 1));
  const cut = run(dir, { maxSessionBytes: a + c - 5 });
  assert.deepStrictEqual([cut.tokens, cut.partial, cut.reasons], [1, true, ["size-cap"]]);
});

test("total byte cap spans sessions", () => {
  const dir = project();
  const a = session(dir, "a", [say("m1", EARLY, [1, 0])], NOW);
  const b = session(dir, "b", [say("m2", EARLY, [10, 0])], NOW - 1000);
  assert.deepStrictEqual(run(dir, { maxTotalBytes: a + b }), total(11, 0));
  assert.deepStrictEqual(run(dir, { maxTotalBytes: a }), total(1, 0, ["size-cap"]));
});

test("a line longer than one read chunk is skipped and reported", () => {
  const dir = project();
  session(dir, "a", [
    say("big", EARLY, [999, 0], "x".repeat(300 * 1024)),
    say("m1", EARLY, [5, 0])
  ]);
  assert.deepStrictEqual(run(dir), total(5, 0, ["size-cap"]));
});

test("children cap", () => {
  const dir = project();
  session(dir, "a", [say("p", EARLY, [1, 0])]);
  child(dir, "a", "1", [say("c1", EARLY, [10, 0])]);
  assert.deepStrictEqual(run(dir, { maxChildren: 1 }), total(11, 1));
  child(dir, "a", "2", [say("c2", EARLY, [100, 0])]);
  assert.deepStrictEqual(run(dir, { maxChildren: 1 }), total(11, 1, ["listing-cut"]));
});

test("an unreadable session file is reported, the others are counted", (t) => {
  const dir = project();
  session(dir, "a", [say("m1", EARLY, [1, 0])]);
  session(dir, "locked", [say("m2", EARLY, [10, 0])]);
  const open = fs.openSync;
  t.mock.method(fs, "openSync", (p, ...rest) => {
    if (String(p).endsWith("locked.jsonl"))
      throw Object.assign(new Error("no"), { code: "EACCES" });
    return open(p, ...rest);
  });
  assert.deepStrictEqual(run(dir), total(1, 0, ["unreadable-file"]));
});

test("an unreadable subagents folder or child file is reported", (t) => {
  const dir = project();
  session(dir, "a", [say("p", EARLY, [1, 0])]);
  child(dir, "a", "x", [say("c1", EARLY, [10, 0])]);
  const denied = () => {
    throw Object.assign(new Error("no"), { code: "EACCES" });
  };
  const lstat = fs.lstatSync;
  const m = t.mock.method(fs, "lstatSync", (p, ...rest) =>
    String(p).endsWith("agent-x.jsonl") ? denied() : lstat(p, ...rest)
  );
  assert.deepStrictEqual(run(dir), total(1, 0, ["unreadable-file"]));
  m.mock.restore();
  const readdir = fs.readdirSync;
  t.mock.method(fs, "readdirSync", (p, ...rest) =>
    String(p).endsWith("subagents") ? denied() : readdir(p, ...rest)
  );
  assert.deepStrictEqual(run(dir), total(1, 0, ["unreadable-file"]));
});

test("a missing project folder is project-unreadable", () => {
  assert.deepStrictEqual(run(path.join(project(), "gone")), total(0, 0, ["project-unreadable"]));
});

test("a cut folder listing is listing-cut; an unreadable session entry is reported", (t) => {
  const dir = project();
  session(dir, "a", [say("m1", EARLY, [1, 0])]);
  const readdir = fs.readdirSync;
  const many = Array.from({ length: 100000 }, (_, i) => "z" + i + ".txt");
  const m = t.mock.method(fs, "readdirSync", (p, ...rest) => [
    ...readdir(p, ...rest),
    ...many.map((n) => n.replace(".txt", ".jsonl"))
  ]);
  const cut = run(dir);
  assert.deepStrictEqual([cut.partial, cut.reasons], [true, ["listing-cut"]]);
  m.mock.restore();
  const lstat = fs.lstatSync;
  t.mock.method(fs, "lstatSync", (p, ...rest) => {
    if (String(p).endsWith("a.jsonl")) throw Object.assign(new Error("no"), { code: "EACCES" });
    return lstat(p, ...rest);
  });
  assert.deepStrictEqual(run(dir), total(0, 0, ["unreadable-file"]));
});

test("a child written today is counted although its parent file is from yesterday", () => {
  const dir = project();
  session(dir, "a", [say("m1", YESTERDAY, [1000, 1000])], MIDNIGHT - 1000);
  child(dir, "a", "late", [say("m2", EARLY, [10, 5])]);
  assert.deepStrictEqual(run(dir), total(15, 1));
});
