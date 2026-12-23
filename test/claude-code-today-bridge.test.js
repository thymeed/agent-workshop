/**
 * GET /api/claude/today through the REAL bridge, over a planted project: the key set, the totals,
 * the refusals, no path or text in a body, and a project discovery no longer lists is partial.
 * Everything lives under the worktree's gitignored .scratch/ (never system temp).
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const assert = require("assert");
const http = require("http");
const fs = require("fs");
const net = require("net");
const path = require("path");
const { mkTmp, rmTmp, runCleanup } = require("./helpers/tmp");

const PLANTED = "zqplanted";
const PROMPT = "zqprompttoken";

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

function request(port, method, p) {
  return new Promise((resolve, reject) => {
    const headers = {
      "Sec-Fetch-Site": "same-origin",
      "X-Cursor-Bridge": "1",
      "Content-Type": "application/json"
    };
    const req = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(text);
        } catch (_e) {
          /* a plain-text refusal */
        }
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.setTimeout(10000, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(method === "POST" ? "{}" : undefined);
  });
}

async function waitFor(fn, what) {
  const deadline = Date.now() + 15000;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error("timed out waiting for " + what);
    await new Promise((r) => setTimeout(r, 50));
  }
}

function reply(id, iso, usage) {
  return JSON.stringify({
    type: "assistant",
    timestamp: iso,
    message: {
      id,
      model: "claude-opus-5-5",
      content: [{ type: "text", text: PROMPT }],
      usage: { input_tokens: usage[0], output_tokens: usage[1] }
    }
  });
}

/* Local noon of today, given to the bridge as its clock: a run that crosses midnight still passes. */
const started = new Date();
const NOON = new Date(started.getFullYear(), started.getMonth(), started.getDate(), 12).getTime();

function plant(home) {
  const dir = path.join(home, ".claude", "projects", "enc-a");
  fs.mkdirSync(path.join(dir, "s1", "subagents"), { recursive: true });
  const now = new Date(NOON).toISOString();
  const cwd = JSON.stringify({ type: "user", cwd: "/home/" + PLANTED + "/proj-demo" });
  fs.writeFileSync(path.join(dir, "s1.jsonl"), cwd + "\n" + reply("m1", now, [100, 50]) + "\n");
  fs.writeFileSync(path.join(dir, "s2.jsonl"), cwd + "\n" + reply("m2", now, [1000, 500]) + "\n");
  fs.writeFileSync(
    path.join(dir, "s1", "subagents", "agent-a1.jsonl"),
    reply("m3", now, [10, 5]) + "\n"
  );
  for (const f of ["s1.jsonl", "s2.jsonl", path.join("s1", "subagents", "agent-a1.jsonl")]) {
    fs.utimesSync(path.join(dir, f), NOON / 1000, NOON / 1000);
  }
  return dir;
}

// reported as they happen; any of them fails the run at the end of main()
const cleanupErrors = [];

async function main() {
  const { startBridge, stopBridge } = require("../live-bridge.js");
  const root = mkTmp("today-bridge-");
  try {
    const home = path.join(root, "home");
    const emptyHome = path.join(root, "empty-home");
    const cursorRoot = path.join(root, "cursor-projects");
    const logDir = path.join(root, "app-data");
    fs.mkdirSync(path.join(emptyHome, ".claude", "projects"), { recursive: true });
    fs.mkdirSync(cursorRoot, { recursive: true });
    fs.mkdirSync(logDir, { recursive: true });
    const projectDir = plant(home);
    const start = async (homedir, extra) => {
      const port = await getFreePort();
      await startBridge({
        port,
        quiet: true,
        projectsRoot: cursorRoot,
        eventLogDir: logDir,
        reuseExisting: false,
        claudeCode: { platform: "linux", homedir, now: () => NOON },
        ...extra
      });
      return port;
    };

    let port = await start(emptyHome);
    try {
      const none = await request(port, "GET", "/api/claude/today");
      assert.strictEqual(none.status, 409, "no selection");
      assert.deepStrictEqual(none.json, { ok: false, error: "No project selected" });
    } finally {
      cleanupErrors.push(...(await runCleanup([stopBridge])));
    }

    port = await start(home);
    try {
      const selected = await waitFor(
        async () => (await request(port, "GET", "/api/projects")).json.selectedId,
        "auto-selection"
      );
      assert.strictEqual((await request(port, "POST", "/api/claude/today")).status, 405);
      assert.strictEqual((await request(port, "GET", "/api/claude/today?path=x")).status, 400);
      const r = await request(port, "GET", "/api/claude/today");
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(Object.keys(r.json).sort(), [
        "asOf",
        "day",
        "fastest",
        "ok",
        "partial",
        "projectId",
        "reasons",
        "subagents",
        "tokens"
      ]);
      assert.strictEqual(r.json.projectId, selected);
      assert.strictEqual(r.json.tokens, 150 + 1500 + 15);
      assert.strictEqual(r.json.subagents, 1);
      assert.strictEqual(r.json.partial, false);
      assert.strictEqual(r.json.fastest, null);
      for (const bad of [PLANTED, PROMPT, "enc-a", "proj-demo", ".jsonl", "/home/", "\\\\"]) {
        assert.ok(!r.text.includes(bad), "the body carries none of: " + bad);
      }
    } finally {
      cleanupErrors.push(...(await runCleanup([stopBridge])));
    }

    /* a project discovery no longer lists (removed folder, stopped distro) is not read */
    const { createClaudeCodeMode } = require("../lib/claude-code-bridge");
    let clock = NOON;
    const mode = createClaudeCodeMode({
      salt: Buffer.alloc(32, 1),
      discover: { platform: "linux", homedir: home, now: () => clock }
    });
    const id = (await mode.projectsBody()).projects[0].id;
    assert.strictEqual((await mode.select(id)).ok, true);
    assert.strictEqual((await mode.todayBody()).body.tokens, 1665);
    fs.rmSync(projectDir, { recursive: true, force: true });
    clock += 60000;
    const gone = (await mode.todayBody()).body;
    assert.strictEqual(gone.tokens, 0);
    assert.strictEqual(gone.fastest, null);
    assert.strictEqual(gone.partial, true);
    assert.deepStrictEqual(gone.reasons, ["project-unreadable"]);
    console.log("claude code today bridge OK");
  } finally {
    cleanupErrors.push(...(await runCleanup([() => rmTmp(root)])));
  }
  if (cleanupErrors.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
