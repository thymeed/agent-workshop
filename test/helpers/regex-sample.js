/**
 * Builds a string that a regex source is meant to match, from the small subset of syntax the
 * converted gitleaks rules use. Seeded, so a failure repeats. A sample is only a candidate: the
 * caller checks that the rule really matches it. Anything unknown throws.
 */
"use strict";

const CHARS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).concat("\n", "\t");

function seeded(seed) {
  let state = seed >>> 0 || 1;
  return (n) => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state % n;
  };
}

/* The tree: alternation -> sequences -> { node, min, max }. */
function parse(source) {
  let i = 0;
  const alternation = () => {
    const branches = [sequence()];
    while (source[i] === "|") {
      i++;
      branches.push(sequence());
    }
    return { branches };
  };
  const sequence = () => {
    const items = [];
    while (i < source.length && source[i] !== "|" && source[i] !== ")") {
      const node = atom();
      if (node) items.push({ node, ...quantifier() });
    }
    return items;
  };
  const atom = () => {
    const c = source[i];
    if (c === "(") {
      const open = /\((?:\?(?::|[-a-z]+:|<\w+>))?/y;
      open.lastIndex = i;
      i += open.exec(source)[0].length;
      const group = alternation();
      if (source[i] !== ")") throw new Error("unclosed group");
      i++;
      return group;
    }
    if (c === "[") {
      let end = i + 1;
      if (source[end] === "^") end++;
      while (end < source.length && source[end] !== "]") end += source[end] === "\\" ? 2 : 1;
      const set = source.slice(i, end + 1);
      i = end + 1;
      return matching(set);
    }
    if (c === "\\") {
      const hex = source[i + 1] === "x";
      const escape = source.slice(i, i + (hex ? 4 : 2));
      i += escape.length;
      return escape === "\\b" || escape === "\\B" ? null : matching(escape);
    }
    i++;
    if (c === "^" || c === "$") return null;
    if (c === ".") return matching(".");
    return { chars: [c] };
  };
  const matching = (piece) => {
    const re = new RegExp("^(?:" + piece + ")$");
    const chars = CHARS.filter((ch) => re.test(ch));
    if (!chars.length) throw new Error("no sample character for " + piece);
    return { chars };
  };
  const quantifier = () => {
    const re = /(?:\{(\d+)(,(\d*))?\}|([?*+]))\??/y;
    re.lastIndex = i;
    const found = re.exec(source);
    if (!found) return { min: 1, max: 1 };
    i = re.lastIndex;
    const [, low, comma, high, sign] = found;
    if (sign) return { min: sign === "+" ? 1 : 0, max: sign === "?" ? 1 : 8 };
    const min = Number(low);
    if (!comma) return { min, max: min };
    return { min, max: high ? Number(high) : min + 8 };
  };
  const tree = alternation();
  if (i !== source.length) throw new Error("unparsed regex from " + i);
  return tree;
}

function build(tree, pick) {
  if (tree.chars) return tree.chars[pick(tree.chars.length)];
  let out = "";
  for (const { node, min, max } of tree.branches[pick(tree.branches.length)]) {
    const count = min + pick(Math.min(max - min, 24) + 1);
    for (let n = 0; n < count; n++) out += build(node, pick);
  }
  return out;
}

function samples(source, count, seed = 1) {
  const tree = parse(source);
  const pick = seeded(seed);
  return Array.from({ length: count }, () => build(tree, pick));
}

module.exports = { samples };
