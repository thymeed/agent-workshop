/**
 * Pins the dependency overrides in package.json. A blanket minimatch 11 under app-builder-lib
 * once reached glob@7 and @electron/asar 3, where glob.sync() threw and asar silently stopped
 * unpacking `*.node` files. Each copy must stay on a major its caller works with.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { test } = require("node:test");

const { mkTmp, rmTmp, runCleanup } = require("../helpers/tmp");

const ROOT = path.join(__dirname, "..", "..");

// Walks up node_modules: @electron/asar 4 does not export its package.json.
function packageDir(name, fromDir) {
  for (let dir = fromDir; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const found = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(found, "package.json"))) return found;
  }
  throw new Error(`${name} not found from ${fromDir}`);
}

function versionOf(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version;
}

const builderDir = packageDir("app-builder-lib", ROOT);
const asarDir = packageDir("@electron/asar", builderDir);
const globDir = packageDir("glob", asarDir);
const tempDir = packageDir("temp", packageDir("electron-winstaller", builderDir));
const filelistDir = packageDir("filelist", packageDir("jake", packageDir("ejs", builderDir)));

async function withTempDir(fn) {
  const dir = mkTmp("deps-minimatch-");
  let result;
  let cleanupErrors = [];
  try {
    result = await fn(dir);
  } finally {
    cleanupErrors = await runCleanup([() => rmTmp(dir)]);
  }
  assert.deepEqual(cleanupErrors, []);
  return result;
}

test("minimatch is a fixed 11.x for app-builder-lib and @electron/asar 4, 5.x for filelist", () => {
  assert.match(versionOf(asarDir), /^4\./);
  assert.match(versionOf(globDir), /^14\./);
  for (const dir of [builderDir, asarDir, globDir]) {
    assert.equal(versionOf(packageDir("minimatch", dir)), "11.0.10");
  }
  assert.match(versionOf(packageDir("minimatch", filelistDir)), /^5\./);
});

// temp calls rimraf(path, options, callback) and rimraf.sync; rimraf 4+ is not callable.
test("temp removes its folders with the rimraf override", async () => {
  assert.equal(versionOf(packageDir("rimraf", tempDir)), "2.2.8");
  const temp = require(tempDir).track();
  await withTempDir(async (dir) => {
    const make = () => {
      const made = temp.mkdirSync({ dir });
      fs.writeFileSync(path.join(made, "f"), "1");
      return made;
    };
    const first = make();
    temp.cleanupSync();
    assert.ok(!fs.existsSync(first));
    const second = make();
    await new Promise((ok, no) => temp.cleanup((err) => (err ? no(err) : ok())));
    assert.ok(!fs.existsSync(second));
  });
});

test("@electron/asar unpacks *.node files", async () => {
  const asar = require(require.resolve("@electron/asar", { paths: [builderDir] }));
  await withTempDir(async (dir) => {
    const src = path.join(dir, "src");
    fs.mkdirSync(path.join(src, "sub"), { recursive: true });
    fs.writeFileSync(path.join(src, "a.js"), "1");
    fs.writeFileSync(path.join(src, "sub", "x.node"), "bin");
    const out = path.join(dir, "out.asar");
    await asar.createPackageWithOptions(src, out, { unpack: "*.node" });
    assert.ok(fs.existsSync(path.join(`${out}.unpacked`, "sub", "x.node")));
  });
});
