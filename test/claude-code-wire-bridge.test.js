/**
 * Claude Code session rows through the REAL bridge: a planted project is selected, its
 * transcript rows reach /api/events and the SSE stream, the replay never alerts, a live finish
 * does, a newer session clears and replays, the Cursor event log is never touched, and every
 * body stays free of the planted paths and prompt text. Everything lives under the worktree's
 * gitignored .scratch/ (never system temp); discovery runs on a fake home with platform
 * "linux", so wsl.exe and the real home are never touched.
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const assert = require("assert");
const http = require("http");
const fs = require("fs");
const net = require("net");
const path = require("path");
const { mkTmp, rmTmp, rmTmpAll, runCleanup } = require("./helpers/tmp");
const { buildForbidden } = require("./helpers/privacy-patterns");
const L = require("./helpers/claude-lines");

const PLANTED = "zqplanted";
const PROMPT = "zqprompttoken";
const SCRATCH = mkTmp("wire-bridge-");
const HOME = path.join(SCRATCH, "home");
const CURSOR_ROOT = path.join(SCRATCH, "cursor-projects");
const LOG_DIR = path.join(SCRATCH, "app-data");
const PROJECT_DIR = path.join(HOME, ".claude", "projects", "enc-a");
const HEADERS = {
  "Content-Type": "application/json",
  "Sec-Fetch-Site": "same-origin",
  "X-Cursor-Bridge": "1"
};
const jsonEsc = (s) => JSON.stringify(s).slice(1, -1);
const FORBIDDEN = buildForbidden(
  [PLANTED, PROMPT, HOME, SCRATCH, jsonEsc(HOME), jsonEsc(SCRATCH), "/home/"].filter(Boolean)
);
const DRIVE_PATH = /[A-Za-z]:(\\|\/)/;
const OTHER_DIR = path.join(HOME, ".claude", "projects", "enc-b");
const EMPTY_HOME = path.join(SCRATCH, "empty-home");
const SECRET_FILE = "/home/" + PLANTED + "/proj-demo/zqsecretfile.js";
const SESSION_2 = "99999999-8888-4777-8666-555555555555";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on("error", reject);
  });
}

function request(port, opts) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: opts.method || "GET",
        path: opts.path,
        headers: opts.headers || {}
      },
      (res) => {
        let data = "";
        res.on("data", (d) => (data += d));
        res.on("end", () => resolve({ status: res.statusCode, body: data }));
      }
    );
    req.setTimeout(5000, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

/** Every body and stream chunk seen in Claude Code mode, checked for paths at the end. */
const seen = [];
const get = async (port, p) => {
  const res = await request(port, { path: p });
  seen.push({ label: "GET " + p, text: res.body });
  return { status: res.status, json: res.body ? JSON.parse(res.body) : null };
};
const post = async (port, p, body) => {
  const res = await request(port, {
    method: "POST",
    path: p,
    headers: HEADERS,
    body: JSON.stringify(body)
  });
  seen.push({ label: "POST " + p, text: res.body });
  return { status: res.status, json: res.body ? JSON.parse(res.body) : null };
};

function openStream(port) {
  let text = "";
  const req = http.get({ host: "127.0.0.1", port, path: "/api/stream" });
  req.on("response", (res) => res.on("data", (d) => (text += d)));
  req.on("error", () => {});
  return { text: () => text, close: () => req.destroy() };
}

async function waitFor(fn, what, ms) {
  const deadline = Date.now() + (ms || 15000);
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error("timed out waiting for " + what);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const events = async (port) => (await get(port, "/api/events")).json.events;
const alertsOf = async (port) => (await get(port, "/api/alerts")).json.alerts;
const logSnapshot = () =>
  fs
    .readdirSync(LOG_DIR)
    .filter((f) => f !== "label-salt.bin")
    .sort()
    .map((f) => f + ":" + fs.readFileSync(path.join(LOG_DIR, f), "utf8"))
    .join("|");

/** Parent session: discovery line, a Read of a planted path, a done Explore child (the replay). */
function firstSession() {
  const lines = [
    JSON.stringify({ type: "user", cwd: "/home/" + PLANTED + "/proj-demo", sessionId: L.SESSION }),
    L.userTurn("please do " + PROMPT),
    L.assistant([L.toolUse("toolu_r", "Read", { file_path: SECRET_FILE })], {
      usage: { input_tokens: 100, output_tokens: 50 },
      effort: "high"
    }),
    L.assistant([L.agentCall("toolu_1", "Explore", "haiku", { prompt: PROMPT })]),
    L.agentResult("toolu_1", "agent1"),
    L.notification("toolu_1", "agent1", "completed")
  ];
  // enough extra lines that the first catch-up needs several capped polls
  const filler = "x".repeat(200);
  for (let i = 0; i < 9000; i++) {
    lines.splice(
      2,
      0,
      L.assistant([{ type: "text", text: filler }], {
        id: "fill_" + i,
        usage: { input_tokens: 1, output_tokens: 1 }
      })
    );
  }
  return lines.join("\n") + "\n";
}

const efforts = (opus) => ({ opus, advisor: "", worker: "", explorer: "", researcher: "" });
const helloLine = (text) => /event: hello\ndata: (.*)\n/.exec(text)[1];

const ACT_HOME = path.join(SCRATCH, "act-home");
const T0 = Date.parse("2026-02-01T10:00:00.000Z");

/** The line with its own time (T0 + sec), or with none when sec is null. */
function timed(line, sec, extra) {
  const o = { ...JSON.parse(line), ...extra };
  if (sec === null) delete o.timestamp;
  else o.timestamp = new Date(T0 + sec * 1000).toISOString();
  return JSON.stringify(o);
}

/** A session whose one worker has `reads` rows at childSec; the Lead's rows are at leadSec. */
function actedSession(dir, name, leadSec, childSec, reads) {
  const agentId = name + "agent";
  const file = path.join(dir, name + ".jsonl");
  fs.mkdirSync(path.join(dir, name, "subagents"), { recursive: true });
  const read = (id) => L.assistant([L.toolUse(id, "Read", { file_path: "a.txt" })]);
  const side = { isSidechain: true, agentId };
  const child = path.join(dir, name, "subagents", "agent-" + agentId + ".jsonl");
  const rows = [];
  for (let i = 0; i < reads; i++) rows.push(timed(read(name + "c" + i), childSec, side));
  fs.writeFileSync(child, rows.join("\n") + "\n");
  fs.writeFileSync(
    child.replace(/jsonl$/, "meta.json"),
    JSON.stringify({ agentType: "worker", toolUseId: "toolu_" + name })
  );
  fs.writeFileSync(
    file,
    [
      timed(JSON.stringify({ type: "user", cwd: "/srv/" + path.basename(dir) }), leadSec),
      timed(L.assistant([L.agentCall("toolu_" + name, "worker", "sonnet")]), leadSec),
      timed(L.agentResult("toolu_" + name, agentId), leadSec),
      timed(read(name + "p"), leadSec)
    ].join("\n") + "\n"
  );
  return file;
}

/** The hello a stream gets when it connects now. */
async function helloNow(port) {
  const stream = openStream(port);
  await waitFor(() => /event: hello\ndata: .*\n/.test(stream.text()), "a hello");
  const body = JSON.parse(helloLine(stream.text()));
  stream.close();
  return body;
}

/** hello.acted: who acted last by time, whatever order the files were read in. */
async function actedChecks(startBridge, stopBridge) {
  const dir = path.join(ACT_HOME, ".claude", "projects", "proj-acted");
  const quiet = path.join(ACT_HOME, ".claude", "projects", "proj-quiet");
  fs.mkdirSync(quiet, { recursive: true });
  const quietFile = path.join(quiet, "quiet.jsonl");
  fs.writeFileSync(quietFile, JSON.stringify({ type: "user", cwd: "/srv/proj-quiet" }) + "\n");
  const stamp = (file, offset) => {
    const t = new Date(Date.now() + offset * 1000);
    fs.utimesSync(file, t, t);
  };
  stamp(quietFile, -3600);
  // the Lead's newest row is read first, then more child rows than the event ring holds
  stamp(actedSession(dir, "aaa", 100, 50, 450), -600);
  const port = await getFreePort();
  await startBridge({
    port,
    quiet: true,
    projectsRoot: CURSOR_ROOT,
    eventLogDir: LOG_DIR,
    reuseExisting: false,
    claudeCode: { platform: "linux", homedir: ACT_HOME }
  });
  const caughtUp = (name, n) =>
    waitFor(
      async () =>
        (await events(port)).filter((e) => e.activity && e.agentId === name + "agent").length >= n,
      "the child rows of " + name
    );
  await caughtUp("aaa", 390);
  assert.ok(!(await events(port)).some((e) => e.activity && !e.agentId), "the Lead's row is gone");
  assert.deepStrictEqual((await helloNow(port)).acted, { slot: "opus", at: T0 + 100000 });

  // a newer session: untimed Lead lines, then older timed worker lines
  stamp(actedSession(dir, "bbb", null, 10, 3), 60);
  await caughtUp("bbb", 3);
  assert.deepStrictEqual((await helloNow(port)).acted, { slot: "worker", at: T0 + 10000 });

  // a newer session in which nobody acted: nothing carries over
  const empty = path.join(dir, "ccc.jsonl");
  fs.writeFileSync(empty, JSON.stringify({ type: "user", cwd: "/srv/proj-acted" }) + "\n");
  stamp(empty, 120);
  await waitFor(
    async () => (await get(port, "/api/status")).json.ingest.sessions === 3,
    "the empty session"
  );
  assert.strictEqual((await helloNow(port)).acted, null, "a new session keeps who acted");

  // a project switch forgets it too
  const list = (await get(port, "/api/projects")).json.projects;
  const select = async (label) =>
    post(port, "/api/select", { id: list.find((p) => p.label === label).id });
  actedSession(dir, "ddd", 100, 50, 1);
  stamp(path.join(dir, "ddd.jsonl"), 180);
  await caughtUp("ddd", 1);
  assert.strictEqual((await helloNow(port)).acted.slot, "opus");
  assert.strictEqual((await select("proj-quiet")).status, 200);
  assert.strictEqual((await helloNow(port)).acted, null, "a project switch keeps who acted");

  // so does a source switch, and Cursor's hello has no such key
  assert.strictEqual((await select("proj-acted")).status, 200);
  await caughtUp("ddd", 1);
  assert.strictEqual((await post(port, "/api/source", { source: "cursor" })).status, 200);
  assert.ok(!("acted" in (await helloNow(port))), "no acted key on Cursor");
  await stopBridge();
}

// reported as they happen; any of them fails the run at the end of main()
const cleanupErrors = [];

async function main() {
  fs.mkdirSync(PROJECT_DIR, { recursive: true });
  fs.mkdirSync(CURSOR_ROOT, { recursive: true });
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const session1 = path.join(PROJECT_DIR, L.SESSION + ".jsonl");
  const first = firstSession();
  assert.ok(
    Buffer.byteLength(first) > 2 * 256 * 1024,
    "the first session needs several capped polls"
  );
  fs.writeFileSync(session1, first);
  // a second project for the switch below, older, so the auto-select still takes the first
  fs.mkdirSync(OTHER_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OTHER_DIR, L.SESSION + ".jsonl"),
    [
      JSON.stringify({ type: "user", cwd: "/home/" + PLANTED + "/proj-other" }),
      L.assistant([{ type: "text", text: "x" }], { model: "claude-sonnet-5-6", effort: "low" })
    ].join("\n") + "\n"
  );
  const old = new Date(Date.now() - 3600000);
  fs.utimesSync(path.join(OTHER_DIR, L.SESSION + ".jsonl"), old, old);

  const { startBridge, stopBridge } = require("../live-bridge.js");
  const toasts = [];
  const port = await getFreePort();
  await startBridge({
    port,
    quiet: true,
    projectsRoot: CURSOR_ROOT,
    // a named Cursor folder starts Cursor; the switch below then moves to Claude Code, which
    // auto-selects the newest project (the first one here); the explicit select below repeats it
    dir: path.join(CURSOR_ROOT, "cur-x", "agent-transcripts"),
    eventLogDir: LOG_DIR,
    reuseExisting: false,
    onAgentAlert: (a) => toasts.push(a),
    claudeCode: { platform: "linux", homedir: HOME }
  });
  try {
    const logBefore = logSnapshot();
    const stream = openStream(port);
    await waitFor(() => stream.text().includes("event: hello"), "hello");

    assert.strictEqual((await post(port, "/api/source", { source: "claude-code" })).status, 200);
    const projects = (await get(port, "/api/projects")).json.projects;
    const proj = projects.find((p) => p.label === "proj-demo");
    assert.ok(proj, "the planted project is listed");

    // ---- select: the whole session replays, nothing alerts or toasts ----
    assert.strictEqual((await post(port, "/api/select", { id: proj.id })).status, 200);
    await waitFor(
      async () => (await events(port)).some((e) => e.type === "done"),
      "the replayed done row",
      6000 // about a dozen capped polls: one scan must run them back to back, not one per tick
    );
    const evs = await events(port);
    const done = evs.find((e) => e.type === "done");
    assert.strictEqual(done.agentId, "agent1");
    assert.strictEqual(done.toolUseId, "toolu_1");
    assert.strictEqual(done.statusKnown, true);
    assert.strictEqual(done.subagentTokens, 1234);
    assert.strictEqual(done.toolUses, 7);
    assert.strictEqual(done.durationMs, 4500);
    assert.strictEqual(done.role, "explorer", "Explore on haiku is the explorer slot");
    const read = evs.find((e) => e.activity && e.activity.kind === "read");
    assert.ok(read, "the Read row arrived");
    assert.strictEqual(read.message, "read · zqsecretfile.js");
    assert.strictEqual(read.activity.path, "zqsecretfile.js");
    assert.ok(
      evs.some((e) => e.usage && e.usage.in === 100 && e.usage.out === 50),
      "usage tokens"
    );
    const delegate = evs.find((e) => e.kind === "delegates");
    assert.strictEqual(delegate.childRole, "explorer");
    assert.strictEqual(delegate.routeTo, "explorer");
    const ids = evs.map((e) => e.id);
    assert.deepStrictEqual(
      ids,
      [...ids].sort((a, b) => a - b),
      "ids ascend"
    );
    const st1 = (await get(port, "/api/status")).json;
    assert.ok(st1.ingest.rows >= 9000, "all capped polls ran: " + st1.ingest.rows);
    assert.strictEqual(st1.ingest.more, false);
    assert.strictEqual(st1.ingest.sessions, 1);
    assert.strictEqual(st1.drift.unparsed, 0);
    assert.strictEqual(st1.models.opus, "claude-opus-5-5");
    assert.strictEqual(st1.seen.explorer, true, "the first session used the Explore slot");
    assert.strictEqual(st1.seen.advisor, false, "no planner in the first session");
    assert.deepStrictEqual(st1.efforts, efforts("high"), "a later line without one keeps it");
    assert.strictEqual((await alertsOf(port)).length, 0, "the replay raised no alert");
    assert.strictEqual(toasts.length, 0, "the replay raised no toast");
    assert.ok(!stream.text().includes("event: alert"), "no alert on the stream during replay");
    // the stream is a separate connection: wait for its bytes, the HTTP replies can land first
    await waitFor(() => stream.text().includes("event: models"), "the published model map");

    // selecting the same project again replays again, still silently
    assert.strictEqual((await post(port, "/api/select", { id: proj.id })).status, 200);
    await waitFor(
      async () => (await events(port)).some((e) => e.type === "done"),
      "the second replay"
    );
    await sleep(1200);
    assert.strictEqual((await alertsOf(port)).length, 0, "a repeat select raised no alert");
    assert.strictEqual(toasts.length, 0);

    // ---- live: a new finish alerts once, with the role label ----
    fs.appendFileSync(
      session1,
      [
        L.assistant([L.agentCall("toolu_2", "worker", "sonnet")]),
        L.agentResult("toolu_2", "agent2"),
        L.notification("toolu_2", "agent2", "completed")
      ].join("\n") + "\n"
    );
    await waitFor(async () => (await alertsOf(port)).length === 1, "the live alert");
    const [alert] = await alertsOf(port);
    assert.strictEqual(alert.name, "Worker");
    assert.strictEqual(alert.status, "finished");
    assert.strictEqual(alert.agentId, "agent2");
    assert.deepStrictEqual(toasts, [{ name: "Worker", status: "finished" }]);
    assert.ok(stream.text().includes("event: alert"));
    await sleep(1200);
    assert.strictEqual((await alertsOf(port)).length, 1, "one alert, not one per poll");

    // a live error alerts too
    fs.appendFileSync(
      session1,
      [
        L.assistant([L.agentCall("toolu_3", "reviewer", "opus")]),
        L.notification("toolu_3", "agent3", "failed")
      ].join("\n") + "\n"
    );
    await waitFor(async () => (await alertsOf(port)).length === 2, "the live error alert");
    assert.deepStrictEqual((await alertsOf(port))[1].status, "error");
    assert.strictEqual((await alertsOf(port))[1].name, "Reviewer");
    const failedRow = (await events(port)).find(
      (e) => e.toolUseId === "toolu_3" && e.type === "error"
    );
    assert.ok(failedRow, "the failed row is on the event list");
    assert.strictEqual(failedRow.failed, true, "a failed child row carries the error-sound flag");
    assert.notStrictEqual(failedRow.replay, true, "a live row is not a replay row");

    // a planner delegated with no model must still publish seen; the model map did not change
    const beforePlanner = stream.text().length;
    const modelsBefore = (await get(port, "/api/status")).json.models;
    assert.strictEqual(modelsBefore.advisor, "", "no planner model yet");
    assert.strictEqual((await get(port, "/api/status")).json.seen.advisor, false);
    fs.appendFileSync(session1, L.assistant([L.agentCall("toolu_p", "planner")]) + "\n");
    await waitFor(() => {
      const add = stream.text().slice(beforePlanner);
      return add.includes("event: models") && add.includes('"advisor":true');
    }, "a models event when only seen changed");
    const stP = (await get(port, "/api/status")).json;
    assert.strictEqual(stP.seen.advisor, true, "a planner with no model is seen");
    assert.deepStrictEqual(stP.models, modelsBefore, "the model map is unchanged");

    // the effort alone changes (same model, same seen); malformed values after it change nothing
    const beforeEffort = stream.text().length;
    const text = [{ type: "text", text: "x" }];
    fs.appendFileSync(
      session1,
      [
        L.assistant(text, { effort: "low" }),
        L.assistant(text, { effort: "/home/" + PLANTED + "/x" }),
        L.assistant(text, { effort: "max" + String.fromCharCode(10) })
      ].join("\n") + "\n"
    );
    await waitFor(() => {
      const add = stream.text().slice(beforeEffort);
      return add.includes("event: models") && add.includes('"efforts":{"opus":"low"');
    }, "a models event when only the effort changed");
    await waitFor(
      async () => (await events(port)).filter((e) => e.message === "reply").length >= 3,
      "the three effort lines"
    );
    const replies = (await events(port)).filter((e) => e.message === "reply").slice(-3);
    assert.deepStrictEqual(
      replies.map((e) => e.effort),
      ["low", undefined, undefined]
    );
    const stE = (await get(port, "/api/status")).json;
    assert.deepStrictEqual(stE.efforts, efforts("low"));
    assert.deepStrictEqual(stE.models, stP.models, "the model map is unchanged");
    assert.deepStrictEqual(stE.seen, stP.seen, "seen is unchanged");
    const mid = openStream(port);
    await waitFor(() => /event: hello\ndata: .*\n/.test(mid.text()), "hello with an effort");
    assert.deepStrictEqual(JSON.parse(helloLine(mid.text())).efforts, efforts("low"));
    seen.push({ label: "SSE mid", text: mid.text() });
    mid.close();

    // ---- a newer session clears and replays; its finished child is a replay, so no alert ----
    const resetsBefore = (stream.text().match(/event: reset/g) || []).length;
    const session2 = path.join(PROJECT_DIR, SESSION_2 + ".jsonl");
    fs.writeFileSync(
      session2,
      [
        L.userTurn("another " + PROMPT, SESSION_2),
        L.assistant([L.agentCall("toolu_9", "planner", "opus")], { sessionId: SESSION_2 }),
        L.notification("toolu_9", "agent9", "completed", SESSION_2)
      ].join("\n") + "\n"
    );
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(session2, later, later);
    await waitFor(
      () => (stream.text().match(/event: reset/g) || []).length > resetsBefore,
      "the reset for the new session"
    );
    await waitFor(
      async () => (await events(port)).some((e) => e.toolUseId === "toolu_9" && e.type === "done"),
      "session 2 rows"
    );
    const evs2 = await events(port);
    assert.ok(
      !evs2.some((e) => e.toolUseId === "toolu_1" || (e.message || "").includes("zqsecretfile")),
      "session 1 rows are gone"
    );
    assert.strictEqual(evs2.filter((e) => e.type === "done").length, 1, "counts did not double up");
    await sleep(1200);
    assert.strictEqual(
      (await alertsOf(port)).length,
      2,
      "the new session's replay raised no alert"
    );
    assert.strictEqual(toasts.length, 2);
    const st2 = (await get(port, "/api/status")).json;
    assert.strictEqual(st2.ingest.sessions, 2);
    assert.strictEqual(st2.seen.advisor, true, "the new session used the planner");
    assert.strictEqual(st2.seen.explorer, false, "seen does not carry over a new session");
    assert.deepStrictEqual(st2.efforts, efforts(""), "effort does not carry over a new session");
    await waitFor(() => {
      const afterReset = stream.text().slice(stream.text().lastIndexOf("event: reset"));
      const last = afterReset.split("event: models").pop();
      return last.includes('"seen":{') && last.includes('"advisor":true');
    }, "a models event that carries seen");
    const resetBody = stream.text().slice(stream.text().lastIndexOf("event: reset"));
    assert.ok(
      resetBody.includes('"source":"claude-code"') &&
        resetBody.includes('"projectLabel":"proj-demo"')
    );

    // ---- History and the Cursor log stay untouched ----
    assert.strictEqual(logSnapshot(), logBefore, "the Cursor event log was not touched");
    const hist = (await get(port, "/api/history")).json;
    assert.deepStrictEqual(hist.events, []);

    // a stream that connects now gets a path-free hello that carries the model map
    const late = openStream(port);
    await waitFor(() => late.text().includes("event: hello"), "late hello");
    assert.ok(late.text().includes('"models":{'), "hello carries the models");
    await waitFor(() => late.text().includes('"advisor":true'), "seen in the late hello");
    seen.push({ label: "SSE late", text: late.text() });
    late.close();
    const claudeSse = stream.text().slice(stream.text().indexOf("event: reset"));

    // ---- selecting another project starts from empty at once ----
    fs.appendFileSync(
      session2,
      L.assistant([{ type: "text", text: "x" }], { sessionId: SESSION_2, effort: "high" }) + "\n"
    );
    const stA = await waitFor(async () => {
      const st = (await get(port, "/api/status")).json;
      return st.efforts.opus === "high" && st;
    }, "project A's effort");
    assert.ok(stA.models.opus && stA.models.advisor && stA.seen.advisor, "A has values to lose");
    const other = (await get(port, "/api/projects")).json.projects.find(
      (p) => p.label === "proj-other"
    );
    assert.ok(other, "the second project is listed");
    assert.strictEqual((await post(port, "/api/select", { id: other.id })).status, 200);
    const stB = (await get(port, "/api/status")).json;
    const switched = openStream(port);
    await waitFor(() => /event: hello\ndata: .*\n/.test(switched.text()), "the hello after B");
    const helloB = JSON.parse(helloLine(switched.text()));
    seen.push({ label: "SSE switched", text: switched.text() });
    switched.close();
    for (const [label, body] of Object.entries({ status: stB, hello: helloB })) {
      assert.strictEqual(body.projectLabel || body.claudeCode.projectLabel, "proj-other");
      assert.notStrictEqual(body.efforts.opus, "high", label + " keeps A's effort");
      assert.notStrictEqual(body.models.opus, stA.models.opus, label + " keeps A's model");
      assert.notStrictEqual(body.models.advisor, stA.models.advisor, label + " keeps A's planner");
      assert.notStrictEqual(body.seen.advisor, true, label + " keeps A's seen");
    }
    assert.strictEqual((await post(port, "/api/select", { id: proj.id })).status, 200);
    await waitFor(
      async () => (await get(port, "/api/status")).json.efforts.opus === "high",
      "project A again"
    );

    // ---- leaving Claude Code drops the tail ----
    assert.strictEqual((await post(port, "/api/source", { source: "cursor" })).status, 200);
    fs.appendFileSync(session2, L.userTurn("late " + PROMPT, SESSION_2) + "\n");
    await sleep(2000);
    assert.ok(
      !JSON.parse((await request(port, { path: "/api/events" })).body).events.some(
        (e) => e.message === "task / turn"
      ),
      "no Claude Code row in Cursor mode"
    );
    assert.strictEqual(logSnapshot(), logBefore, "the Cursor event log is still untouched");
    stream.close();
    // read with `request`: the Cursor status names its own folder, so it is not a recorded body
    const stC = JSON.parse((await request(port, { path: "/api/status" })).body);
    assert.ok(!("efforts" in stC), "no efforts key in the Cursor status");
    const cursor = openStream(port);
    await waitFor(() => /event: hello\ndata: .*\n/.test(cursor.text()), "the Cursor hello");
    assert.ok(!("efforts" in JSON.parse(helloLine(cursor.text()))), "no efforts key on Cursor");
    cursor.close();

    // ---- a stop and restart with no Claude Code project starts from empty ----
    assert.strictEqual((await post(port, "/api/source", { source: "claude-code" })).status, 200);
    assert.strictEqual((await post(port, "/api/select", { id: proj.id })).status, 200);
    await waitFor(
      async () => (await get(port, "/api/status")).json.efforts.opus === "high",
      "the effort before the stop"
    );
    await stopBridge();
    fs.mkdirSync(path.join(EMPTY_HOME, ".claude", "projects"), { recursive: true });
    const again = await getFreePort();
    await startBridge({
      port: again,
      quiet: true,
      projectsRoot: CURSOR_ROOT,
      eventLogDir: LOG_DIR,
      reuseExisting: false,
      claudeCode: { platform: "linux", homedir: EMPTY_HOME }
    });
    const stR = (await get(again, "/api/status")).json;
    const fresh = openStream(again);
    await waitFor(() => /event: hello\ndata: .*\n/.test(fresh.text()), "the restart hello");
    const helloR = JSON.parse(helloLine(fresh.text()));
    seen.push({ label: "SSE restart", text: fresh.text() });
    fresh.close();
    for (const [label, body] of Object.entries({ status: stR, hello: helloR })) {
      assert.deepStrictEqual(body.efforts, {}, label + " keeps the old efforts");
      assert.deepStrictEqual(body.models, {}, label + " keeps the old models");
      assert.deepStrictEqual(body.seen, {}, label + " keeps the old seen");
    }
    assert.strictEqual(helloR.acted, null, "a restart keeps who acted");

    await stopBridge();
    await actedChecks(startBridge, stopBridge);

    // ---- every body and chunk ----
    seen.push({ label: "SSE", text: claudeSse });
    assert.ok(seen.length >= 20, "many bodies recorded: " + seen.length);
    for (const { label, text } of seen) {
      assert.ok(!FORBIDDEN.test(text), label + " leaks: " + JSON.stringify(FORBIDDEN.exec(text)));
      assert.ok(!DRIVE_PATH.test(text), label + " carries a drive path");
      assert.ok(!text.includes(PLANTED) && !text.includes(PROMPT), label + " carries planted text");
    }
    console.log(
      "claude-code-wire-bridge OK · replay, live alert, new session, history untouched, privacy"
    );
  } finally {
    cleanupErrors.push(...(await runCleanup([stopBridge, () => rmTmp(SCRATCH)])));
  }
  if (cleanupErrors.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  const rmError = rmTmpAll([SCRATCH]); // a failed setup never reached the run's own cleanup
  if (rmError) console.error("cleanup:", rmError);
  process.exit(1);
});
