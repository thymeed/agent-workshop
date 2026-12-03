"use strict";

/*
 * A seeded, deterministic corpus of ordinary text with no secrets in it: prose, git output, code,
 * JSON usage blocks, lockfile lines, ids and timestamps. Every random piece comes from the seed at
 * run time, so no secret-looking literal is stored in the repo.
 */

const SEED = 20261202;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildCorpus(seed = SEED, minBytes = 300 * 1024) {
  const rnd = mulberry32(seed);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const chars = (alphabet, n) => {
    let s = "";
    for (let i = 0; i < n; i++) s += alphabet[Math.floor(rnd() * alphabet.length)];
    return s;
  };
  const HEX = "0123456789abcdef";
  const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const B64 = `${ALNUM}+/`;
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

  const WORDS = [
    "the",
    "build",
    "runs",
    "after",
    "each",
    "merge",
    "and",
    "the",
    "team",
    "reviews",
    "lines",
    "parser",
    "reads",
    "files",
    "from",
    "disk",
    "before",
    "showing",
    "rows",
    "on",
    "screen"
  ];
  const SENTENCES = [
    "The API key lives in the settings file, so rotate it when the team changes.",
    "Set the token budget before a long run, then check the usage totals.",
    "Never paste a password into a chat; use the password manager instead.",
    "The auth flow redirects to the login page when the session expires.",
    "Secret values stay in the vault, and the config only names them.",
    "Our API docs describe each endpoint and its query parameters.",
    "I looked up the key rotation policy and it says ninety days.",
    "Refresh the token list when a new model ships.",
    "A keyboard shortcut opens the palette from any panel.",
    "Keys are sorted alphabetically in the output."
  ];
  const prose = () => {
    if (rnd() < 0.3) return pick(SENTENCES);
    const n = int(6, 16);
    const words = [];
    for (let i = 0; i < n; i++) words.push(pick(WORDS));
    return `${words.join(" ")}.`;
  };
  const uuid = () =>
    `${chars(HEX, 8)}-${chars(HEX, 4)}-4${chars(HEX, 3)}-${pick(["8", "9", "a", "b"])}${chars(
      HEX,
      3
    )}-${chars(HEX, 12)}`;
  const sha40 = () => chars(HEX, 40);
  const shortSha = () => chars(HEX, 7);
  const timestamp = () =>
    `2026-${String(int(1, 12)).padStart(2, "0")}-${String(int(1, 28)).padStart(2, "0")}T${String(
      int(0, 23)
    ).padStart(2, "0")}:${String(int(0, 59)).padStart(2, "0")}:${String(int(0, 59)).padStart(
      2,
      "0"
    )}.${String(int(0, 999)).padStart(3, "0")}Z`;
  const NAMES = ["lib", "test", "src", "docs", "scripts", "dashboard", "helpers", "unit"];
  const FILES = ["app.js", "redact.js", "tips.js", "parse-rows.js", "README.md", "index.html"];
  const winPath = () => `C:\\Users\\user\\proj-demo\\${pick(NAMES)}\\${pick(FILES)}`;
  const posixPath = () => `/home/user/proj-demo/${pick(NAMES)}/${pick(FILES)}`;

  const CODE = [
    "const token = getToken();",
    '"max_tokens": 4096,',
    "input_tokens: 123456,",
    "key={item.id}",
    "primaryKey: userId,",
    'author = "Dev"',
    'cacheKey = "user:profile"',
    "const secretsCount = countSecrets(list);",
    "if (!authHeaderPresent) return null;",
    "export const KEY_LENGTH = 32;",
    "passwordField.focus();",
    "const keys = Object.keys(options);",
    "tokenizer.next(); // advance to the next token",
    "return items.filter((item) => item.key !== key);"
  ];

  const lines = [];
  const add = (...xs) => lines.push(...xs);
  let size = 0;
  const bytes = () => size;
  while (bytes() < minBytes) {
    const kind = int(0, 15);
    const before = lines.length;
    if (kind === 0) add(prose(), prose());
    else if (kind === 1) {
      add(
        `commit ${sha40()}`,
        "Author: Dev <dev@example.test>",
        `Date:   ${timestamp()}`,
        `    ${prose()}`,
        ""
      );
    } else if (kind === 2) {
      add(`${shortSha()} ${prose()}`, `${shortSha()} ${prose()}`);
    } else if (kind === 3) {
      add(` M ${pick(NAMES)}/${pick(FILES)}`, `?? ${pick(NAMES)}/${pick(FILES)}`);
    } else if (kind === 4) {
      add(
        `index ${shortSha()}..${shortSha()} 100644`,
        `@@ -${int(1, 300)},7 +${int(1, 300)},8 @@ function render(${pick(["row", "item"])}) {`,
        `-  const label = ${pick(CODE).replace(/;$/, "")};`,
        `+  const label = ${pick(CODE).replace(/;$/, "")};`
      );
    } else if (kind === 5) add(uuid(), `session ${uuid()}`);
    else if (kind === 6) add(winPath(), posixPath());
    else if (kind === 7) add(pick(CODE), pick(CODE));
    else if (kind === 8) {
      add(
        `{"input_tokens": ${int(1, 900000)}, "output_tokens": ${int(1, 90000)}, ` +
          `"cache_creation_input_tokens": ${int(0, 90000)}, "cache_read_input_tokens": ${int(0, 9000000)}}`
      );
    } else if (kind === 9) {
      add(
        `    "node_modules/left-pad": {`,
        `      "version": "1.3.0",`,
        `      "resolved": "https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz",`,
        `      "integrity": "sha512-${chars(B64, 86)}==",`,
        "    },"
      );
    } else if (kind === 10) {
      add(`toolu_${chars(ALNUM, 24)} ${pick(["Read", "Grep", "Agent", "Bash"])}`);
      add(`msg_${chars(ALNUM, 24)} claude-sonnet-5-5 ${timestamp()}`);
    } else if (kind === 11) add(`${timestamp()} ${pick(["ok", "started", "finished"])} ${prose()}`);
    else if (kind === 12) add(`${pick(CODE)}  // ${prose()}`);
    else if (kind === 13) add(`- ${prose()}`, `- ${prose()}`);
    else if (kind === 14) add(`Checked ${int(1, 999)} files in ${int(1, 9999)} ms.`);
    else add("");
    for (let i = before; i < lines.length; i++) size += lines[i].length + 1;
  }
  return `${lines.join("\n")}\n`;
}

module.exports = { buildCorpus, mulberry32, SEED };
