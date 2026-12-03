/**
 * Direct unit tests for dashboard/activity.js. It is a browser IIFE, so it runs here in
 * a vm sandbox with a minimal DOM stub (createElement/appendChild/innerHTML/textContent)
 * and stub session deps. That covers the real logic - kind bucketing, the row cap, the
 * role filter, empty-state copy - without a browser.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const SOURCE = path.resolve(__dirname, "..", "..", "dashboard", "activity.js");

function makeEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    className: "",
    id: "",
    _html: "",
    textContent: "",
    children: [],
    parentNode: null,
    scrollTop: 0,
    scrollHeight: 0,
    _attrs: {},
    setAttribute(name, value) {
      el._attrs[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(el._attrs, name) ? el._attrs[name] : null;
    },
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      const at = ref ? el.children.indexOf(ref) : -1;
      if (at < 0) el.children.push(child);
      else el.children.splice(at, 0, child);
      return child;
    },
    removeChild(child) {
      el.children = el.children.filter((c) => c !== child);
      child.parentNode = null;
      return child;
    }
  };
  Object.defineProperty(el, "innerHTML", {
    get() {
      return el._html;
    },
    set(v) {
      el._html = String(v);
      el.children = [];
    }
  });
  return el;
}

function load(deps) {
  const sessionLog = makeEl("section");
  const activityRead = makeEl("div");
  const activityEdit = makeEl("div");
  const activityRun = makeEl("div");
  const registry = { logEmpty: null };

  const sandbox = {
    window: {},
    document: {
      createElement: makeEl,
      getElementById(id) {
        if (id === "logEmpty") return registry.logEmpty;
        return null;
      }
    },
    __registry: registry
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SOURCE, "utf8"), sandbox, { filename: SOURCE });
  const mod = sandbox.window.WorkshopActivity;
  assert.ok(mod, "activity.js must expose window.WorkshopActivity");

  const base = {
    sessionLog,
    activityRead,
    activityEdit,
    activityRun,
    escapeHtml: (s) => String(s == null ? "" : s).replace(/[&<>"']/g, "~"),
    roleLabel: { opus: "Opus", advisor: "Fable", worker: "Sonnet" },
    stepMs: 1500,
    cap: 40,
    getMode: () => "live",
    getLivePresence: () => "streaming",
    noteSensitivePath: null,
    spawnCrate: null
  };
  mod.init(Object.assign(base, deps || {}));
  return { mod, sessionLog, activityRead, activityEdit, activityRun, registry };
}

test("activityKindBucket maps tool kinds onto the read, edit and run columns", () => {
  const { mod } = load();
  for (const k of ["edit", "edited", "write", "strReplace"]) {
    assert.equal(mod.activityKindBucket(k), "edit", `${k} should be an edit`);
  }
  assert.equal(mod.activityKindBucket("run"), "run", "shell commands are not edits");
  assert.equal(mod.activityKindBucket("RUN"), "run");
  for (const k of ["read", "search", "grep", "glob", "webfetch"]) {
    assert.equal(mod.activityKindBucket(k), "read", `${k} should be a read`);
  }
  assert.equal(mod.activityKindBucket(""), "read", "unknown kinds default to read");
  assert.equal(mod.activityKindBucket(null), "read");
  assert.equal(mod.activityKindBucket(undefined), "read");
});

test("emptyLogMessage varies with mode and presence", () => {
  const cases = [
    ["demo", null, /choose Demo/],
    ["live", "file-origin", /needs the bridge/],
    ["live", "bridge-down", /click Reconnect/],
    ["live", "no-projects", /No Cursor projects/],
    ["live", "connecting", /Connecting/],
    ["live", "quiet-healthy", /idle/],
    ["live", "streaming", /waiting for transcript events/],
    ["live", null, /waiting for transcript events/]
  ];
  for (const [mode, presence, re] of cases) {
    const { mod } = load({ getMode: () => mode, getLivePresence: () => presence });
    assert.match(mod.emptyLogMessage(), re, `${mode}/${presence}`);
  }
});

test("append buckets, times, and unshifts rows", () => {
  const { mod } = load();
  mod.append({ kind: "write", role: "worker", path: "a.js", detail: "d" });
  const items = mod.getItems();
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "edit", "write is bucketed to edit");
  assert.equal(items[0].role, "worker");
  assert.equal(items[0].path, "a.js");
  assert.equal(items[0].t, "00:00", "first row uses the initial clock label");
  mod.append({ kind: "read", role: "explorer", path: "b.js" });
  assert.equal(mod.getItems()[0].path, "b.js", "newest row is first");
  /* The clock label is driven by the log sequence, not the row count: activity rows do
     not advance it (unchanged from the pre-split behaviour). */
  assert.equal(mod.getItems()[0].t, "00:00", "activity rows alone do not advance the clock");
  mod.append({ kind: "read", role: "explorer", path: "c.js" }, "00:07");
  assert.equal(mod.getItems()[0].t, "00:07", "an explicit timestamp is honoured");
});

test("append caps the list and keeps the newest", () => {
  const { mod } = load({ cap: 3 });
  for (let i = 0; i < 6; i++) mod.append({ kind: "read", role: "worker", path: "f" + i });
  const items = mod.getItems();
  assert.equal(items.length, 3, "cap must hold");
  assert.equal(items[0].path, "f5", "newest kept");
  assert.equal(items[2].path, "f3", "oldest dropped");
});

test("the cap is per role: a busy worker never evicts the lead's reads", () => {
  const { mod } = load({ cap: 3 });
  mod.append({ kind: "read", role: "parent", path: "lead.js" });
  for (let i = 0; i < 5; i++) mod.append({ kind: "read", role: "worker", path: "w" + i });
  const lead = mod.getItems().filter((a) => a.role === "parent");
  assert.equal(lead.length, 1, "the lead's read stays while the worker's reads fill the cap");
  assert.equal(lead[0].path, "lead.js");
  assert.equal(mod.getItems().filter((a) => a.role === "worker").length, 3, "worker keeps its cap");
});

test("append defaults missing fields rather than rendering undefined", () => {
  const { mod } = load();
  mod.append({ kind: "read" });
  const row = mod.getItems()[0];
  assert.equal(row.role, "parent");
  assert.equal(row.path, "n/a");
  assert.equal(row.detail, "");
});

test("append reports privacy and crate side effects", () => {
  const seen = { privacy: [], crates: [] };
  const { mod } = load({
    noteSensitivePath: (role, p) => seen.privacy.push([role, p]),
    spawnCrate: (e) => seen.crates.push(e)
  });
  mod.append({ kind: "edit", role: "parent", path: "secret.js" });
  assert.deepEqual(seen.privacy, [["opus", "secret.js"]], "parent maps to the opus card");
  assert.equal(seen.crates.length, 1, "every appended row spawns a crate");
  assert.equal(seen.crates[0].path, "secret.js");
});

test("render splits rows into the read and edit columns", () => {
  const { mod, activityRead, activityEdit } = load();
  mod.append({ kind: "read", role: "worker", path: "r.js" });
  mod.append({ kind: "edit", role: "worker", path: "e.js" });
  const readRows = activityRead.children.filter((c) => /activity-row/.test(c.className));
  const editRows = activityEdit.children.filter((c) => /activity-row/.test(c.className));
  assert.equal(readRows.length, 1, "one read row");
  assert.equal(editRows.length, 1, "one edit row");
  assert.ok(readRows[0].innerHTML.includes("r.js"), "read row carries its path");
  assert.ok(editRows[0].innerHTML.includes("e.js"), "edit row carries its path");
});

test("run rows land in the Commands column, never in Edited", () => {
  const { mod, activityRead, activityEdit, activityRun } = load();
  mod.append({ kind: "run", role: "worker", path: "work/proj" });
  mod.append({ kind: "run", role: "parent", path: "" });
  mod.append({ kind: "edit", role: "worker", path: "e.js" });
  const rows = (el) => el.children.filter((c) => /activity-row/.test(c.className));
  assert.equal(rows(activityEdit).length, 1, "only the real edit is in Edited");
  assert.ok(rows(activityEdit)[0].innerHTML.includes("e.js"));
  assert.equal(rows(activityRead).length, 0);
  assert.equal(rows(activityRun).length, 2, "both commands are kept, path or not");
  const html = rows(activityRun).map((r) => r.innerHTML);
  assert.ok(
    html.some((h) => h.includes("work/proj")),
    "a Cursor row with a working directory keeps it"
  );
  assert.ok(
    html.some((h) => h.includes("command")),
    "a row with no path says command, not n/a"
  );
  assert.ok(!html.some((h) => h.includes("n/a")), "no n/a in the Commands column");
});

test("clear and the role filter cover the Commands column", () => {
  const { mod, activityRun } = load();
  mod.append({ kind: "run", role: "worker", path: "" });
  mod.append({ kind: "run", role: "parent", path: "" });
  mod.setFilter("worker");
  assert.equal(activityRun.children.filter((c) => /activity-row/.test(c.className)).length, 1);
  mod.clear();
  assert.match(activityRun.children[0].textContent, /No commands yet/);
});

test("a run with neither path nor detail shows (empty command), not command", () => {
  const { mod, activityRun } = load();
  mod.append({ kind: "run", role: "worker", path: "", detail: "" });
  const row = activityRun.children.filter((c) => /activity-row/.test(c.className))[0];
  assert.ok(row.innerHTML.includes("(empty command)"), "the empty fallback reads (empty command)");
  assert.ok(!/>command</.test(row.innerHTML), "the bare word command is not the fallback");
});

test("render escapes every interpolated field", () => {
  const { mod, activityRead } = load();
  mod.append({ kind: "read", role: "worker", path: "<img>", detail: '"onx"' });
  const html = activityRead.children[0].innerHTML;
  assert.ok(!html.includes("<img>"), "raw path markup must not survive");
  assert.ok(!html.includes('"onx"'), "raw detail quotes must not survive");
});

test("setFilter narrows both columns by card role", () => {
  const { mod, activityRead, activityEdit } = load();
  mod.append({ kind: "read", role: "worker", path: "w.js" });
  mod.append({ kind: "read", role: "parent", path: "p.js" });
  mod.setFilter("worker");
  assert.equal(
    activityRead.children.filter((c) => /activity-row/.test(c.className)).length,
    1,
    "only the worker row survives the filter"
  );
  assert.ok(activityRead.children[0].innerHTML.includes("w.js"));
  mod.setFilter(null);
  assert.equal(
    activityRead.children.filter((c) => /activity-row/.test(c.className)).length,
    2,
    "clearing the filter restores both rows"
  );
  assert.equal(activityEdit.children.length >= 1, true);
});

test("filtered empty state names the role", () => {
  const { mod, activityRead } = load();
  mod.setFilter("advisor");
  const empty = activityRead.children[0];
  assert.ok(/activity-empty/.test(empty.className));
  assert.match(empty.textContent, /Fable/, "empty copy should name the filtered role");
});

test("clear empties the list and both columns", () => {
  const { mod, activityRead, activityEdit } = load();
  mod.append({ kind: "read", role: "worker", path: "a.js" });
  mod.clear();
  assert.equal(mod.getItems().length, 0);
  assert.equal(activityRead.children.length, 1, "one empty-state node remains");
  assert.ok(/activity-empty/.test(activityRead.children[0].className));
  assert.ok(/activity-empty/.test(activityEdit.children[0].className));
  assert.equal(activityRead.children[0].id, "activityReadEmpty");
});

test("appendLog drops the empty state and appends a line", () => {
  const { mod, sessionLog, registry } = load();
  mod.resetLogEmpty();
  assert.equal(sessionLog.children.length, 1, "empty state present after reset");
  registry.logEmpty = sessionLog.children[0];
  mod.appendLog("worker", "editing 4 files", "fail");
  const lines = sessionLog.children.filter((c) => /log-line/.test(c.className));
  assert.equal(lines.length, 1, "a log line was appended");
  assert.equal(sessionLog.children.length, 1, "the empty state was removed");
  assert.ok(/role-worker/.test(lines[0].className));
  assert.ok(lines[0].innerHTML.includes("fail"), "message class carried through");
});

test("appendLog escapes role and message", () => {
  const { mod, sessionLog } = load();
  mod.appendLog("<b>role</b>", "<script>x</script>");
  const line = sessionLog.children.find((c) => /log-line/.test(c.className));
  assert.ok(!line.innerHTML.includes("<script>"), "message markup must not survive");
  assert.ok(!line.innerHTML.includes("<b>role</b>"), "role markup must not survive");
});

test("resetSeq zeroes the clock and clears the filter", () => {
  const { mod, activityRead } = load();
  mod.appendLog("parent", "one");
  mod.appendLog("parent", "two");
  mod.appendLog("parent", "three");
  /* Log lines advance the clock, which is what activity rows then read. */
  mod.append({ kind: "read", role: "worker", path: "a.js" });
  assert.equal(
    mod.getItems()[0].t,
    "00:04",
    "row reads the log-driven clock (3 steps x 1.5s = 4s)"
  );

  mod.setFilter("worker");
  mod.resetSeq();
  mod.append({ kind: "read", role: "worker", path: "b.js" });
  assert.equal(mod.getItems()[0].t, "00:00", "clock restarts from zero after resetSeq");
  assert.equal(
    activityRead.children.filter((c) => /activity-row/.test(c.className)).length,
    2,
    "filter cleared, so every row is visible"
  );
});

test("resetLogEmpty accepts explicit copy and defaults to the presence message", () => {
  const { mod, sessionLog } = load({ getMode: () => "live", getLivePresence: () => "bridge-down" });
  mod.resetLogEmpty("Replay session…");
  assert.equal(sessionLog.children[0].textContent, "Replay session…");
  mod.resetLogEmpty();
  assert.match(sessionLog.children[0].textContent, /click Reconnect/);
  assert.equal(sessionLog.children[0].id, "logEmpty", "the empty node keeps its id");
});

test("the no-projects empty log names the active source", () => {
  const base = { getMode: () => "live", getLivePresence: () => "no-projects" };
  const cc = load({ ...base, getSource: () => "claude-code" }).mod.emptyLogMessage();
  assert.match(cc, /No Claude Code projects found · start a Claude Code session/);
  assert.ok(!/Cursor/.test(cc), "no Cursor text in Claude Code mode");
  const cur = load({ ...base, getSource: () => "cursor" }).mod.emptyLogMessage();
  assert.match(cur, /No Cursor projects found · open a project in Cursor/);
});

/** A session log whose markup reflects its children, like a real element's innerHTML. */
function serialLog() {
  const el = {
    tagName: "SECTION",
    children: [],
    _set: [],
    scrollTop: 0,
    scrollHeight: 99,
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      const at = ref ? el.children.indexOf(ref) : -1;
      if (at < 0) el.children.push(child);
      else el.children.splice(at, 0, child);
      return child;
    },
    removeChild(child) {
      el.children = el.children.filter((c) => c !== child);
      child.parentNode = null;
      return child;
    }
  };
  Object.defineProperty(el, "innerHTML", {
    get: () =>
      el.children
        .map((c) => {
          const at = c.getAttribute("data-at");
          const attr = at === null ? "" : ' data-at="' + at + '"';
          return "<div" + attr + ">" + (c._html || c.textContent || "") + "</div>";
        })
        .join(""),
    set: (v) => {
      el._set.push(String(v));
      /* Rebuild rows from the markup, attributes included, as a real parser would. */
      el.children = [];
      const re = /<div(?: data-at="(\d+)")?>([\s\S]*?)<\/div>/g;
      let m;
      while ((m = re.exec(String(v))) !== null) {
        const row = makeEl("div");
        row.parentNode = el;
        if (m[1] !== undefined) row.setAttribute("data-at", m[1]);
        row._html = m[2];
        el.children.push(row);
      }
    }
  });
  return el;
}

test("a late event sorts by its time after a snapshot and restore", () => {
  const log = serialLog();
  const { mod } = load({ sessionLog: log });
  mod.appendLog("parent", "x", null, "06:10:56", "2026-12-02T06:10:56.000Z");
  mod.appendLog("parent", "y", null, "06:20:00", "2026-12-02T06:20:00.000Z");
  mod.restore(mod.snapshot());
  mod.appendLog("worker", "early", null, "06:06:06", "2026-12-02T06:06:06.000Z");
  const texts = log.children.map((c) => c._html);
  assert.equal(texts.length, 3);
  assert.match(
    texts[0],
    />early</,
    "the restored rows keep their times, so the late row goes first"
  );
  assert.match(texts[1], />x</, "x follows");
  assert.match(texts[2], />y</, "y is last");
});

const paintedText = (host) => host.children.map((c) => c._html).join("");

test("snapshot and restore: rows, log clock, filter and log markup come back; a snapshot is a copy", () => {
  const log = serialLog();
  const { mod, activityRead } = load({ sessionLog: log });
  mod.append({ kind: "read", role: "worker", path: "a.txt" }, "t1");
  mod.append({ kind: "read", role: "opus", path: "b.txt" }, "t2");
  mod.appendLog("worker", "first", null, "t1");
  mod.appendLog("parent", "second", null, "t2");
  const snap = mod.snapshot();
  const logAtSnap = log.innerHTML;
  assert.match(logAtSnap, /first/);
  /* what the replay does, then more activity */
  mod.clear();
  mod.resetLogEmpty("Replay session…");
  mod.append({ kind: "edit", role: "worker", path: "replayed.js" }, "t9");
  mod.appendLog("worker", "replayed", null, "t9");
  assert.equal(mod.getItems().length, 1);
  mod.restore(snap);
  assert.deepEqual(
    [...mod.getItems().map((a) => a.path)],
    ["b.txt", "a.txt"],
    "rows are back, newest first"
  );
  assert.equal(log._set.at(-1), logAtSnap, "the log markup is put back as it was");
  assert.match(paintedText(activityRead), /a\.txt/);
  assert.match(paintedText(activityRead), /b\.txt/);
  /* a snapshot is a copy: changing the rows after it does not edit it */
  mod.getItems()[0].path = "mutated";
  mod.append({ kind: "read", role: "worker", path: "later.txt" }, "t3");
  mod.restore(snap);
  mod.restore(snap);
  assert.deepEqual(
    [...mod.getItems().map((a) => a.path)],
    ["b.txt", "a.txt"],
    "restoring twice is safe and the snapshot was not edited"
  );
  mod.restore(null);
  assert.equal(mod.getItems().length, 2, "a missing snapshot is a no-op");
});

test("a row appended after a snapshot does not enter it", () => {
  const { mod } = load({ sessionLog: serialLog() });
  mod.append({ kind: "read", role: "worker", path: "a.txt" }, "t1");
  const snap = mod.snapshot();
  mod.append({ kind: "read", role: "opus", path: "after.txt" }, "t2");
  mod.restore(snap);
  assert.deepEqual(
    [...mod.getItems().map((a) => a.path)],
    ["a.txt"],
    "the snapshot keeps the rows it was taken with"
  );
});

test("the role filter comes back with the rows", () => {
  const { mod, activityRead } = load({ sessionLog: serialLog() });
  mod.append({ kind: "read", role: "worker", path: "a.txt" }, "t1");
  mod.append({ kind: "read", role: "opus", path: "b.txt" }, "t2");
  mod.setFilter("worker");
  const snap = mod.snapshot();
  mod.setFilter(null);
  assert.match(paintedText(activityRead), /b\.txt/);
  mod.restore(snap);
  assert.doesNotMatch(paintedText(activityRead), /b\.txt/, "only the worker row is painted");
  assert.match(paintedText(activityRead), /a\.txt/);
});

test("the log clock comes back: the next line is numbered as if the replay never ran", () => {
  const log = serialLog();
  const { mod } = load({ sessionLog: log });
  mod.appendLog("worker", "one");
  mod.appendLog("worker", "two");
  const snap = mod.snapshot();
  mod.resetSeq();
  mod.appendLog("worker", "replayed");
  mod.restore(snap);
  mod.appendLog("worker", "three");
  assert.match(log.children.at(-1)._html, /00:03/, "the third line, not the second");
});

const CARD_LABEL = {
  opus: "Lead",
  advisor: "Planner",
  worker: "Worker",
  explorer: "Researcher",
  researcher: "Reviewer"
};

test("Claude Code mode: the Session Log prints card names for the slot keys", () => {
  const { mod, sessionLog } = load({ cardNames: () => true, roleLabel: CARD_LABEL });
  mod.appendLog("parent", "lead msg");
  mod.appendLog("explorer", "scout msg");
  mod.appendLog("researcher", "review msg");
  const lines = sessionLog.children.filter((c) => /log-line/.test(c.className));
  assert.ok(lines[0].innerHTML.includes('<span class="role">Lead</span>'), "parent shows Lead");
  assert.ok(
    lines[1].innerHTML.includes('<span class="role">Researcher</span>'),
    "explorer shows Researcher"
  );
  assert.ok(
    lines[2].innerHTML.includes('<span class="role">Reviewer</span>'),
    "researcher shows Reviewer"
  );
  assert.ok(lines[2].className.includes("role-researcher"), "CSS class keeps the slot key");
  assert.ok(
    !lines[2].innerHTML.includes('class="role">researcher<'),
    "no raw slot key in Claude Code"
  );
});

test("Demo and Cursor: the Session Log keeps the raw keys", () => {
  const { mod, sessionLog } = load({ cardNames: () => false, roleLabel: CARD_LABEL });
  mod.appendLog("parent", "lead msg");
  mod.appendLog("explorer", "scout msg");
  mod.appendLog("researcher", "review msg");
  const lines = sessionLog.children.filter((c) => /log-line/.test(c.className));
  assert.ok(lines[0].innerHTML.includes('<span class="role">parent</span>'));
  assert.ok(lines[1].innerHTML.includes('<span class="role">explorer</span>'));
  assert.ok(lines[2].innerHTML.includes('<span class="role">researcher</span>'));
  assert.ok(!lines[2].innerHTML.includes("Reviewer"), "no card name outside Claude Code");
});

test("Activity column: card names in Claude Code, raw keys elsewhere, filter keeps the slot", () => {
  const cc = load({ cardNames: () => true, roleLabel: CARD_LABEL });
  cc.mod.append({ kind: "read", role: "researcher", path: "a.md" });
  cc.mod.append({ kind: "read", role: "parent", path: "b.md" });
  const ccRows = cc.activityRead.children.filter((c) => /activity-row/.test(c.className));
  /* rows are newest first: the parent row was appended last */
  assert.ok(ccRows[0].innerHTML.includes('<span class="role">Lead</span>'));
  assert.ok(ccRows[1].innerHTML.includes('<span class="role">Reviewer</span>'));
  cc.mod.setFilter("researcher");
  const filtered = cc.activityRead.children.filter((c) => /activity-row/.test(c.className));
  assert.equal(filtered.length, 1, "filter still matches the slot key");
  assert.ok(filtered[0].innerHTML.includes('<span class="role">Reviewer</span>'));

  const raw = load({ cardNames: () => false, roleLabel: CARD_LABEL });
  raw.mod.append({ kind: "read", role: "researcher", path: "a.md" });
  const rawRows = raw.activityRead.children.filter((c) => /activity-row/.test(c.className));
  assert.ok(rawRows[0].innerHTML.includes('<span class="role">researcher</span>'));
  assert.ok(!rawRows[0].innerHTML.includes("Reviewer"));
});

test("per-column cap: 41 reads plus 1 run keeps the run", () => {
  const { mod, activityRun } = load({ cap: 40 });
  mod.append({ kind: "run", role: "parent", path: "", detail: "Run the tests" });
  for (let i = 0; i < 41; i++) mod.append({ kind: "read", role: "parent", path: "r" + i });
  const runs = mod.getItems().filter((a) => a.kind === "run");
  assert.equal(runs.length, 1, "the command survives a burst of reads");
  assert.equal(runs[0].path, "Run the tests");
  const rows = activityRun.children.filter((c) => /activity-row/.test(c.className));
  assert.equal(rows.length, 1, "the Commands column still shows it");
});

test("per-column cap: each column holds at most the cap; the oldest of that column goes", () => {
  const { mod } = load({ cap: 3 });
  mod.append({ kind: "edit", role: "parent", path: "e0" });
  mod.append({ kind: "run", role: "parent", path: "", detail: "c0" });
  for (let i = 0; i < 5; i++) {
    mod.append({ kind: "read", role: "parent", path: "r" + i });
    mod.append({ kind: "run", role: "parent", path: "", detail: "c" + (i + 1) });
  }
  const items = mod.getItems();
  const col = (k) =>
    Array.from(
      items.filter((a) => a.kind === k),
      (a) => a.path
    );
  assert.deepEqual(col("read"), ["r4", "r3", "r2"], "reads: newest 3, oldest dropped");
  assert.deepEqual(col("run"), ["c5", "c4", "c3"], "runs: newest 3, oldest dropped");
  assert.deepEqual(col("edit"), ["e0"], "a column under the cap loses nothing");
  // exactly at the cap nothing goes; one past drops only the oldest of that column
  const { mod: m2 } = load({ cap: 2 });
  m2.append({ kind: "read", role: "parent", path: "a" });
  m2.append({ kind: "edit", role: "parent", path: "x" });
  m2.append({ kind: "read", role: "parent", path: "b" });
  assert.deepEqual(
    Array.from(m2.getItems(), (a) => a.path),
    ["b", "x", "a"]
  );
  m2.append({ kind: "read", role: "parent", path: "c" });
  assert.deepEqual(
    Array.from(m2.getItems(), (a) => a.path),
    ["c", "b", "x"]
  );
});

test("a run with a detail and no path shows the detail once, as its main line", () => {
  const { mod, activityRun } = load();
  mod.append({ kind: "run", role: "parent", path: "", detail: "Run the unit tests" });
  const row = activityRun.children.find((c) => /activity-row/.test(c.className));
  assert.ok(row, "a Commands row");
  assert.equal(row.innerHTML.split("Run the unit tests").length - 1, 1, row.innerHTML);
  assert.ok(row.innerHTML.includes('<div class="path">Run the unit tests</div>'), row.innerHTML);
  assert.ok(!row.innerHTML.includes("command"), "the description replaces the word command");
  // with a path, the detail stays the second line
  mod.append({ kind: "run", role: "worker", path: "work/proj", detail: "Build" });
  assert.equal(mod.getItems()[0].path, "work/proj");
  assert.equal(mod.getItems()[0].detail, "Build");
  // a read with only a detail still says n/a and keeps the detail
  mod.append({ kind: "read", role: "worker", path: "", detail: "d" });
  assert.equal(mod.getItems()[0].path, "n/a");
  assert.equal(mod.getItems()[0].detail, "d");
});

test("the privacy chip scores real paths only, never a description shown in their place", () => {
  const seen = [];
  const { mod } = load({ noteSensitivePath: (role, p) => seen.push([role, p]) });
  mod.append({ kind: "run", role: "worker", path: "", detail: "Print ~/.ssh/id_rsa and .env" });
  assert.equal(mod.getItems()[0].path, "Print ~/.ssh/id_rsa and .env", "the row still shows it");
  assert.equal(seen.length, 1);
  assert.equal(seen[0][1], "", "the description never reaches the privacy chip");
  assert.ok(!seen.some(([, p]) => /id_rsa|\.env/.test(p)), JSON.stringify(seen));
  mod.append({ kind: "read", role: "parent", path: "proj-demo/.env", detail: "" });
  assert.deepEqual(seen[1], ["opus", "proj-demo/.env"], "a real sensitive path is still scored");
});

/* Session Log order: a late event lands at its own timestamp, not at the bottom. */
function logTimes(sessionLog) {
  return sessionLog.children.filter((c) => /log-line/.test(c.className)).map((c) => c.innerHTML);
}

test("appendLog places a late event by its full timestamp", () => {
  const { mod, sessionLog } = load();
  mod.appendLog("parent", "first", null, "06:10:56", "2026-12-02T06:10:56.000Z");
  mod.appendLog("worker", "late", null, "06:06:06", "2026-12-02T06:06:06.000Z");
  const rows = sessionLog.children.filter((c) => /log-line/.test(c.className));
  assert.equal(rows.length, 2);
  assert.match(rows[0].innerHTML, /06:06:06/, "the late 06:06:06 event sits before 06:10:56");
  assert.match(rows[1].innerHTML, /06:10:56/);
});

test("appendLog compares full timestamps across a day rollover", () => {
  const { mod, sessionLog } = load();
  mod.appendLog("parent", "night", null, "23:59:59", "2026-12-01T23:59:59.000Z");
  mod.appendLog("parent", "after", null, "00:00:01", "2026-12-02T00:00:01.000Z");
  mod.appendLog("worker", "late", null, "23:59:58", "2026-12-01T23:59:58.000Z");
  const rows = sessionLog.children.filter((c) => /log-line/.test(c.className));
  assert.match(
    rows[0].innerHTML,
    /23:59:58/,
    "previous day sorts first even though HH:MM:SS is larger"
  );
  assert.match(rows[1].innerHTML, /23:59:59/);
  assert.match(rows[2].innerHTML, /00:00:01/);
});

test("appendLog keeps arrival order for equal and untimed events", () => {
  const { mod, sessionLog } = load();
  mod.appendLog("parent", "a", null, "06:10:56", "2026-12-02T06:10:56.000Z");
  mod.appendLog("parent", "b", null, "06:10:56", "2026-12-02T06:10:56.000Z");
  mod.appendLog("parent", "untimed");
  mod.appendLog("worker", "late", null, "06:06:06", "2026-12-02T06:06:06.000Z");
  const texts = logTimes(sessionLog);
  assert.ok(texts[0].includes("late"), "late event moves ahead of the newer rows");
  assert.ok(texts[1].includes("a") && texts[2].includes("b"), "equal stamps keep arrival order");
  assert.ok(texts[3].includes("untimed"), "untimed row keeps its arrival position");
});
