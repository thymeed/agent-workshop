"use strict";

// Hand-run dev script: turns gitleaks' rule file into lib/gitleaks-rules.json.
// The app and CI never run it. Regex strings are copied as written upstream.
//
//   node scripts/vendor-gitleaks-rules.js <commit> --date YYYY-MM-DD
//     [--from <gitleaks.toml> --license <LICENSE>] [--out <file>]
//
// Without --from and --license both files are fetched from GitHub at <commit>.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const OUT = path.join(__dirname, "..", "lib", "gitleaks-rules.json");

// Every key this script accepts, by table, with its type. Anything else throws.
const ALLOWLIST_KEYS = {
  description: "string",
  paths: "strings",
  regexes: "strings",
  stopwords: "strings",
  condition: "string",
  regexTarget: "string"
};
const SCHEMA = {
  top: { title: "string", minVersion: "string" },
  allowlist: ALLOWLIST_KEYS,
  "rules.allowlists": ALLOWLIST_KEYS,
  rules: {
    id: "string",
    description: "string",
    regex: "string",
    keywords: "strings",
    entropy: "number",
    secretGroup: "number",
    path: "string"
  }
};

// Releases whose config/gitleaks.toml is byte for byte a file we vendor, by its sha256. The pinned
// commit need not be the tag's commit.
const SAME_FILE_TAGS = {
  e163e53b9e7e8a8511e77271e2b323ed057759542a6d988258afe3a1fa329caf: "v8.30.1"
};

// Rules kept in the file but not applied to free text. Written into the JSON as `dropped`.
const NEEDS_PATH = "gitleaks runs it only on files matching its path; free text has no path";
const TOO_SLOW = "too slow: over the 100 ms at 1 MB budget";
const DROPPED = [
  { id: "freemius-secret-key", reason: NEEDS_PATH },
  { id: "hashicorp-tf-password", reason: NEEDS_PATH },
  { id: "kubernetes-secret-yaml", reason: NEEDS_PATH },
  { id: "nuget-config-password", reason: NEEDS_PATH },
  { id: "pkcs12-file", reason: "no regex (matches a file name only)" },
  { id: "curl-auth-header", reason: TOO_SLOW },
  { id: "curl-auth-user", reason: TOO_SLOW }
];

const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

// Some upstream allowlist entries are literal example keys, which secret scanners flag in this
// repository. They are left out: lib/redact.js masks every such key with its own rule, so the
// entries never change its output.
const KEY_SHAPED = /^AIza[0-9A-Za-z_-]{35}$/;

function dropKeyShaped(rule) {
  if (!rule.allowlists) return rule;
  const allowlists = [];
  for (const list of rule.allowlists) {
    const kept = { ...list };
    if (kept.regexes) kept.regexes = kept.regexes.filter((re) => !KEY_SHAPED.test(re));
    if (kept.regexes && !kept.regexes.length) delete kept.regexes;
    if (kept.regexes || kept.stopwords || kept.paths) allowlists.push(kept);
  }
  const result = { ...rule, allowlists };
  if (!allowlists.length) delete result.allowlists;
  return result;
}

// Parses the TOML subset gitleaks.toml uses: comments, [allowlist], [[rules]],
// [[rules.allowlists]], strings ("...", '...', '''...'''), numbers and string arrays.
function parseGitleaksToml(text) {
  const src = text.replace(/\r\n/g, "\n");
  let pos = 0;

  const fail = (message) => {
    const line = src.slice(0, pos).split("\n").length;
    throw new Error(`gitleaks.toml line ${line}: ${message}`);
  };

  const match = (re) => {
    re.lastIndex = pos;
    const found = re.exec(src);
    if (found) pos = re.lastIndex;
    return found;
  };

  const skipBlank = () => match(/(?:[ \t\n]|#[^\n]*)*/y);

  const endLine = () => {
    if (!match(/[ \t]*(?:#[^\n]*)?(?:\n|$)/y)) fail("unexpected text after value");
  };

  function literalString() {
    if (src.startsWith("'''", pos)) {
      pos += 3;
      if (src[pos] === "\n") pos += 1;
      let end = src.indexOf("'''", pos);
      if (end < 0) fail("unterminated ''' string");
      // Up to two quotes may sit right before the closing delimiter.
      for (let extra = 0; extra < 2 && src[end + 3] === "'"; extra += 1) end += 1;
      const value = src.slice(pos, end);
      pos = end + 3;
      return value;
    }
    const found = match(/'([^'\n]*)'/y);
    if (!found) fail("unterminated ' string");
    return found[1];
  }

  function basicString() {
    if (src.startsWith('"""', pos)) fail('""" strings are not supported');
    pos += 1;
    let value = "";
    for (;;) {
      const ch = src[pos];
      if (ch === undefined || ch === "\n") fail('unterminated " string');
      pos += 1;
      if (ch === '"') return value;
      if (ch !== "\\") {
        value += ch;
        continue;
      }
      const code = src[pos];
      if (!Object.hasOwn(ESCAPES, code)) fail(`unsupported escape \\${code}`);
      value += ESCAPES[code];
      pos += 1;
    }
  }

  function string() {
    if (src[pos] === "'") return literalString();
    if (src[pos] === '"') return basicString();
    return fail("expected a string");
  }

  function strings() {
    if (src[pos] !== "[") fail("expected an array");
    pos += 1;
    const items = [];
    for (;;) {
      skipBlank();
      if (src[pos] === "]") break;
      items.push(string());
      skipBlank();
      if (src[pos] === ",") pos += 1;
      else if (src[pos] !== "]") fail("expected , or ] in array");
    }
    pos += 1;
    return items;
  }

  function number() {
    const found = match(/\d+(?:\.\d+)?(?![\w.+-])/y);
    if (!found) fail("expected a number");
    return Number(found[0]);
  }

  const readers = { string, strings, number };
  const result = { top: {}, allowlist: null, rules: [] };
  let tableName = "top";
  let table = result.top;

  for (skipBlank(); pos < src.length; skipBlank()) {
    if (src[pos] === "[") {
      const header = match(/\[\[(rules|rules\.allowlists)\]\]|\[(allowlist)\]/y);
      if (!header) fail(`unknown table ${src.slice(pos).split("\n")[0]}`);
      tableName = header[1] || header[2];
      table = {};
      if (tableName === "rules") {
        result.rules.push(table);
      } else if (tableName === "allowlist") {
        if (result.allowlist) fail("duplicate [allowlist]");
        result.allowlist = table;
      } else {
        const rule = result.rules[result.rules.length - 1];
        if (!rule) fail("[[rules.allowlists]] before any [[rules]]");
        (rule.allowlists ||= []).push(table);
      }
      endLine();
      continue;
    }
    const key = match(/([A-Za-z]+)[ \t]*=[ \t]*/y);
    if (!key) fail("expected a key or a table");
    const name = key[1];
    if (!Object.hasOwn(SCHEMA[tableName], name)) fail(`unknown key ${name} in ${tableName}`);
    if (Object.hasOwn(table, name)) fail(`duplicate key ${name}`);
    table[name] = readers[SCHEMA[tableName][name]]();
    endLine();
  }

  const ids = new Set();
  for (const rule of result.rules) {
    if (!rule.id) throw new Error("gitleaks.toml: a rule has no id");
    if (ids.has(rule.id)) throw new Error(`gitleaks.toml: duplicate rule id ${rule.id}`);
    ids.add(rule.id);
  }
  return result;
}

function buildRuleFile({ commit, commitDate, toml, license, tags = SAME_FILE_TAGS }) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("commit must be a full 40 character id");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(commitDate)) throw new Error("--date must be YYYY-MM-DD");
  const { top, allowlist, rules } = parseGitleaksToml(toml.toString("utf8"));
  const sourceSha256 = crypto.createHash("sha256").update(toml).digest("hex");
  const data = {
    source: `https://github.com/gitleaks/gitleaks/blob/${commit}/config/gitleaks.toml`,
    commit,
    commitDate,
    sourceSha256,
    ...(tags[sourceSha256] ? { sameFileAsTag: tags[sourceSha256] } : {}),
    license: license.toString("utf8").replace(/\r\n/g, "\n"),
    ...top,
    allowlist,
    dropped: DROPPED.map((entry) => ({ ...entry })),
    rules: rules.map(dropKeyShaped)
  };
  return JSON.stringify(data, null, 2) + "\n";
}

async function download(commit, file) {
  const url = `https://raw.githubusercontent.com/gitleaks/gitleaks/${commit}/${file}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main(argv) {
  const [commit, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const flag = /^--(date|from|license|out)$/.exec(rest[i]);
    if (!flag || rest[i + 1] === undefined) throw new Error(`bad argument ${rest[i]}`);
    options[flag[1]] = rest[i + 1];
  }
  if (!commit || !options.date) throw new Error("usage: <commit> --date YYYY-MM-DD");
  if (!options.from !== !options.license) throw new Error("--from and --license go together");
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("commit must be a full 40 character id");

  const toml = options.from
    ? fs.readFileSync(options.from)
    : await download(commit, "config/gitleaks.toml");
  const license = options.license
    ? fs.readFileSync(options.license)
    : await download(commit, "LICENSE");
  const json = buildRuleFile({ commit, commitDate: options.date, toml, license });
  fs.writeFileSync(options.out || OUT, json);
  console.log(`wrote ${JSON.parse(json).rules.length} rules`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { parseGitleaksToml, buildRuleFile, DROPPED, SAME_FILE_TAGS };
