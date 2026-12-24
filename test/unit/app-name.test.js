/**
 * The app is named agent-workshop; identifiers that stored data depends on stay put.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { mkTmp, rmTmp, runCleanup } = require("../helpers/tmp");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const pkg = JSON.parse(read("package.json"));

test("visible names are agent-workshop", () => {
  const b = pkg.build;
  assert.equal(b.productName, "agent-workshop");
  assert.equal(b.nsis.shortcutName, "agent-workshop");
  assert.equal(b.portable.artifactName, "agent-workshop.exe");
  assert.equal(b.nsis.artifactName, "agent-workshop-Setup-${version}.${ext}");
  assert.equal(b.mac.artifactName, "agent-workshop-${version}-${arch}.${ext}");
  assert.equal(b.linux.artifactName, "agent-workshop-${version}-${arch}.${ext}");
  assert.match(read("electron/main.js"), /const WINDOW_TITLE = "agent-workshop";/);
  const html = read("model-routing-dashboard.html");
  assert.match(html, /<title>agent-workshop<\/title>/);
  const h1 = html.split("<h1")[1].split("</h1>")[0];
  const text = h1.slice(h1.indexOf(">") + 1).replace(/<[^>]*>/g, "");
  assert.equal(text.trim(), "agent-workshop");
  assert.doesNotMatch(html, /class="eyebrow"|hudTokens|pill-new/);
  for (const [file, selector] of [
    ["dashboard/styles.css", "h1.headline {"],
    ["dashboard/insights.css", ".insights-eyebrow {"]
  ]) {
    const parts = read(file).split(selector);
    assert.ok(parts.length > 1, selector);
    assert.doesNotMatch(parts[1].split("}")[0], /text-transform/);
  }
});

test("keyboard users can skip to the stage and focus the heading tip", () => {
  const html = read("model-routing-dashboard.html");
  assert.ok(html.includes('class="skip-link" href="#workshop"'));
  assert.ok(html.includes('id="workshop" tabindex="-1"'));
  assert.ok(html.split("<h1")[1].split(">")[0].includes('tabindex="0"'));
  assert.ok(read("dashboard/styles.css").includes(".project-picker:focus-visible {"));
});

/* Electron takes app.getName() (so userData and the single-instance lock) from the
   packaged package.json: top-level productName, else name. */
test("userData identity does not move", () => {
  assert.equal(pkg.name, "agent-workshop");
  assert.equal(pkg.productName, undefined);
  assert.equal(pkg.build.extraMetadata, undefined);
  assert.equal(pkg.build.appId, "com.cursor.agents.model-routing");
  assert.doesNotMatch(read("electron/main.js"), /\b(setName|setPath)\b/);
});

test(
  "copy-exe writes agent-workshop.exe and removes both legacy root copies",
  { skip: process.platform !== "win32" },
  async (t) => {
    const dir = mkTmp("copy-exe-");
    let cleanupErrors = [];
    try {
      const at = (...p) => path.join(dir, ...p);
      const legacy = ["AgentWorkshop.exe", "CursorAgentsModelRouting-Portable.exe"];
      fs.mkdirSync(at("scripts"));
      fs.mkdirSync(at("dist"));
      fs.copyFileSync(path.join(ROOT, "scripts", "copy-exe.js"), at("scripts", "copy-exe.js"));
      for (const name of legacy) fs.writeFileSync(at(name), "old");
      const { copyRootExe } = require(at("scripts", "copy-exe.js"));

      /* No new artifact (only an old-named one): nothing copied, nothing removed. */
      fs.writeFileSync(at("dist", "AgentWorkshop.exe"), "stale");
      assert.equal(copyRootExe({ required: false }), false);
      for (const name of legacy) assert.ok(fs.existsSync(at(name)), name);

      fs.writeFileSync(at("dist", "agent-workshop.exe"), "new");
      assert.equal(copyRootExe(), true);
      assert.equal(fs.readFileSync(at("agent-workshop.exe"), "utf8"), "new");
      for (const name of legacy) assert.ok(!fs.existsSync(at(name)), name);

      /* A legacy copy that cannot be deleted (still running) does not fail the copy. */
      for (const name of legacy) fs.writeFileSync(at(name), "old");
      t.mock.method(fs, "unlinkSync", () => {
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      });
      t.mock.method(console, "warn", () => {});
      assert.equal(copyRootExe(), true);
      assert.equal(console.warn.mock.callCount(), legacy.length);
      t.mock.restoreAll();
    } finally {
      cleanupErrors = await runCleanup([() => rmTmp(dir)]);
    }
    assert.deepEqual(cleanupErrors, []);
  }
);
