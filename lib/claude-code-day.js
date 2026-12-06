/**
 * Today's totals for ONE Claude Code project folder, over all its sessions, read-only: tokens
 * (in + cacheRead + cacheWrite + out, as the Bill counts them), subagents started today, and the
 * fastest subagent run that completed today.
 * "Today" is the local calendar day of `now`. A session is read, with its subagent files, when its
 * own file or one of its subagent files was modified since local midnight. The answer is numbers, a date, a fixed role id and fixed reason
 * codes; no path, name or text. Files are opened with the ingest's safe-open rules.
 *
 * A parser usage row carries the GROWTH of its message.id's running maximum, so every line is
 * parsed, yesterday's too, and only today's rows are summed: a message.id on both sides of
 * midnight adds only what it grew today. The usage memory is shared by all sessions, so a line
 * copied into a second session file counts once.
 *
 * "Fastest" is the smallest duration_ms of a task-notification dated today, with status
 * "completed", for an Agent call read in the same session. Failed, killed, stopped and unknown
 * statuses do not count, nor does the Lead. An Agent call that returns without a notification
 * (not async) carries no duration the parser reads, so it is not timed.
 */
"use strict";

const path = require("path");
const P = require("./claude-code-parse");
const I = require("./claude-code-ingest");
const H = require("./claude-code-history");

const MAX_SESSIONS = 50; // session files read, newest first
const MAX_SESSION_BYTES = H.MAX_SESSION_BYTES; // one session, all its files together
const MAX_TOTAL_BYTES = 128 * 1024 * 1024; // all sessions together
const MAX_CHILDREN = H.MAX_CHILDREN; // subagent files read for one session
const TIMED_ROLES = new Set(["planner", "researcher", "worker", "reviewer"]);

/** opts.caps lowers the limits for tests (a value that is not a positive number is ignored). */
function capsOf(caps) {
  const c = caps || {};
  const pick = (v, d) => (Number.isFinite(v) && v > 0 ? v : d);
  return {
    maxSessions: pick(c.maxSessions, MAX_SESSIONS),
    maxSessionBytes: pick(c.maxSessionBytes, MAX_SESSION_BYTES),
    maxTotalBytes: pick(c.maxTotalBytes, MAX_TOTAL_BYTES),
    maxChildren: pick(c.maxChildren, MAX_CHILDREN)
  };
}

const two = (n) => String(n).padStart(2, "0");

/**
 * @param {string} projectDir private absolute folder; never returned
 * @param {{now?: () => number, caps?: {maxSessions?: number, maxSessionBytes?: number, maxTotalBytes?: number, maxChildren?: number}}} [opts]
 * @returns {{day: string, tokens: number, subagents: number, fastest: {role: string, durationMs: number}|null, partial: boolean, reasons: string[]}}
 */
function dayTotals(projectDir, opts) {
  const at = new Date(((opts && opts.now) || Date.now)());
  const y = at.getFullYear();
  const m = at.getMonth();
  const d = at.getDate();
  const start = new Date(y, m, d).getTime();
  const end = new Date(y, m, d + 1).getTime();
  const today = (t) => t >= start && t < end;
  const caps = capsOf(opts && opts.caps);
  const reasons = new Set();
  let tokens = 0;
  let subagents = 0;
  /** @type {{role: string, durationMs: number}|null} */
  let fastest = null;
  const result = () => ({
    day: y + "-" + two(m + 1) + "-" + two(d),
    tokens,
    subagents,
    fastest,
    partial: reasons.size > 0,
    reasons: [...reasons]
  });

  const stats = { dirCut: 0, unreadable: false };
  const listed = I.listJsonl(projectDir, stats, { top: true });
  if (listed.error) {
    reasons.add("project-unreadable");
    return result();
  }
  let found = [];
  for (const name of listed.names) {
    const filePath = path.join(projectDir, name);
    let st;
    try {
      st = I.lstatId(filePath);
    } catch (e) {
      if (!I.isMissing(e)) reasons.add("unreadable-file");
      continue;
    }
    if (!I.isRegular(st)) continue;
    /* A subagent can write today while its parent file was last touched yesterday. */
    let changed = st.mtimeMs;
    if (changed < start) {
      for (const child of H.childFiles(projectDir, name, stats)) {
        changed = Math.max(changed, child.st.mtimeMs);
      }
    }
    if (changed >= start) found.push({ name, filePath, st, changed });
  }
  found.sort((a, b) => b.changed - a.changed || (a.name < b.name ? -1 : 1));
  if (found.length > caps.maxSessions) reasons.add("too-many-sessions");
  found = found.slice(0, caps.maxSessions);

  const usage = new Map();
  let totalLeft = caps.maxTotalBytes;
  for (const session of found) {
    const state = P.createState();
    state.usage = usage;
    const budget = Math.min(caps.maxSessionBytes, totalLeft);
    const run = {
      state,
      maxEvents: Infinity, // the byte caps bound the work; rows are dropped after each file
      bytesLeft: budget,
      items: [],
      truncated: false,
      unparsed: 0,
      oversize: 0,
      onRow: (row, t) => {
        /* Only a notification row has durationMs; calls.has leaves out other background tasks. */
        const ms = row.durationMs;
        if (!(ms > 0) || row.type !== "done" || !today(t)) return;
        if (!TIMED_ROLES.has(row.role) || !state.calls.has(row.toolUseId)) return;
        if (!fastest || ms < fastest.durationMs) fastest = { role: row.role, durationMs: ms };
      }
    };
    const read = (file, label) => {
      run.items = [];
      if (!H.readFileEvents(file, label, null, run)) reasons.add("unreadable-file");
      for (const { ev, t } of run.items) {
        const u = ev.usage;
        if (u && today(t)) tokens += u.in + u.cacheRead + u.cacheWrite + u.out;
      }
    };
    read(session, "session");
    let children = H.childFiles(projectDir, session.name, stats);
    if (children.length > caps.maxChildren) reasons.add("listing-cut");
    children = children.slice(0, caps.maxChildren);
    children.forEach((child, i) => {
      read(child, "subagent:" + (i + 1));
      /* A first line too long for the start-time read: the file's first row decides. */
      const first = H.firstTimestamp(child.filePath);
      const t = first ? Date.parse(first) : run.items.length ? run.items[0].t : NaN;
      if (today(t)) subagents += 1;
    });
    if (run.truncated || run.oversize) reasons.add("size-cap");
    totalLeft -= budget - run.bytesLeft;
  }
  if (stats.dirCut) reasons.add("listing-cut");
  if (stats.unreadable) reasons.add("unreadable-file");
  return result();
}

module.exports = {
  dayTotals,
  MAX_SESSIONS,
  MAX_SESSION_BYTES,
  MAX_TOTAL_BYTES,
  MAX_CHILDREN
};
