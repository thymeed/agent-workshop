/**
 * Agent card rendering: avatars, privacy meter, daily stats, ship celebration.
 * Loaded before app.js; exposes window.AgentCards.
 * Works from file:// (Demo) and bridge-served Live.
 */
(function (global) {
  "use strict";

  var escapeHtmlText = global.SafeHtml.escapeHtml;

  var ROLE_KEYS = ["opus", "advisor", "worker", "explorer", "researcher"];

  /** Role names and tips come from role-profiles.js. Read per call so apply() takes effect. */
  function roleTables() {
    return global.RoleProfiles.tables();
  }

  function roleLabel(role) {
    return roleTables().labels[role] || role;
  }

  var STATE_TIP = {
    idle: "Idle",
    typing: "Working",
    thinking: "Thinking",
    blocked: "Blocked",
    done: "Done",
    celebrating: "Done",
    error: "Error"
  };

  /** Privacy meter labels. CSS classes stay none/low/med/high. */
  var PRIVACY_WORD = {
    none: "none",
    low: "low",
    med: "med",
    high: "high"
  };

  var STATUS_MAX_CHARS = 68;

  /**
   * Demo fixtures for privacy + daily-stats without a live bridge.
   * Paths are scanned for the meter; UI never displays them.
   */
  var DEMO_FIXTURES = {
    sensitivePaths: ["config/.env.local", "deploy/credentials.json", "keys/id_rsa.pub"],
    runs: [
      { id: "demo-run-1", agent: "explorer", tokens: 438000, durationMs: 4200 },
      { id: "demo-run-2", agent: "worker", tokens: 307000, durationMs: 9100 },
      { id: "demo-run-3", agent: "researcher", tokens: 480000, durationMs: 6100 },
      { id: "demo-run-4", agent: "opus", tokens: 123000, durationMs: 15000 },
      { id: "demo-run-5", agent: "advisor", tokens: 108000, durationMs: 2800 }
    ]
  };

  var cards = {};
  var statusEls = {};
  var avatarEls = {};
  var privacyEls = {};
  var privacyLevel = {};
  var avatarState = {};
  var dailyStatsEl = null;
  var dayKey = null;
  var dayStats = emptyDayStats();
  /* A Claude Code replay owns the stage: today's counters and role clocks stay as they were. */
  var replaying = false;
  /** Subagents that arrived as Claude Code catch-up (a replay-marked row): never today's Runs. */
  var backfillSubs = 0;
  var replayingSince = 0;
  var dailyMode = "demo";
  var demoFixtureApplied = false;
  /* Claude Code Live: Tokens, Subagents and Quickest come from setDayTotal, not from this window's counts. */
  var dayTotalOn = false;
  var dayTotal = null;
  var PARTIAL_REASON = {
    "size-cap": "Some session files were too large to read in full.",
    "too-many-sessions": "Too many sessions today to read them all.",
    "listing-cut": "The file list was cut short.",
    "unreadable-file": "A session file could not be read.",
    "project-unreadable": "The project folder could not be read."
  };
  var reducedMotion = false;
  var ready = false;

  function emptyDayStats() {
    return {
      runs: 0,
      tokens: 0,
      fastestAgent: null,
      fastestMs: null,
      roleTokens: {},
      roleActiveStarted: {},
      subsPeak: 0,
      claimedRows: {}
    };
  }

  function prefersReducedMotion() {
    return global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function todayKey() {
    var d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }

  function ensureDay() {
    var key = todayKey();
    if (dayKey !== key) {
      dayKey = key;
      dayStats = emptyDayStats();
    }
  }

  function normalizePrivacyPath(path) {
    return String(path || "")
      .toLowerCase()
      .replace(/\\/g, "/");
  }

  /** Public key / template env files are never flagged. */
  function isPrivacySafeExample(path) {
    var p = normalizePrivacyPath(path);
    if (/\.env\.(example|sample|template)$/.test(p)) return true;
    if (/id_rsa\.pub$/.test(p)) return true;
    if (/id_ed25519\.pub$/.test(p)) return true;
    return false;
  }

  function privacyScore(path) {
    if (!path || typeof path !== "string") return 0;
    if (isPrivacySafeExample(path)) return 0;
    var p = normalizePrivacyPath(path);
    var base = p.split("/").pop() || p;

    if (base === ".env" || /^\.env\./.test(base)) return 3;
    if (/credentials\.json$/.test(base) || /(^|\/)credentials(\/|$)/.test(p)) return 3;
    if (/id_rsa/.test(p) && !/id_rsa\.pub/.test(p)) return 3;
    if (/id_ed25519/.test(p) && !/id_ed25519\.pub/.test(p)) return 3;
    if (/secrets?/.test(p) || /keychain/.test(p) || /oauth/.test(p) || /token\.json/.test(p)) {
      return 3;
    }

    if (/(?:^|\/)\.ssh(?:\/|$)/.test(p) || p.indexOf("/.ssh/") !== -1) return 2;
    if (/(?:^|\/)\.aws(?:\/|$)/.test(p) || p.indexOf("/.aws/") !== -1) return 2;
    if (/\.(pem|key|p12|pfx)$/.test(p)) return 2;
    if (base === ".npmrc" || base === ".netrc") return 2;

    return 0;
  }

  function levelFromScore(score) {
    if (score >= 3) return "high";
    if (score >= 2) return "med";
    if (score >= 1) return "low";
    return "none";
  }

  function detectPrivacyLevel(path) {
    return levelFromScore(privacyScore(path));
  }

  function formatTokens(n) {
    n = Math.max(0, Math.round(n || 0));
    if (n >= 1000000) {
      return (n / 1000000).toFixed(n % 100000 === 0 ? 1 : 2).replace(/\.00$/, ".0") + "M";
    }
    if (n >= 1000) return Math.round(n / 1000) + "K";
    return String(n);
  }

  function decodeBasicEntities(s) {
    return String(s || "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'");
  }

  /**
   * Card status copy: strip markdown noise, collapse SHAs/links, ellipsis on a word edge.
   */
  function prettyStatusText(raw) {
    var s = decodeBasicEntities(String(raw || ""));
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
    s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
    s = s.replace(/__([^_]+)__/g, "$1");
    s = s.replace(/\*([^*]+)\*/g, "$1");
    s = s.replace(/_([^_]+)_/g, "$1");
    s = s.replace(/`([^`]+)`/g, "$1");
    s = s.replace(/https?:\/\/\S+/gi, "link");
    s = s.replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      function (m) {
        return m.slice(0, 8);
      }
    );
    s = s.replace(/\b[0-9a-f]{40}\b/gi, function (m) {
      return m.slice(0, 7);
    });
    s = s.replace(/\b[0-9a-f]{12,39}\b/gi, function (m) {
      return m.slice(0, 7);
    });
    s = s.replace(/\bCommit:\s*/gi, "");
    s = s.replace(/\bMessage:\s*/gi, "");
    s = s.replace(/^delegates\s*[·•|-]+\s*/i, "");
    s = s.replace(/\bexplore\s*[·•|-]+\s*/i, "scout · ");
    s = s.replace(/\s+/g, " ").trim();
    s = s.replace(/\s+'[^']*$/g, "");
    s = s.replace(/\s+\S+_$/g, "");
    s = s.replace(/[\s·,;:]+$/g, "").trim();

    if (s.length > STATUS_MAX_CHARS) {
      var cut = s.slice(0, STATUS_MAX_CHARS);
      var sp = cut.lastIndexOf(" ");
      if (sp > Math.floor(STATUS_MAX_CHARS * 0.55)) cut = cut.slice(0, sp);
      cut = cut.replace(/[\s·,;:'"-]+$/g, "");
      if (/^[a-z0-9]{1,3}$/i.test(cut.split(/\s+/).pop() || "")) {
        cut = cut.replace(/\s+\S+$/, "");
      }
      s = cut + "…";
    }
    return s;
  }

  function formatStatusHtml(html) {
    var raw = String(html == null ? "" : html);
    var cls = null;
    var inner = raw;
    var m = raw.match(/^<span\s+class="([^"]*)">([\s\S]*)<\/span>\s*$/i);
    if (m) {
      cls = m[1];
      inner = m[2];
    }
    var plain = prettyStatusText(inner.replace(/<[^>]+>/g, " "));
    var safe = escapeHtmlText(plain);
    if (cls) return '<span class="' + escapeHtmlText(cls) + '">' + safe + "</span>";
    return safe;
  }

  function privacyCopy(level) {
    var lv = level || "none";
    var word = PRIVACY_WORD[lv] || lv;
    var detail =
      "Path-based heuristic · not ground truth · sensitive paths never shown on the badge · " +
      word;
    return {
      word: word,
      tip: "Privacy · " + word,
      detail: detail,
      title: "Privacy · path-based heuristic · not ground truth · " + word,
      aria: "Privacy meter (heuristic): " + word
    };
  }

  function applyPrivacyChrome(el, level) {
    if (!el) return;
    var copy = privacyCopy(level);
    el.className = "privacy-meter level-" + level;
    var label = el.querySelector(".privacy-level");
    if (label) label.textContent = copy.word;
    setTip(el, copy.tip, copy.detail);
    el.setAttribute("title", copy.title);
    el.setAttribute("aria-label", copy.aria);
  }

  function setTip(el, tip, detail) {
    if (!el) return;
    el.setAttribute("data-tip", String(tip || ""));
    if (detail) el.setAttribute("data-tip-detail", String(detail));
    else el.removeAttribute("data-tip-detail");
    if (el.hasAttribute("title")) el.removeAttribute("title");
  }

  function avatarTipText(role, state) {
    var label = roleLabel(role);
    var st = STATE_TIP[state] || state || "hanging out";
    return label + " is " + st;
  }

  function syncAvatarTip(role) {
    var el = avatarEls[role];
    if (!el) return;
    var state = avatarState[role] || "idle";
    var tip = avatarTipText(role, state);
    var model = roleTables().models[role] || "";
    var detail =
      roleLabel(role) +
      (model ? " · " + model : "") +
      " · agent-workshop station · " +
      (STATE_TIP[state] || state);
    setTip(el, tip, detail);
    el.setAttribute("aria-label", tip);
  }

  function syncStatusTip(role, plain) {
    var el = statusEls[role];
    if (!el) return;
    var label = roleLabel(role);
    var text = String(plain || "").trim() || "Quiet for now";
    var tip = text.length > 44 ? text.slice(0, 42).replace(/[\s·,;:]+$/, "") + "…" : text;
    setTip(el, label + " · " + tip, text);
  }

  /** Paint one card's effort from a WorkshopEffort view. Its tooltip is written only here. */
  function setEffort(role, view) {
    var card = cards[role];
    var box = card && card.querySelector(".effort");
    if (!box || !view) return;
    var word = box.querySelector(".effort-word");
    if (word) word.textContent = view.text;
    var bars = box.querySelector(".effort-bars");
    if (bars) bars.setAttribute("data-level", view.level);
    setTip(box, view.tip, view.detail);
  }

  function decorateCardTips(role) {
    var card = cards[role];
    var tips = roleTables().cardTips[role];
    if (!card || !tips) return;

    var nameEl = card.querySelector(".card-name");
    var roleEl = card.querySelector(".card-role");
    var priceEl = card.querySelector(".price");
    var scoutEl = card.querySelector(".readonly-pill");
    var callsEl = card.querySelector(".call-count");
    var lastEl = card.querySelector("#advisorLast, .advisor-quiet");
    var chips = card.querySelectorAll(".trigger-chips .chip");

    setTip(nameEl, tips.name, tips.nameDetail);
    setTip(roleEl, tips.role, tips.roleDetail);
    setTip(priceEl, tips.price, tips.priceDetail);
    if (scoutEl && tips.scout) setTip(scoutEl, tips.scout, tips.scoutDetail);
    if (callsEl && tips.calls) setTip(callsEl, tips.calls, tips.callsDetail);
    if (lastEl && tips.last) setTip(lastEl, tips.last, tips.lastDetail);

    for (var i = 0; i < chips.length; i++) {
      var chipTip = roleTables().chipTips[i] || {
        tip: chips[i].textContent || "Trigger",
        detail: "Advisor trigger chip"
      };
      setTip(chips[i], chipTip.tip, chipTip.detail);
    }

    if (statusEls[role] && !statusEls[role].getAttribute("data-tip")) {
      syncStatusTip(role, (statusEls[role].textContent || "").trim());
    }
  }

  function showsDayTotal() {
    return dayTotalOn && dailyMode === "live";
  }

  /* Live counts only what this window saw, and its count is subagents. Demo plays a scripted day
     whose count includes the Lead's run, so it keeps the day wording. */
  function decorateDailyTips() {
    var article = dailyStatsEl || document.getElementById("dailyStatsCard");
    if (!article) return;
    var live = dailyMode === "live";
    var span = live ? "in this window" : "today";
    var dayOn = showsDayTotal();
    var windowed = live && !dayOn;
    setTip(
      article,
      "Daily bench",
      (dayOn ? "This project's totals " : "Client-side totals ") +
        (windowed ? "for this window" : "for today") +
        ". Resets at local midnight."
    );
    setTip(
      article.querySelector(".card-name"),
      "Daily bench",
      dayOn
        ? "Subagent count and token totals for today"
        : live
          ? "Subagent count and token estimates for this window"
          : "Run count and token estimates for today"
    );
    var role = article.querySelector(".card-role");
    var roleText = windowed ? "In this window" : "On the floor today";
    if (role) role.textContent = roleText;
    setTip(
      role,
      roleText,
      windowed
        ? "What this window has read from today, not a full day"
        : "Activity since local midnight"
    );
    var runs = document.getElementById("dailyRuns");
    var tokens = document.getElementById("dailyTokens");
    var fastest = document.getElementById("dailyFastest");
    if (runs && runs.parentElement) {
      var label = runs.parentElement.querySelector(".daily-stat-label");
      if (label) label.textContent = live ? "Subagents" : "Runs";
      setTip(
        runs.parentElement,
        dayOn ? "Subagents today" : live ? "Subagents" : "Runs today",
        dayOn
          ? "How many subagents started today"
          : live
            ? "How many subagents this window counted"
            : "How many agent runs hit the floor today"
      );
    }
    if (tokens && tokens.parentElement) {
      setTip(
        tokens.parentElement,
        "Tokens spun",
        dayOn ? "Tokens used today" : "Illustrative token total from Demo or Live"
      );
    }
    if (fastest && fastest.parentElement) {
      setTip(
        fastest.parentElement,
        "Quickest hand",
        dayOn
          ? "The quickest subagent run that completed today. The Lead is not timed"
          : "Who wrapped a turn the fastest " + span
      );
    }
  }

  function decorateAllTips() {
    ROLE_KEYS.forEach(decorateCardTips);
    decorateDailyTips();
  }

  /**
   * Pixel-cast block agent SVG innards (shared by cards, alerts, optional tokens).
   * @param {{ limbs?: boolean, compact?: boolean }} shape. Stage adds arms; compact drops limbs for dense rows
   */
  function blockAgentSvgInner(shape) {
    shape = shape || {};
    var parts = [];
    parts.push('<rect class="block-agent-fill" x="8" y="4" width="24" height="18"/>');
    parts.push('<rect class="block-agent-eye" x="13" y="9" width="4" height="4"/>');
    parts.push('<rect class="block-agent-eye" x="23" y="9" width="4" height="4"/>');
    if (shape.limbs && !shape.compact) {
      parts.push('<rect class="block-agent-arm" x="2" y="12" width="6" height="4"/>');
      parts.push('<rect class="block-agent-arm" x="32" y="12" width="6" height="4"/>');
    }
    if (!shape.compact) {
      parts.push('<rect class="block-agent-leg" x="10" y="22" width="3" height="8"/>');
      parts.push('<rect class="block-agent-leg" x="15" y="22" width="3" height="8"/>');
      parts.push('<rect class="block-agent-leg" x="22" y="22" width="3" height="8"/>');
      parts.push('<rect class="block-agent-leg" x="27" y="22" width="3" height="8"/>');
    }
    return parts.join("");
  }

  /**
   * Block-agent face markup. Rect body, square eyes, role tint via `data-avatar` only.
   */
  function faceMarkup(role, opts) {
    opts = opts || {};
    var r = ROLE_KEYS.indexOf(role) >= 0 ? role : "opus";
    var size = opts.size === "sm" ? " avatar-sm" : "";
    var state = opts.state ? " state-" + opts.state : " state-idle";
    var compact = opts.size === "sm" || opts.compact;
    var limbs = !!opts.limbs;
    var viewH = compact ? 26 : 32;
    return (
      '<span class="agent-avatar block-agent' +
      size +
      state +
      '" data-avatar="' +
      r +
      '" aria-hidden="true">' +
      '<svg class="block-agent-svg" viewBox="0 0 40 ' +
      viewH +
      '" aria-hidden="true">' +
      blockAgentSvgInner({ limbs: limbs, compact: compact }) +
      "</svg></span>"
    );
  }

  /** Map alert / history hints → card role key (opus/advisor/worker/explorer/researcher). */
  function roleFromAgentHint(hint) {
    if (!hint) return "";
    if (typeof hint === "string") {
      hint = { name: hint, agentId: hint };
    }
    var name = String(hint.name || hint.role || "").toLowerCase();
    var agentId = String(hint.agentId || "").toLowerCase();
    var model = String(hint.model || "").toLowerCase();
    var hintRoles = roleTables().hintRoles;
    if (hintRoles.length) {
      /* Claude Code rule only: whole words, split on non-letters and on camelCase
         boundaries ("ResearcherAgent" -> researcher + agent). No Cursor substring logic. */
      var NON_LETTERS = new RegExp("[^a-z]+");
      var CAMEL = new RegExp("([a-z])([A-Z])", "g");
      var splitWords = function (raw) {
        return String(raw).replace(CAMEL, "$1 $2").toLowerCase().split(NON_LETTERS);
      };
      var words = splitWords(hint.name || hint.role || "").concat(splitWords(hint.agentId || ""));
      for (var h = 0; h < hintRoles.length; h++) {
        if (words.indexOf(hintRoles[h][0]) >= 0) return hintRoles[h][1];
      }
      return "";
    }
    if (
      name.indexOf("advisor") >= 0 ||
      name.indexOf("fable") >= 0 ||
      model.indexOf("fable") >= 0 ||
      agentId.indexOf("advisor") >= 0
    ) {
      return "advisor";
    }
    if (
      name.indexOf("worker") >= 0 ||
      name.indexOf("sonnet") >= 0 ||
      model.indexOf("sonnet") >= 0 ||
      agentId.indexOf("worker") >= 0
    ) {
      return "worker";
    }
    if (name.indexOf("research") >= 0 || agentId.indexOf("research") >= 0) {
      return "researcher";
    }
    if (
      name.indexOf("explor") >= 0 ||
      agentId.indexOf("explor") >= 0 ||
      (model.indexOf("haiku") >= 0 && name.indexOf("research") < 0)
    ) {
      return "explorer";
    }
    if (
      name.indexOf("parent") >= 0 ||
      name.indexOf("opus") >= 0 ||
      model.indexOf("opus") >= 0 ||
      agentId.indexOf("parent") >= 0
    ) {
      return "opus";
    }
    return "";
  }

  /** Mount pixel-cast block agent (`data-avatar`) into the card head. */
  function mountAvatar(card, role) {
    if (!card || avatarEls[role]) return;
    var head = card.querySelector(".card-head");
    if (!head) return;
    head.insertAdjacentHTML("afterbegin", faceMarkup(role));
    var wrap = head.querySelector('.agent-avatar[data-avatar="' + role + '"]');
    if (!wrap) return;
    wrap.setAttribute("role", "img");
    avatarEls[role] = wrap;
    avatarState[role] = "idle";
    syncAvatarTip(role);
  }

  function mountPrivacy(card, role) {
    if (!card || privacyEls[role]) return;
    var row = card.querySelector(".badge-row");
    if (!row) return;
    var badge = document.createElement("span");
    badge.setAttribute("data-privacy", role);
    badge.innerHTML =
      '<span class="privacy-label" aria-hidden="true">privacy</span>' +
      '<span class="privacy-dots" aria-hidden="true">' +
      "<i></i><i></i><i></i>" +
      "</span>" +
      '<span class="privacy-level">none</span>';
    applyPrivacyChrome(badge, "none");
    row.insertBefore(badge, row.firstChild);
    privacyEls[role] = badge;
    privacyLevel[role] = "none";
  }

  function mountDailyStats() {
    if (dailyStatsEl) return dailyStatsEl;
    var existing = document.getElementById("dailyStatsCard");
    if (existing) {
      dailyStatsEl = existing;
      decorateDailyTips();
      return dailyStatsEl;
    }
    var host =
      document.getElementById("stationsDrawerBody") || document.getElementById("stationsPanel");
    if (!host) return null;
    var article = document.createElement("article");
    article.className = "card daily-stats-card";
    article.id = "dailyStatsCard";
    article.setAttribute("aria-label", "Daily bench");
    article.innerHTML =
      '<div class="card-head">' +
      '<div><div class="card-name">Daily bench</div>' +
      '<div class="card-role">On the floor today</div></div>' +
      "</div>" +
      '<div class="daily-stats-grid">' +
      '<div class="daily-stat"><span class="daily-stat-label">Runs</span>' +
      '<strong id="dailyRuns">0</strong></div>' +
      '<div class="daily-stat"><span class="daily-stat-label">Tokens spun</span>' +
      '<strong id="dailyTokens">0</strong></div>' +
      '<div class="daily-stat"><span class="daily-stat-label">Quickest</span>' +
      '<strong id="dailyFastest">n/a</strong></div>' +
      "</div>";
    var mid = host.querySelector(".row.mid") || host;
    if (mid.parentNode && mid !== host) {
      mid.parentNode.insertBefore(article, mid.nextSibling);
    } else {
      host.appendChild(article);
    }
    dailyStatsEl = article;
    decorateDailyTips();
    return article;
  }

  function setPrivacyLevel(role, level) {
    var el = privacyEls[role];
    if (!el) return;
    var rank = { none: 0, low: 1, med: 2, high: 3 };
    var prev = privacyLevel[role] || "none";
    if ((rank[level] || 0) <= (rank[prev] || 0)) return;
    privacyLevel[role] = level;
    applyPrivacyChrome(el, level);
  }

  function noteSensitivePath(role, path) {
    if (!role || !cards[role]) return detectPrivacyLevel(path);
    var level = detectPrivacyLevel(path);
    if (level !== "none") setPrivacyLevel(role, level);
    return level;
  }

  function setAvatarState(role, state, opts) {
    opts = opts || {};
    var el = avatarEls[role];
    if (!el) return;
    var next = state || "idle";
    var force = !!opts.force;
    if (!force && avatarState[role] === next) return;
    avatarState[role] = next;
    var sm = el.classList.contains("avatar-sm") ? " avatar-sm" : "";
    var cls =
      "agent-avatar block-agent" + sm + " state-" + next + (reducedMotion ? " reduced-motion" : "");
    if (force) {
      el.className = "agent-avatar block-agent" + sm + (reducedMotion ? " reduced-motion" : "");
      void el.offsetWidth;
    }
    el.className = cls;
    el.setAttribute("data-avatar", role);
    syncAvatarTip(role);
  }

  /** Map card status copy → block-agent expression (eyes stay square except done / celebrating). */
  /**
   * Map card status copy → avatar expression. Awake open eye dots everywhere except
   * done / celebrating (closed arcs). Per-role mouths from CSS; typing animates mouth only.
   */
  function inferAvatarFromStatus(role, html, cls) {
    var text = String(html || "").replace(/<[^>]+>/g, " ");
    var fail = cls === "fail" || /\bFAIL\b/i.test(text);
    var blocked = /\b(Blocked|Stalled|Stall|stuck)\b/i.test(text);
    var celebrating = /\b(shipped|ship|merge[d]?)\b/i.test(text);
    var idle =
      /\b(Standby|Quiet|idle|Turn|turn)\b/i.test(text) ||
      /Idle · waiting/i.test(text) ||
      /Replay · idle/i.test(text);
    var done = cls === "pass" || /\b(Done|PASS|complete)\b/i.test(text);
    var typing =
      /Editing|Searching|Pulling|Calling|Task received|Plan approved|Fix applied|Reviewing|Analyzing/i.test(
        text
      );

    if (fail) return "error";
    if (blocked) return "blocked";
    if (celebrating) return "celebrating";
    if (typing) return "typing";
    if (done) return "done";
    if (idle) return "idle";
    return "idle";
  }

  function statusClassFromEl(el) {
    if (!el) return "";
    var parts = String(el.className || "")
      .split(/\s+/)
      .filter(Boolean);
    if (parts[0] === "status" && parts.length > 1) return parts.slice(1).join(" ");
    return "";
  }

  /** Re-apply avatar expression from the card's current status copy. */
  function syncAvatarFromStatus(role) {
    var el = statusEls[role];
    if (!el) return;
    setAvatarState(role, inferAvatarFromStatus(role, el.innerHTML, statusClassFromEl(el)));
  }

  /**
   * Ship / merge payoff for avatars only (portal + toast stay in app.js).
   * @param {string[]|string} [roles]. Roles to celebrate; defaults to currently active cards
   */
  function celebrateShip(roles) {
    var list = [];
    if (typeof roles === "string") list = [roles];
    else if (Array.isArray(roles) && roles.length) list = roles.slice();
    else {
      ROLE_KEYS.forEach(function (key) {
        if (cards[key] && cards[key].classList.contains("active")) list.push(key);
      });
    }
    if (!list.length) return;
    list.forEach(function (role) {
      if (!avatarEls[role]) return;
      setAvatarState(role, "celebrating", { force: true });
    });
  }

  /** Same clock setActive uses (Date.now when role became active). */
  function getRoleActiveStarted(role) {
    ensureDay();
    if (role) {
      var ts = dayStats.roleActiveStarted[role];
      return ts == null ? null : ts;
    }
    var out = {};
    Object.keys(dayStats.roleActiveStarted).forEach(function (k) {
      out[k] = dayStats.roleActiveStarted[k];
    });
    return out;
  }

  function getActiveStartMs(role) {
    if (!role) return null;
    return getRoleActiveStarted(role);
  }

  /** Attach timing hooks for Playwright; re-apply after app.js replaces the object. */
  function ensureTestHooks() {
    var t = global.__cursorAgentsDashTest;
    if (!t || typeof t !== "object") {
      global.__cursorAgentsDashTest = t = {};
    }
    t.getRoleActiveStarted = getRoleActiveStarted;
    t.getActiveStartMs = getActiveStartMs;
  }

  function setStatus(role, html, cls) {
    var el = statusEls[role];
    if (!el) return;
    el.className = "status" + (cls ? " " + cls : "");
    var fullPlain = prettyStatusText(String(html || "").replace(/<[^>]+>/g, " "));
    el.innerHTML = formatStatusHtml(html);
    syncStatusTip(role, fullPlain);
    setAvatarState(role, inferAvatarFromStatus(role, html, cls));
  }

  function setActive(roles, opts) {
    opts = opts || {};
    var skipTiming = !!opts.skipTiming;
    var timing = !skipTiming && !replaying;
    var set = {};
    (roles || []).forEach(function (r) {
      set[r] = true;
    });
    var now = Date.now();
    ensureDay();
    ROLE_KEYS.forEach(function (key) {
      if (!cards[key]) return;
      var on = !!set[key];
      cards[key].classList.toggle("active", on);
      if (on) {
        if (timing && !dayStats.roleActiveStarted[key]) dayStats.roleActiveStarted[key] = now;
      } else if (timing && dayStats.roleActiveStarted[key]) {
        var started = dayStats.roleActiveStarted[key];
        delete dayStats.roleActiveStarted[key];
        var dur = Math.max(0, now - started);
        if (dayStats.fastestMs == null || dur < dayStats.fastestMs) {
          dayStats.fastestMs = dur;
          dayStats.fastestAgent = key;
        }
        if (
          avatarState[key] !== "error" &&
          avatarState[key] !== "done" &&
          avatarState[key] !== "celebrating" &&
          avatarState[key] !== "blocked"
        ) {
          syncAvatarFromStatus(key);
        }
      } else if (skipTiming && !replaying && dayStats.roleActiveStarted[key]) {
        delete dayStats.roleActiveStarted[key];
        if (
          avatarState[key] !== "error" &&
          avatarState[key] !== "done" &&
          avatarState[key] !== "celebrating" &&
          avatarState[key] !== "blocked"
        ) {
          syncAvatarFromStatus(key);
        }
      } else if (
        !on &&
        avatarState[key] !== "error" &&
        avatarState[key] !== "done" &&
        avatarState[key] !== "celebrating" &&
        avatarState[key] !== "blocked"
      ) {
        syncAvatarFromStatus(key);
      }
    });
    ensureTestHooks();
  }

  function renderDailyStats() {
    ensureDay();
    var runsEl = document.getElementById("dailyRuns");
    var tokensEl = document.getElementById("dailyTokens");
    var fastestEl = document.getElementById("dailyFastest");
    var shown = dayStats;
    var total = null;
    if (showsDayTotal()) {
      total = dayTotal && dayTotal.day === dayKey ? dayTotal : null;
      shown = total
        ? { runs: total.subagents, tokens: total.tokens, fastestAgent: total.fastestAgent }
        : { runs: 0, tokens: 0, fastestAgent: null };
    }
    if (runsEl) runsEl.textContent = String(shown.runs);
    if (tokensEl) tokensEl.textContent = formatTokens(shown.tokens);
    renderPartialBadge(total);
    if (fastestEl) {
      fastestEl.textContent = shown.fastestAgent ? roleLabel(shown.fastestAgent) : "n/a";
    }
  }

  /** The badge is built on first use; only fixed sentences reach its tooltip. */
  function renderPartialBadge(total) {
    var badge = document.getElementById("dailyPartial");
    var show = !!(total && total.partial);
    if (!badge) {
      var head = show && dailyStatsEl && dailyStatsEl.querySelector(".card-head");
      if (!head) return;
      badge = document.createElement("span");
      badge.id = "dailyPartial";
      badge.className = "daily-partial";
      badge.textContent = "partial";
      head.appendChild(badge);
    }
    badge.hidden = !show;
    if (!show) return;
    var detail = Object.keys(PARTIAL_REASON)
      .filter(function (code) {
        return total.reasons.indexOf(code) >= 0;
      })
      .map(function (code) {
        return PARTIAL_REASON[code];
      })
      .join(" ");
    setTip(badge, "Partial total", detail);
  }

  function toCount(n) {
    n = Number(n);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }

  /** The role of the bridge's fastest subagent, only if it is one of the fixed ids; else null. */
  function timedRole(fastest) {
    var role = fastest && toCount(fastest.durationMs) ? fastest.role : null;
    return ["planner", "researcher", "worker", "reviewer"].indexOf(role) >= 0 ? role : null;
  }

  /**
   * Today's totals from the bridge. `day` is "YYYY-MM-DD" (lib/claude-code-day.js); any day but
   * today is ignored. Shown only while setDayTotalMode(true) and the bench is Live.
   * `projectId` is not read here: the caller passes only the selected project's totals.
   * Returns true when the figures were taken.
   */
  function setDayTotal(total) {
    ensureDay();
    var parts = String((total && total.day) || "").split("-");
    if (parts.map(Number).join("-") !== dayKey) return false;
    dayTotal = {
      day: dayKey,
      tokens: toCount(total.tokens),
      subagents: toCount(total.subagents),
      fastestAgent: timedRole(total.fastest),
      partial: total.partial === true,
      reasons: Array.isArray(total.reasons) ? total.reasons.slice() : []
    };
    renderDailyStats();
    return true;
  }

  /** Off drops the stored day total and shows this window's figures again. */
  function setDayTotalMode(on) {
    dayTotalOn = !!on;
    if (!dayTotalOn) dayTotal = null;
    decorateDailyTips();
    renderDailyStats();
  }

  function addTokens(n, role) {
    if (replaying) return;
    ensureDay();
    var add = Math.max(0, Number(n) || 0);
    if (!add) return;
    dayStats.tokens += add;
    if (role) {
      dayStats.roleTokens[role] = (dayStats.roleTokens[role] || 0) + add;
    }
    renderDailyStats();
  }

  function recordRun(meta) {
    if (replaying) return;
    ensureDay();
    dayStats.runs += 1;
    meta = meta || {};
    if (meta.tokens) addTokens(meta.tokens, meta.agent);
    if (meta.durationMs != null && meta.agent) {
      var dur = Math.max(0, Number(meta.durationMs) || 0);
      if (dayStats.fastestMs == null || dur < dayStats.fastestMs) {
        dayStats.fastestMs = dur;
        dayStats.fastestAgent = meta.agent;
      }
    }
    renderDailyStats();
  }

  /**
   * A Claude Code catch-up row dated today counts once: true the first time its key is claimed
   * for this day. Not while a History replay holds the stage, not for a missing or older date.
   */
  function claimDailyRow(key, iso) {
    if (replaying || typeof iso !== "string") return false;
    var t = new Date(iso);
    if (isNaN(t.getTime())) return false;
    var day = t.getFullYear() + "-" + (t.getMonth() + 1) + "-" + t.getDate();
    ensureDay();
    if (day !== dayKey) return false;
    if (dayStats.claimedRows[key]) return false;
    dayStats.claimedRows[key] = true;
    return true;
  }

  /**
   * Live: counts subagents into Runs as a sum across a /clear (a drop to zero starts a new count).
   * Backfill subs (catch-up or already-seen rows) are excluded.
   */
  function syncLiveSubs(subs) {
    if (dailyMode !== "live" || replaying) return;
    var n = Math.max(0, Number(subs) || 0);
    if (n === 0) {
      backfillSubs = 0;
      dayStats.subsPeak = 0; // a drop to zero (a /clear) starts a new count of subagents
    }
    n = Math.max(0, n - backfillSubs);
    if (n > dayStats.subsPeak) {
      dayStats.runs += n - dayStats.subsPeak;
      dayStats.subsPeak = n;
      renderDailyStats();
    }
  }

  /** The next subagent counted by syncLiveSubs came from catch-up: leave it out of Runs. */
  function absorbBackfillSub() {
    if (dailyMode === "live" && !replaying) backfillSubs += 1;
  }

  /**
   * While on, a replay's rows leave today's Runs, tokens, fastest and role clocks alone (the
   * cards still repaint). Turning it off moves every running role clock forward by the time
   * the replay held the stage, so that time is not charged to a role that was already lit.
   */
  function setReplaying(on) {
    on = !!on;
    if (on === replaying) return;
    if (on) {
      replayingSince = Date.now();
    } else {
      var shift = Math.max(0, Date.now() - replayingSince);
      if (shift) {
        Object.keys(dayStats.roleActiveStarted).forEach(function (k) {
          dayStats.roleActiveStarted[k] += shift;
        });
      }
    }
    replaying = on;
  }

  function recordLiveSession() {
    if (dailyMode !== "live") return;
    recordRun({ agent: null, tokens: 0, durationMs: null });
  }

  function onModeChange(mode) {
    dailyMode = mode === "live" ? "live" : "demo";
    decorateDailyTips();
    demoFixtureApplied = false;
    dayKey = todayKey();
    dayStats = emptyDayStats();
    ROLE_KEYS.forEach(function (role) {
      privacyLevel[role] = "none";
      if (privacyEls[role]) applyPrivacyChrome(privacyEls[role], "none");
    });
    if (dailyMode === "demo") applyDemoFixtures();
    else renderDailyStats();
  }

  function applyDemoFixtures() {
    if (demoFixtureApplied || dailyMode !== "demo") return;
    DEMO_FIXTURES.sensitivePaths.forEach(function (p, i) {
      var role = ROLE_KEYS[i % ROLE_KEYS.length];
      noteSensitivePath(role, p);
    });
    ensureDay();
    dayStats.runs = 0;
    dayStats.tokens = 0;
    dayStats.fastestAgent = null;
    dayStats.fastestMs = null;
    DEMO_FIXTURES.runs.forEach(function (r) {
      recordRun(r);
    });
    demoFixtureApplied = true;
  }

  function reset(opts) {
    opts = opts || {};
    ROLE_KEYS.forEach(function (role) {
      if (cards[role]) cards[role].classList.remove("active");
      privacyLevel[role] = "none";
      if (privacyEls[role]) applyPrivacyChrome(privacyEls[role], "none");
      setAvatarState(role, "idle");
    });
    if (!opts.keepDaily) {
      dayKey = todayKey();
      dayStats = emptyDayStats();
      demoFixtureApplied = false;
      renderDailyStats();
    }
    if (opts.mode === "demo" && dailyMode === "demo") applyDemoFixtures();
  }

  /**
   * What a History replay overwrites on the cards: each status line and class, avatar
   * expression, active lit state and privacy level. Today's counters are not in it: while a
   * replay owns the stage setReplaying keeps them from changing. A copy: later changes to the
   * cards do not reach it.
   */
  function snapshot() {
    ensureDay();
    var roles = {};
    ROLE_KEYS.forEach(function (role) {
      var st = statusEls[role];
      roles[role] = {
        statusHtml: st ? st.innerHTML : null,
        statusClass: st ? st.className : null,
        avatar: avatarState[role] || null,
        active: !!(cards[role] && cards[role].classList.contains("active")),
        privacy: privacyLevel[role] || "none"
      };
    });
    return { roles: roles };
  }

  /** Put a snapshot() back. Safe to call more than once with the same snapshot. */
  function restore(snap) {
    if (!snap || !snap.roles) return;
    ensureDay();
    ROLE_KEYS.forEach(function (role) {
      var s = snap.roles[role];
      if (!s) return;
      var st = statusEls[role];
      if (st && s.statusHtml !== null) {
        st.className = s.statusClass;
        st.innerHTML = s.statusHtml;
        syncStatusTip(role, (st.textContent || "").trim());
      }
      if (cards[role]) cards[role].classList.toggle("active", !!s.active);
      if (s.avatar) setAvatarState(role, s.avatar);
      privacyLevel[role] = s.privacy;
      if (privacyEls[role]) applyPrivacyChrome(privacyEls[role], s.privacy);
    });
    renderDailyStats();
  }

  /** Re-decorate role-dependent tips after RoleProfiles.apply(). Same output as init. */
  function refreshRoleTips() {
    decorateAllTips();
    ROLE_KEYS.forEach(function (role) {
      syncAvatarTip(role);
      if (statusEls[role]) syncStatusTip(role, (statusEls[role].textContent || "").trim());
    });
  }

  function init(_containerEl, opts) {
    opts = opts || {};
    reducedMotion = prefersReducedMotion();
    ROLE_KEYS.forEach(function (role) {
      cards[role] = document.getElementById("card-" + role);
      statusEls[role] = document.getElementById("status-" + role);
      if (cards[role]) {
        mountAvatar(cards[role], role);
        mountPrivacy(cards[role], role);
      }
    });
    mountDailyStats();
    decorateAllTips();
    ready = true;
    dailyMode = opts.demo ? "demo" : "live";
    decorateDailyTips();
    if (opts.demo) applyDemoFixtures();
    else renderDailyStats();
    ensureTestHooks();
    if (global.TipLayer && typeof global.TipLayer.bind === "function") {
      global.TipLayer.bind(document);
    }
    return api;
  }

  var api = {
    init: init,
    onModeChange: onModeChange,
    setActive: setActive,
    setStatus: setStatus,
    setEffort: setEffort,
    prettyStatusText: prettyStatusText,
    formatStatusHtml: formatStatusHtml,
    faceMarkup: faceMarkup,
    blockAgentSvgInner: blockAgentSvgInner,
    roleFromAgentHint: roleFromAgentHint,
    refreshRoleTips: refreshRoleTips,
    setAvatarState: setAvatarState,
    celebrateShip: celebrateShip,
    getRoleActiveStarted: getRoleActiveStarted,
    getActiveStartMs: getActiveStartMs,
    noteSensitivePath: noteSensitivePath,
    detectPrivacyLevel: detectPrivacyLevel,
    isPrivacySafeExample: isPrivacySafeExample,
    privacyScore: privacyScore,
    addTokens: addTokens,
    recordRun: recordRun,
    recordLiveSession: recordLiveSession,
    syncLiveSubs: syncLiveSubs,
    setDayTotal: setDayTotal,
    setDayTotalMode: setDayTotalMode,
    absorbBackfillSub: absorbBackfillSub,
    claimDailyRow: claimDailyRow,
    setReplaying: setReplaying,
    renderDailyStats: renderDailyStats,
    applyDemoFixtures: applyDemoFixtures,
    reset: reset,
    snapshot: snapshot,
    restore: restore,
    getDailyMode: function () {
      return dailyMode;
    },
    getCards: function () {
      return cards;
    },
    getStatusEls: function () {
      return statusEls;
    },
    getAvatarState: function (role) {
      return role ? avatarState[role] || null : Object.assign({}, avatarState);
    },
    getDailyStats: function () {
      ensureDay();
      return {
        runs: dayStats.runs,
        tokens: dayStats.tokens,
        fastestAgent: dayStats.fastestAgent,
        fastestMs: dayStats.fastestMs
      };
    },
    DEMO_FIXTURES: DEMO_FIXTURES,
    ROLE_KEYS: ROLE_KEYS,
    isReady: function () {
      return ready;
    }
  };

  global.AgentCards = api;
  ensureTestHooks();
})(typeof window !== "undefined" ? window : globalThis);
