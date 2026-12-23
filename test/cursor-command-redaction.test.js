/**
 * Cursor Shell command text through the live bridge: a fake secret that straddles the 80-character
 * cut must not reach the /api/events body (which holds each row message) or the event log files.
 * The key is built at run time from pieces; no real or machine-specific value is used.
 */
"use strict";

process.env.BRIDGE_TEST = "1";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { startBridgeForSmoke, stopBridgeForSmoke } = require("./bridge-smoke-harness.js");
const { runCleanup } = require("./helpers/tmp");

const KEY_BODY = ["aB3", "xY9", "kL2", "mN8", "pQ4", "rS7", "tU1", "vW6"].join("");
const FAKE_KEY = ["s", "k-"].join("") + KEY_BODY;
const FRAGMENTS = [KEY_BODY.slice(0, 6), KEY_BODY.slice(6, 14), KEY_BODY.slice(-6)];

function getJson(port, route) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path: route }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      })
      .on("error", reject);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForRunRow(port, deadlineMs) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    const r = await getJson(port, "/api/events?after=0");
    const body = JSON.parse(r.body);
    const hit = (body.events || []).find((e) => e.activity && e.activity.kind === "run");
    if (hit) return { body: r.body, hit };
    await sleep(150);
  }
  return null;
}

function findEventLog(eventLogDir) {
  const found = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith(".jsonl")) found.push(full);
    }
  };
  if (fs.existsSync(eventLogDir)) walk(eventLogDir);
  return found;
}

async function testShellCommandNeverLeaksKey() {
  const cmd = "echo " + "y".repeat(60) + " " + FAKE_KEY;
  const { port, transcriptsDir, eventLogDir } = await startBridgeForSmoke();
  const errors = [];
  try {
    const sessionDir = path.join(transcriptsDir, "proj", "agent-transcripts", "sess1");
    fs.mkdirSync(sessionDir, { recursive: true });
    const line = {
      role: "assistant",
      message: {
        content: [{ type: "tool_use", id: "toolu_1", name: "Shell", input: { command: cmd } }]
      }
    };
    fs.writeFileSync(path.join(sessionDir, "sess1.jsonl"), JSON.stringify(line) + "\n");

    const got = await waitForRunRow(port, 8000);
    if (!got) {
      errors.push("no Shell run row arrived on /api/events");
    } else {
      assert.equal(got.hit.activity.detail, "echo " + "y".repeat(60) + " [REDACTED]");
    }

    const texts = [];
    if (got) texts.push(got.body);
    const backlog = await getJson(port, "/api/events?after=0");
    texts.push(backlog.body);
    for (const file of findEventLog(eventLogDir)) texts.push(fs.readFileSync(file, "utf8"));

    for (const text of texts) {
      for (const frag of FRAGMENTS) {
        if (text.includes(frag))
          errors.push("secret fragment reached output: " + frag.slice(0, 3) + "...");
      }
    }
  } finally {
    errors.push(...(await runCleanup([stopBridgeForSmoke])).map((e) => "cleanup: " + e));
  }
  return errors;
}

(async () => {
  const errors = await testShellCommandNeverLeaksKey();
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("cursor-command-redaction: 1 test passed");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
