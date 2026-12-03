/**
 * Applies the vendored gitleaks rules (lib/gitleaks-rules.json) to free text. Synchronous, no fs.
 * The rules are written for Go's RE2, so every regex is translated before it is compiled. A rule
 * that is not in DROPPED_RULES and does not translate or compile throws at load.
 */
"use strict";

const data = require("./gitleaks-rules.json");

const MARKER = "[REDACTED]";

/* The drop list (id and reason) is written by scripts/vendor-gitleaks-rules.js into `dropped`. */
const DROPPED_RULES = Object.freeze(
  Object.fromEntries(data.dropped.map((entry) => [entry.id, entry.reason]))
);

/* Their first group is a small piece of the secret, so the whole match is masked instead. */
const WHOLE_MATCH = new Set(["jwt-base64", "microsoft-teams-webhook"]);

const POSIX = { alnum: "a-zA-Z0-9", alpha: "a-zA-Z", digit: "0-9" };
/* RE2's \s is ASCII only and has no \v; JS's is wider. */
const SPACE = String.raw`\t\n\f\r `;
const NOT_SPACE = String.raw`\x00-\x08\x0b\x0e-\x1f\x21-\uFFFF`;

/*
 * RE2 source to JS source and flags. A leading (?i) becomes the i flag. A later (?i) becomes
 * (?i:...) up to the end of its group; it is closed and reopened around each "|" of that group, so
 * the alternation keeps its shape. Anything not known to mean the same in JS throws.
 */
function convertRegex(re2) {
  let src = re2;
  let flags = "";
  if (src.startsWith("(?i)")) {
    flags = "i";
    src = src.slice(4);
  }
  const groups = [{ ci: 0, dotAll: false }];
  let inClass = false;
  let out = "";
  let i = 0;
  const take = (re) => {
    re.lastIndex = i;
    const found = re.exec(src);
    if (found) i = re.lastIndex;
    return found;
  };
  while (i < src.length) {
    const group = groups[groups.length - 1];
    const c = src[i];
    if (c === "\\") {
      const next = src[i + 1];
      if (next === undefined) throw new Error("trailing backslash");
      i += 2;
      if (next === "s") out += inClass ? SPACE : `[${SPACE}]`;
      else if (next === "S") out += inClass ? NOT_SPACE : `[^${SPACE}]`;
      else if (next === "z" && !inClass) out += "$";
      else if (next === "A" && !inClass) out += "^";
      else if (next === "x" && /^[0-9a-fA-F]{2}/.test(src.slice(i))) out += "\\x";
      else if (/[wWdDbBnrtf]/.test(next) || !/[A-Za-z0-9]/.test(next)) out += "\\" + next;
      else throw new Error(`unsupported escape \\${next}`);
    } else if (inClass) {
      if (src.startsWith("[:", i)) {
        const posix = take(/\[:([a-z]+):\]/y);
        if (!posix || !Object.hasOwn(POSIX, posix[1])) throw new Error("unsupported POSIX class");
        out += POSIX[posix[1]];
        continue;
      }
      inClass = c !== "]";
      out += c;
      i++;
    } else if (c === "[") {
      inClass = true;
      out += take(/\[\^?/y)[0];
      /* A "]" right after the opening is a literal in RE2 and closes the class in JS. */
      if (src[i] === "]") {
        out += "\\]";
        i++;
      }
    } else if (c === "(") {
      if (take(/\(\?i\)/y)) {
        group.ci++;
        out += "(?i:";
        continue;
      }
      const open = take(/\((?:\?(?::|i:|-i:|s:|P<(?=\w)|<(?=[A-Za-z_]))|(?!\?))/y);
      if (!open) throw new Error("unsupported group");
      out += open[0].replace("?P<", "?<");
      groups.push({ ci: 0, dotAll: group.dotAll || open[0] === "(?s:" });
    } else if (c === ")") {
      if (groups.length === 1) throw new Error("unbalanced )");
      out += ")".repeat(group.ci + 1);
      groups.pop();
      i++;
    } else if (c === "|") {
      out += ")".repeat(group.ci) + "|" + "(?i:".repeat(group.ci);
      i++;
    } else if (c === ".") {
      /* RE2's "." stops only at \n; JS's also stops at \r, U+2028 and U+2029. */
      out += group.dotAll ? String.raw`[\s\S]` : String.raw`[^\n]`;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return { source: out + ")".repeat(groups[0].ci), flags };
}

/*
 * The vendored rules often start with the lazy piece [\w.-]{0,50}? (after (?i), or inside a (?i:
 * group, possibly both). JS retries it at every character, which is slow on long text. The piece
 * is removed here and its reach (50 characters each) is kept as "back". applyGitleaksRules then
 * walks the match start back over [\w.-], which gives the same start the piece would have.
 */
const LAZY_PIECE = String.raw`[\w.-]{0,50}?`;
const LAZY_REACH = 50;
const PIECE_CHAR = /[\w.-]/;

function stripLead(re2) {
  let src = re2;
  let keep = "";
  let back = 0;
  for (;;) {
    if (src.startsWith("(?i)") || src.startsWith("(?i:")) {
      keep += src.slice(0, 4);
      src = src.slice(4);
    } else if (src.startsWith(LAZY_PIECE)) {
      back += LAZY_REACH;
      src = src.slice(LAZY_PIECE.length);
    } else {
      return { re2: keep + src, back };
    }
  }
}

/* The start the stripped piece would have had: back over [\w.-], at most back chars, not before floor. */
function restoreStart(text, start, back, floor) {
  let from = start;
  while (from > floor && start - from < back && PIECE_CHAR.test(text[from - 1])) from--;
  return from;
}

function compile(re2, extraFlags = "") {
  const { source, flags } = convertRegex(re2);
  return new RegExp(source, flags + extraFlags);
}

function compileAllowlist(list) {
  return {
    and: list.condition === "AND",
    target: list.regexTarget || "secret",
    hasPaths: Boolean(list.paths),
    regexes: (list.regexes || []).map((re) => compile(re)),
    stopwords: (list.stopwords || []).map((word) => word.toLowerCase())
  };
}

function countGroups(re) {
  return new RegExp(re.source + "|", re.flags).exec("").length - 1;
}

function loadRules(rules, dropped = DROPPED_RULES, { strip = true } = {}) {
  return rules
    .filter((rule) => !Object.hasOwn(dropped, rule.id))
    .map((rule) => {
      try {
        if (!rule.regex || rule.path) throw new Error("needs a regex and no path");
        const lead = strip ? stripLead(rule.regex) : { re2: rule.regex, back: 0 };
        const regex = compile(lead.re2, "dg");
        const groups = countGroups(regex);
        if ((rule.secretGroup || 0) > groups) throw new Error("secretGroup out of range");
        return {
          id: rule.id,
          regex,
          groups,
          secretGroup: rule.secretGroup || 0,
          wholeMatch: WHOLE_MATCH.has(rule.id),
          back: lead.back,
          entropy: rule.entropy || 0,
          keywords: (rule.keywords || []).map((word) => word.toLowerCase()),
          allowlists: (rule.allowlists || []).map(compileAllowlist)
        };
      } catch (error) {
        throw new Error(`gitleaks rule ${rule.id}: ${error.message}`);
      }
    });
}

const RULES = loadRules(data.rules);
const GLOBAL_ALLOWLIST = compileAllowlist(data.allowlist);
const LOADED_RULE_IDS = Object.freeze(RULES.map((rule) => rule.id));
const NO_GROUP_RULE_IDS = Object.freeze(RULES.filter((r) => r.groups === 0).map((r) => r.id));

function shannonEntropy(text) {
  const counts = new Map();
  for (const c of text) counts.set(c, (counts.get(c) || 0) + 1);
  let entropy = 0;
  for (const n of counts.values()) entropy -= (n / text.length) * Math.log2(n / text.length);
  return entropy;
}

/*
 * The whole line(s) a match sits on. The last answer is kept, so many matches on one long line do
 * not search for its ends, or test it, again. An answer that spans several lines is never reused:
 * an allowlist word on one of them must not excuse a later match on another.
 */
function lineFinder(text) {
  let line = null;
  return (from, to) => {
    if (!line || line.multi || from < line.from || to > line.to) {
      const start = from === 0 ? 0 : text.lastIndexOf("\n", from - 1) + 1;
      const next = text.indexOf("\n", to);
      const end = next < 0 ? text.length : next;
      const span = text.slice(start, end);
      const multi = span.includes("\n");
      line = { from: start, to: end, text: span, multi, tested: new Map() };
    }
    return line;
  };
}

/* Our text has no file path, so a path criterion never matches. */
function isAllowed(list, secret, match, getLine) {
  const checks = [];
  if (list.regexes.length) {
    const hit = (value) => list.regexes.some((re) => re.test(value));
    if (list.target === "line") {
      const line = getLine();
      if (!line.tested.has(list)) line.tested.set(list, hit(line.text));
      checks.push(line.tested.get(list));
    } else {
      checks.push(hit(list.target === "match" ? match : secret));
    }
  }
  if (list.stopwords.length) {
    const lower = secret.toLowerCase();
    checks.push(list.stopwords.some((word) => lower.includes(word)));
  }
  if (list.and) return !list.hasPaths && checks.length > 0 && checks.every(Boolean);
  return checks.some(Boolean);
}

/* The [from, to) ranges of the secrets one rule finds in text. */
function findSecrets(rule, text, findLine) {
  const ranges = [];
  let prevEnd = 0;
  for (const m of text.matchAll(rule.regex)) {
    const end = m.index + m[0].length;
    let from = rule.back ? restoreStart(text, m.index, rule.back, prevEnd) : m.index;
    let to = end;
    prevEnd = end;
    while (from < to && text[from] === "\n") from++;
    while (to > from && text[to - 1] === "\n") to--;
    const match = text.slice(from, to);
    const matchFrom = from;
    const matchTo = to;
    const group = rule.wholeMatch ? 0 : rule.secretGroup || m.findIndex((v, i) => i > 0 && v);
    if (group > 0) [from, to] = m.indices[group] || [from, from];
    if (to <= from) continue;
    const secret = text.slice(from, to);
    if (rule.entropy && shannonEntropy(secret) <= rule.entropy) continue;
    const getLine = () => findLine(matchFrom, matchTo);
    if (isAllowed(GLOBAL_ALLOWLIST, secret, match, getLine)) continue;
    if (rule.allowlists.some((list) => isAllowed(list, secret, match, getLine))) continue;
    ranges.push([from, to]);
  }
  return ranges;
}

/*
 * Replace the ranges with the marker. A range that overlaps a marker grows to take all of it, so a
 * marker is never cut, and one inside a marker leaves the text as it was.
 */
function mask(text, ranges) {
  const markers = [];
  for (let at = text.indexOf(MARKER); at >= 0; at = text.indexOf(MARKER, at + MARKER.length)) {
    markers.push([at, at + MARKER.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  let next = 0;
  for (let [from, to] of ranges) {
    while (next < markers.length && markers[next][1] <= from) next++;
    const first = markers[next];
    if (first && first[0] < from) from = first[0];
    for (let i = next; i < markers.length && markers[i][0] < to; i++) {
      if (markers[i][1] > to) to = markers[i][1];
    }
    const last = merged[merged.length - 1];
    if (last && from < last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  let out = "";
  let done = 0;
  for (const [from, to] of merged) {
    out += text.slice(done, from) + MARKER;
    done = to;
  }
  return out + text.slice(done);
}

/* Every rule reads the same input, so one rule's mask never hides a match from another. */
function applyGitleaksRules(text, rules = RULES) {
  const lower = text.toLowerCase();
  const findLine = lineFinder(text);
  const ranges = [];
  for (const rule of rules) {
    if (rule.keywords.length && !rule.keywords.some((word) => lower.includes(word))) continue;
    for (const range of findSecrets(rule, text, findLine)) ranges.push(range);
  }
  return ranges.length ? mask(text, ranges) : text;
}

module.exports = {
  applyGitleaksRules,
  convertRegex,
  loadRules,
  shannonEntropy,
  DROPPED_RULES,
  LOADED_RULE_IDS,
  NO_GROUP_RULE_IDS
};
