/**
 * Cursor Agents · Insights panel
 * Self-contained: window.Insights.init(containerEl, { demo })
 * Demo loads test/fixtures/history-demo.json (with inlined fallback).
 * Live fetches GET /api/history?since=&session=
 */
(function (global) {
  "use strict";

  var escapeHtml = global.SafeHtml.escapeHtml;

  /* Spend limit, model order and the fallback price table */
  var CONFIG = {
    /**
     * USD per 1M tokens. The fallback: priceBucket prices through the Bill's one cost function
     * (dashboard/bill-math.js bucketCost) for opus, fable, sonnet and haiku whenever bill-math is
     * loaded; these rows price the
     * same models without it (test/unit/insights-prices.test.js pins them equal) and the `auto`
     * model, which the Bill has no rate for.
     */
    prices: {
      opus: { in: 4.0, out: 20.0 },
      fable: { in: 8.0, out: 40.0 },
      sonnet: { in: 2.0, out: 10.0 },
      haiku: { in: 0.1, out: 0.5 },
      auto: { in: 1.0, out: 5.0 }
    },
    /** Soft monthly spend cap used for forecast projection */
    limitUsd: 50,
    /** Models ranked cheapest → dearest (for suggestions / what-if) */
    cheaperOrder: ["auto", "haiku", "sonnet", "opus", "fable"],
    /** Basename used when resolving demo fixture URLs from the page location */
    fixtureName: "history-demo.json"
  };

  /** Pixel-cast empty-state face (shared AgentCards markup when available). */
  function emptyBlockFace() {
    if (global.AgentCards && typeof global.AgentCards.faceMarkup === "function") {
      return global.AgentCards.faceMarkup("opus", { size: "sm", compact: true });
    }
    return '<span class="insights-empty-face" aria-hidden="true"></span>';
  }

  var DEMO_HISTORY = {
    events: [
      {
        ts: "2026-10-09T14:00:00.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-parent",
        parentId: null,
        name: "Parent",
        model: "opus",
        type: "spawn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:00:05.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-parent",
        parentId: null,
        name: "Parent",
        model: "opus",
        type: "turn",
        inputTokens: 18000,
        outputTokens: 4200,
        files: ["dashboard/app.js"]
      },
      {
        ts: "2026-10-09T14:00:20.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-advisor",
        parentId: "agent-parent",
        name: "Advisor",
        model: "fable",
        type: "spawn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:00:35.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-advisor",
        parentId: "agent-parent",
        name: "Advisor",
        model: "fable",
        type: "turn",
        inputTokens: 12000,
        outputTokens: 3800,
        files: []
      },
      {
        ts: "2026-10-09T14:00:50.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-advisor",
        parentId: "agent-parent",
        name: "Advisor",
        model: "fable",
        type: "done",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:01:00.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-explorer",
        parentId: "agent-parent",
        name: "Explorer",
        model: "haiku",
        type: "spawn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:01:15.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-explorer",
        parentId: "agent-parent",
        name: "Explorer",
        model: "haiku",
        type: "turn",
        inputTokens: 420000,
        outputTokens: 18000,
        files: ["live-bridge.js", "README.md"]
      },
      {
        ts: "2026-10-09T14:01:40.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-explorer",
        parentId: "agent-parent",
        name: "Explorer",
        model: "haiku",
        type: "done",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:02:00.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-researcher",
        parentId: "agent-parent",
        name: "Researcher",
        model: "sonnet",
        type: "spawn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:02:20.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-researcher",
        parentId: "agent-parent",
        name: "Researcher",
        model: "sonnet",
        type: "turn",
        inputTokens: 8500,
        outputTokens: 1200,
        files: ["package.json"]
      },
      {
        ts: "2026-10-09T14:02:35.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-researcher",
        parentId: "agent-parent",
        name: "Researcher",
        model: "sonnet",
        type: "done",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:03:00.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-worker",
        parentId: "agent-parent",
        name: "Worker",
        model: "opus",
        type: "spawn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T14:03:25.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-worker",
        parentId: "agent-parent",
        name: "Worker",
        model: "opus",
        type: "turn",
        inputTokens: 22000,
        outputTokens: 9000,
        files: ["dashboard/styles.css"]
      },
      {
        ts: "2026-10-09T14:04:00.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-worker",
        parentId: "agent-parent",
        name: "Worker",
        model: "opus",
        type: "done",
        inputTokens: 0,
        outputTokens: 0,
        files: ["dashboard/styles.css"]
      },
      {
        ts: "2026-10-09T14:04:30.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-parent",
        parentId: null,
        name: "Parent",
        model: "opus",
        type: "turn",
        inputTokens: 14000,
        outputTokens: 3500,
        files: []
      },
      {
        ts: "2026-10-09T14:05:00.000Z",
        sessionId: "sess-demo-01",
        agentId: "agent-parent",
        parentId: null,
        name: "Parent",
        model: "opus",
        type: "done",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T15:10:00.000Z",
        sessionId: "sess-demo-02",
        agentId: "agent-parent-2",
        parentId: null,
        name: "Parent",
        model: "opus",
        type: "spawn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T15:10:10.000Z",
        sessionId: "sess-demo-02",
        agentId: "agent-parent-2",
        parentId: null,
        name: "Parent",
        model: "opus",
        type: "turn",
        inputTokens: 9000,
        outputTokens: 2100,
        files: []
      },
      {
        ts: "2026-10-09T15:10:30.000Z",
        sessionId: "sess-demo-02",
        agentId: "agent-scan",
        parentId: "agent-parent-2",
        name: "File scan",
        model: "fable",
        type: "spawn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T15:10:45.000Z",
        sessionId: "sess-demo-02",
        agentId: "agent-scan",
        parentId: "agent-parent-2",
        name: "File scan",
        model: "fable",
        type: "turn",
        inputTokens: 6000,
        outputTokens: 800,
        files: ["eslint.config.js"]
      },
      {
        ts: "2026-10-09T15:11:00.000Z",
        sessionId: "sess-demo-02",
        agentId: "agent-scan",
        parentId: "agent-parent-2",
        name: "File scan",
        model: "fable",
        type: "done",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      },
      {
        ts: "2026-10-09T15:11:20.000Z",
        sessionId: "sess-demo-02",
        agentId: "agent-parent-2",
        parentId: null,
        name: "Parent",
        model: "opus",
        type: "done",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      }
    ]
  };

  /** Session id of the Claude Code rows the page applied live (never a transcript's own id). */
  var LIVE_SESSION_ID = "live-session";

  function normalizeModel(model) {
    var m = String(model || "")
      .toLowerCase()
      .trim();
    if (CONFIG.prices[m]) return m;
    if (m.indexOf("opus") >= 0) return "opus";
    if (m.indexOf("fable") >= 0 || m.indexOf("advisor") >= 0) return "fable";
    if (m.indexOf("sonnet") >= 0) return "sonnet";
    if (m.indexOf("haiku") >= 0) return "haiku";
    if (m.indexOf("auto") >= 0) return "auto";
    return "opus";
  }

  /**
   * Cost of a token bucket ({ in, out, cacheRead, cacheWrite, long }) at a model. The Bill's own
   * cost function (bill-math.js bucketCost) whenever it is loaded and knows the model: one formula
   * for the Bill and Insights, cache rates and the Haiku long tier included. Otherwise (no
   * bill-math, or Auto, which has no cache rates) the fallback table prices all input at the
   * input rate.
   */
  function priceBucket(model, bucket) {
    var bm = global.WorkshopBillMath;
    var key = normalizeModel(model);
    if (bm && bm.RATES && bm.RATES[key]) return bm.bucketCost(key, bucket);
    var rates = CONFIG.prices[key] || CONFIG.prices.opus;
    var b = bucket || {};
    return (inputOf(b) / 1e6) * rates.in + (tokenPart(b.out) / 1e6) * rates.out;
  }

  function tokenPart(v) {
    return typeof v === "number" && isFinite(v) && v > 0 ? v : 0;
  }

  function costFor(model, inn, out) {
    return priceBucket(model, { in: Math.max(0, inn || 0), out: Math.max(0, out || 0) });
  }

  function emptyTokens() {
    var bm = global.WorkshopBillMath;
    return bm ? bm.emptyBucket() : { in: 0, out: 0, cacheRead: 0, cacheWrite: 0 };
  }

  /** Add a row's usage parts or another bucket into a bucket (bill-math addParts when loaded). */
  function addTokens(into, from) {
    var bm = global.WorkshopBillMath;
    if (bm) return bm.addParts(into, from);
    ["in", "out", "cacheRead", "cacheWrite"].forEach(function (part) {
      into[part] = tokenPart(into[part]) + tokenPart(from && from[part]);
    });
  }

  /** Total input of a bucket: uncached + cache read + cache write. */
  function inputOf(bucket) {
    var b = bucket || {};
    return tokenPart(b.in) + tokenPart(b.cacheRead) + tokenPart(b.cacheWrite);
  }

  /**
   * The bucket an agent, event or total is priced from: its tokens bucket (live Claude Code:
   * cache parts and long share) or, without one (Demo, Cursor), its input/output counts.
   */
  function tokensOf(x) {
    if (x && x.tokens && typeof x.tokens === "object") return x.tokens;
    var counts = {
      in: Math.max(0, (x && x.inputTokens) || 0),
      out: Math.max(0, (x && x.outputTokens) || 0)
    };
    /* One event is one row: like the Bill, its own size decides the Haiku long tier. */
    var bm = global.WorkshopBillMath;
    return bm ? bm.usageParts(counts) : counts;
  }

  /**
   * Money as the Bill shows it (bill-math.js formatMoney: three decimals below a cent), so every
   * Insights figure renders like the Bill. Values are stored and summed at full precision; only
   * this rounds. Without bill-math (the test harness) the same rule runs locally.
   */
  function formatMoney(n) {
    if (!isFinite(n)) return "$n/a";
    var bm = global.WorkshopBillMath;
    if (bm && typeof bm.formatMoney === "function") return bm.formatMoney(n);
    if (n < 0) n = 0;
    if (n > 0 && n < 0.01) return "$" + n.toFixed(3);
    return "$" + n.toFixed(2);
  }

  function formatTokens(n) {
    n = Math.round(n || 0);
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
    return String(n);
  }

  function sortEvents(events) {
    return (events || []).slice().sort(function (a, b) {
      /* Claude Code session events: ISO time, then the server's order (their ts is a clock). */
      if (a.iso && b.iso && a.replay === true && b.replay === true) {
        var ia = Date.parse(a.iso) || 0;
        var ib = Date.parse(b.iso) || 0;
        if (ia !== ib) return ia - ib;
        return (Number(a.id) || 0) - (Number(b.id) || 0);
      }
      var ta = Date.parse(a.ts) || 0;
      var tb = Date.parse(b.ts) || 0;
      if (ta !== tb) return ta - tb;
      return String(a.agentId || "").localeCompare(String(b.agentId || ""));
    });
  }

  function sessionIds(events) {
    var seen = {};
    var ids = [];
    sortEvents(events).forEach(function (ev) {
      var id = ev.sessionId || "unknown";
      if (!seen[id]) {
        seen[id] = true;
        ids.push(id);
      }
    });
    return ids;
  }

  /** Session with the most recent event timestamp (last activity). */
  function latestSessionIdFromEvents(events) {
    var lastBySession = {};
    sortEvents(events).forEach(function (ev) {
      var id = ev.sessionId || "unknown";
      lastBySession[id] = Date.parse(ev.ts) || 0;
    });
    var best = "";
    var bestT = -1;
    Object.keys(lastBySession).forEach(function (id) {
      if (lastBySession[id] >= bestT) {
        bestT = lastBySession[id];
        best = id;
      }
    });
    return best;
  }

  function filterSession(events, sessionId) {
    if (!sessionId) return sortEvents(events);
    return sortEvents(events).filter(function (ev) {
      return ev.sessionId === sessionId;
    });
  }

  function usageByModel(events) {
    var usage = {};
    var tokens = {};
    Object.keys(CONFIG.prices).forEach(function (k) {
      usage[k] = { in: 0, out: 0, cost: 0 };
      tokens[k] = emptyTokens();
    });
    (events || []).forEach(function (ev) {
      if (ev.type !== "turn") return;
      var m = normalizeModel(ev.model);
      if (!usage[m]) usage[m] = { in: 0, out: 0, cost: 0 };
      if (!tokens[m]) tokens[m] = emptyTokens();
      /* in is the input figure (cache included when the event carries a tokens bucket) */
      usage[m].in += ev.inputTokens || 0;
      usage[m].out += ev.outputTokens || 0;
      addTokens(tokens[m], tokensOf(ev));
    });
    Object.keys(usage).forEach(function (m) {
      usage[m].cost = priceBucket(m, tokens[m]);
    });
    return usage;
  }

  function totalCost(events) {
    var u = usageByModel(events);
    return Object.keys(u).reduce(function (sum, m) {
      return sum + u[m].cost;
    }, 0);
  }

  function forecast(events, limitUsd) {
    var limit = limitUsd == null ? CONFIG.limitUsd : limitUsd;
    var sorted = sortEvents(events);
    var spend = totalCost(sorted);
    var first = sorted.length ? Date.parse(sorted[0].ts) : NaN;
    var last = sorted.length ? Date.parse(sorted[sorted.length - 1].ts) : NaN;
    var spanMs = isFinite(first) && isFinite(last) ? Math.max(last - first, 0) : 0;
    var spanDays = spanMs > 0 ? spanMs / 86400000 : 0;
    if (sorted.length && spanDays < 1) spanDays = 1;
    var usdPerDay = spanDays > 0 ? spend / spanDays : 0;
    var remaining = Math.max(0, limit - spend);
    var daysToLimit = usdPerDay > 0 ? remaining / usdPerDay : Infinity;
    var hitAt = null;
    if (isFinite(daysToLimit) && isFinite(last)) {
      hitAt = new Date(last + daysToLimit * 86400000).toISOString();
    }
    return {
      spend: spend,
      limit: limit,
      remaining: remaining,
      spanDays: spanDays,
      usdPerDay: usdPerDay,
      daysToLimit: daysToLimit,
      hitAt: hitAt,
      usage: usageByModel(sorted)
    };
  }

  function agentSummaries(events) {
    var byId = {};
    sortEvents(events).forEach(function (ev) {
      var id = ev.agentId || "unknown";
      if (!byId[id]) {
        byId[id] = {
          agentId: id,
          parentId: ev.parentId == null ? null : ev.parentId,
          name: ev.name || id,
          model: normalizeModel(ev.model),
          files: [],
          inputTokens: 0,
          outputTokens: 0,
          /* priced per turn, so each turn keeps its own Haiku tier */
          tokens: emptyTokens(),
          types: {},
          done: false,
          error: false
        };
      }
      var a = byId[id];
      if (ev.name) a.name = ev.name;
      if (ev.model) a.model = normalizeModel(ev.model);
      if (ev.parentId != null) a.parentId = ev.parentId;
      a.types[ev.type] = (a.types[ev.type] || 0) + 1;
      if (ev.type === "turn") {
        a.inputTokens += ev.inputTokens || 0;
        a.outputTokens += ev.outputTokens || 0;
        addTokens(a.tokens, tokensOf(ev));
      }
      if (ev.type === "done") a.done = true;
      if (ev.type === "error") a.error = true;
      (ev.files || []).forEach(function (f) {
        if (a.files.indexOf(f) < 0) a.files.push(f);
      });
    });
    return Object.keys(byId).map(function (k) {
      return byId[k];
    });
  }

  /** Files an agent touched: a path list (event agents) or a bare count (live ledger agents). */
  function fileCountOf(a) {
    return typeof a.fileCount === "number" ? a.fileCount : (a.files || []).length;
  }

  /**
   * Suggestions from agent summaries (agentSummaries() or the live ledger's agents()).
   * opts.allowAuto === false never suggests the `auto` model (Claude Code has no Auto): the
   * two Auto-only rules are skipped and the reasons do not name Auto.
   */
  function suggestionsFromAgents(agentList, opts) {
    var allowAuto = !opts || opts.allowAuto !== false;
    var agents = (agentList || []).filter(function (a) {
      return a.done || a.types.turn;
    });
    var out = [];
    agents.forEach(function (a) {
      var model = a.model;
      var cost = priceBucket(model, tokensOf(a));
      var files = fileCountOf(a);
      var readHeavy = files >= 1 && a.outputTokens < a.inputTokens * 0.15;
      var lightEdit =
        files <= 2 && a.inputTokens + a.outputTokens < 40000 && a.outputTokens < 12000;
      var lookUpOnly = /scan|explor|research|read|search/i.test(a.name || "");
      var suggestion = null;
      var reason = "";

      if (model === "fable" && (lookUpOnly || readHeavy || lightEdit)) {
        suggestion = lookUpOnly || readHeavy ? "haiku" : "sonnet";
        reason = lookUpOnly
          ? "Lookup-style agent on Fable. Haiku is enough for file scans."
          : readHeavy
            ? "Read-heavy turns with little output. A cheaper model fits."
            : allowAuto
              ? "Light edit volume. Sonnet or Auto could cover this."
              : "Light edit volume. Sonnet could cover this.";
      } else if (model === "opus" && a.parentId && (lightEdit || readHeavy)) {
        if (readHeavy || allowAuto) {
          suggestion = readHeavy ? "haiku" : "auto";
          reason = readHeavy
            ? allowAuto
              ? "Child agent mostly reading. Haiku or Auto instead of Opus."
              : "Child agent mostly reading. Haiku instead of Opus."
            : "Non-parent Opus on a small edit. Auto is a plausible fit.";
        }
      } else if (model === "sonnet" && readHeavy && a.outputTokens < 2000) {
        suggestion = "haiku";
        reason = "Mostly input tokens, tiny output. Haiku is enough.";
      } else if (
        allowAuto &&
        model === "opus" &&
        !a.parentId &&
        lightEdit &&
        a.inputTokens < 12000
      ) {
        suggestion = "auto";
        reason = "Short parent turn. Auto could have handled planning lightly.";
      }

      if (suggestion && suggestion !== model) {
        var altCost = priceBucket(suggestion, tokensOf(a));
        var item = {
          agentId: a.agentId,
          name: a.name,
          model: model,
          suggestion: suggestion,
          reason: reason,
          actualCost: cost,
          altCost: altCost,
          savings: Math.max(0, cost - altCost)
        };
        /* Live ledger agents carry their wire role (the stage jump needs it); event agents do not. */
        if (a.role) item.role = a.role;
        out.push(item);
      }
    });
    out.sort(function (a, b) {
      var d = (b.savings || 0) - (a.savings || 0);
      if (d !== 0) return d;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
    return out;
  }

  function routingSuggestions(events) {
    return suggestionsFromAgents(agentSummaries(events));
  }

  /** Price buckets in the Bill's order (sessionCostTotal), then Insights' extra `auto`. */
  var BILL_ORDER = ["opus", "fable", "sonnet", "haiku", "auto"];

  /**
   * Cost of per-model token totals ({ model: { in, out } } or { model: { tokens } }), summed
   * bucket by bucket in the Bill's order, so it equals the Bill's sessionCostTotal of the same
   * totals exactly.
   */
  function bucketsCost(buckets) {
    var b = buckets || {};
    return BILL_ORDER.reduce(function (sum, key) {
      var t = b[key];
      if (!t) return sum;
      return sum + priceBucket(key, t.tokens && typeof t.tokens === "object" ? t.tokens : t);
    }, 0);
  }

  /**
   * Label of the "children Haiku" scenario, which keeps the Lead (agents with no parentId) at its
   * real as-run model(s). It names that model only when every Lead agent with tokens ran on one
   * model and it is not Auto (Auto is Cursor's router, not one model); otherwise it names none.
   */
  function cheapChildrenLabel(agents) {
    var models = [];
    agents.forEach(function (a) {
      if (a.parentId || !((a.inputTokens || 0) + (a.outputTokens || 0) > 0)) return;
      var m = normalizeModel(a.model);
      if (models.indexOf(m) < 0) models.push(m);
    });
    return models.length === 1 && models[0] !== "auto"
      ? "Lead as run (" + capitalize(models[0]) + ") · children Haiku"
      : "Lead as run · children Haiku";
  }

  /**
   * What-if scenarios from agent summaries. `actual` is the "As run" cost the caller computed.
   * opts.allowAuto === false omits "All Auto" and never applies an Auto suggestion.
   * opts.billOrder prices every scenario per model bucket in the Bill's order (bucketsCost),
   * so a scenario that moves no tokens returns exactly `actual` when `actual` came from
   * bucketsCost of the same agents.
   */
  function whatIfFromAgents(agentList, actual, opts) {
    var allowAuto = !opts || opts.allowAuto !== false;
    var billOrder = !!(opts && opts.billOrder);
    var agents = agentList || [];
    function remapCost(mapper) {
      if (billOrder) {
        var buckets = {};
        agents.forEach(function (a) {
          var m = normalizeModel(mapper(a));
          var t = buckets[m] || (buckets[m] = { tokens: emptyTokens() });
          addTokens(t.tokens, tokensOf(a));
        });
        return bucketsCost(buckets);
      }
      return agents.reduce(function (sum, a) {
        return sum + priceBucket(mapper(a), tokensOf(a));
      }, 0);
    }
    var list = [{ id: "actual", label: "As run", cost: actual }];
    if (allowAuto) {
      list.push({
        id: "all-auto",
        label: "All Auto",
        cost: remapCost(function () {
          return "auto";
        })
      });
    }
    return list.concat([
      {
        id: "all-haiku",
        label: "All Haiku",
        cost: remapCost(function () {
          return "haiku";
        })
      },
      {
        id: "cheap-children",
        label: cheapChildrenLabel(agents),
        cost: remapCost(function (a) {
          return a.parentId ? "haiku" : a.model;
        })
      },
      {
        id: "suggested",
        label: "Apply suggestions",
        cost: (function () {
          var map = {};
          suggestionsFromAgents(agents, opts).forEach(function (s) {
            map[s.agentId] = s.suggestion;
          });
          return remapCost(function (a) {
            return map[a.agentId] || a.model;
          });
        })()
      }
    ]);
  }

  function whatIfScenarios(events) {
    return whatIfFromAgents(agentSummaries(events), totalCost(events));
  }

  /* ---- Claude Code live ledger: per-agent token totals straight from the usage rows ---- */

  /** Allowed wire `source` values (the same literal as lib/claude-code-wire.js eventFromRow). */
  var LIVE_SOURCE_RE = /^(session|subagent:\d{1,6})$/;
  /** Distinct file paths remembered per source, only to count them. */
  var LIVE_FILE_CAP = 500;
  /** Key of the parent (`session`) agent: the parentId every subagent row points at. */
  var LIVE_PARENT_KEY = "live-session";
  var LIVE_ROLE_LABEL = {
    parent: "Lead",
    advisor: "Planner",
    worker: "Worker",
    explorer: "Researcher",
    researcher: "Reviewer"
  };

  function liveSourceOf(row) {
    var s = row.source;
    return typeof s === "string" && LIVE_SOURCE_RE.test(s) ? s : "session";
  }

  function liveSourceKey(source) {
    return source === "session" ? LIVE_PARENT_KEY : "live-" + source.replace(":", "-");
  }

  function capitalize(s) {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  /**
   * Claude Code Live pricing ledger. add(row) takes one path-free wire row: a row with usage
   * tokens (in, out, cache read or cache write) adds them to (source, Bill bucket), the bucket
   * the Bill's own normalizeModel call picks, split the way the Bill splits them (bill-math
   * usageParts: cache parts and the Haiku long tier). Rows without usage (child spawn, done,
   * error, text) add no tokens; a done row's subagentTokens is never priced. The source is the
   * wire's allowlist (anything else is the parent). Memory holds totals per (source, bucket)
   * and a capped per-source path set used only for a count; agents() carries no paths and no
   * raw model strings.
   */
  function createLiveLedger() {
    var sources = {};
    var order = [];

    function sourceRec(source) {
      if (!sources[source]) {
        sources[source] = {
          role: "",
          paths: Object.create(null),
          fileCount: 0,
          buckets: Object.create(null)
        };
        order.push(source);
      }
      return sources[source];
    }

    function add(row) {
      if (!row || typeof row !== "object") return;
      var source = liveSourceOf(row);
      var rowRole = typeof row.role === "string" ? row.role.toLowerCase() : "";
      var act = row.activity && typeof row.activity === "object" ? row.activity : null;
      var path = act && typeof act.path === "string" ? act.path : "";
      var u = row.usage && typeof row.usage === "object" ? row.usage : null;
      var bm = global.WorkshopBillMath;
      var parts = null;
      if (u) {
        parts = bm
          ? bm.usageParts(u)
          : {
              in: Math.max(0, Number(u.in) || 0),
              out: Math.max(0, Number(u.out) || 0),
              cacheRead: tokenPart(u.cacheRead),
              cacheWrite: tokenPart(u.cacheWrite)
            };
      }
      var billable = !!parts && parts.in + parts.out + parts.cacheRead + parts.cacheWrite > 0;
      if (!billable && !path && sources[source] === undefined) return;
      var rec = sourceRec(source);
      if (source !== "session" && !rec.role && rowRole) rec.role = rowRole;
      if (path && rec.fileCount < LIVE_FILE_CAP && rec.paths[path] !== true) {
        rec.paths[path] = true;
        rec.fileCount += 1;
      }
      if (!billable) return;
      var role = String(u.role || row.role || "").toLowerCase();
      var model = bm ? bm.normalizeModel(u.model, role) : normalizeModel(u.model);
      var t = rec.buckets[model];
      if (!t) t = rec.buckets[model] = { tokens: emptyTokens(), rows: 0 };
      addTokens(t.tokens, parts);
      t.rows += 1;
    }

    function clear() {
      sources = {};
      order = [];
    }

    function sortedSources() {
      return order.slice().sort(function (a, b) {
        if (a === b) return 0;
        if (a === "session") return -1;
        if (b === "session") return 1;
        return Number(a.slice(9)) - Number(b.slice(9));
      });
    }

    function agents() {
      var list = [];
      sortedSources().forEach(function (source) {
        var rec = sources[source];
        var keys = BILL_ORDER.filter(function (k) {
          return rec.buckets[k];
        });
        var isParent = source === "session";
        var role = isParent ? "parent" : rec.role || "worker";
        var base = isParent ? "Lead" : (LIVE_ROLE_LABEL[role] || "Agent") + " " + source.slice(9);
        var sourceKey = liveSourceKey(source);
        keys.forEach(function (k) {
          var t = rec.buckets[k];
          list.push({
            agentId: sourceKey + "-" + k,
            sourceKey: sourceKey,
            parentId: isParent ? null : LIVE_PARENT_KEY,
            name: keys.length > 1 ? base + " · " + capitalize(k) : base,
            role: role,
            model: k,
            inputTokens: inputOf(t.tokens),
            outputTokens: t.tokens.out,
            tokens: JSON.parse(JSON.stringify(t.tokens)),
            cost: priceBucket(k, t.tokens),
            fileCount: rec.fileCount,
            types: { turn: t.rows },
            done: false,
            error: false
          });
        });
      });
      return list;
    }

    function byModel() {
      /* in = the input figure (uncached + cache); tokens = the parts the cost is priced from. */
      var out = {};
      ["opus", "fable", "sonnet", "haiku"].forEach(function (k) {
        out[k] = { in: 0, out: 0, cost: 0, tokens: emptyTokens() };
      });
      order.forEach(function (source) {
        var rec = sources[source];
        Object.keys(rec.buckets).forEach(function (k) {
          var o = out[k] || (out[k] = { in: 0, out: 0, cost: 0, tokens: emptyTokens() });
          addTokens(o.tokens, rec.buckets[k].tokens);
        });
      });
      Object.keys(out).forEach(function (k) {
        out[k].in = inputOf(out[k].tokens);
        out[k].out = out[k].tokens.out;
        out[k].cost = priceBucket(k, out[k].tokens);
      });
      return out;
    }

    return { add: add, clear: clear, agents: agents, byModel: byModel };
  }

  function buildTreeAt(events, index) {
    var slice = sortEvents(events).slice(0, index + 1);
    var nodes = {};
    slice.forEach(function (ev) {
      var id = ev.agentId || "unknown";
      if (!nodes[id]) {
        nodes[id] = {
          agentId: id,
          parentId: ev.parentId == null ? null : ev.parentId,
          name: ev.name || id,
          model: normalizeModel(ev.model),
          state: "spawn",
          children: []
        };
      }
      var n = nodes[id];
      if (ev.name) n.name = ev.name;
      if (ev.model) n.model = normalizeModel(ev.model);
      if (ev.parentId != null) n.parentId = ev.parentId;
      if (ev.type === "spawn") n.state = "spawn";
      else if (ev.type === "turn") n.state = "active";
      else if (ev.type === "done") n.state = "done";
      else if (ev.type === "error") n.state = "error";
    });
    var roots = [];
    Object.keys(nodes).forEach(function (id) {
      var n = nodes[id];
      if (n.parentId && nodes[n.parentId]) nodes[n.parentId].children.push(n);
      else roots.push(n);
    });
    return { roots: roots, event: slice[slice.length - 1] || null, count: slice.length };
  }

  function renderTree(roots, emptyText) {
    function walk(list, depth) {
      return list
        .map(function (n) {
          var pad = 10 + depth * 16;
          var tip = escapeHtml(n.name) + " · " + escapeHtml(n.state);
          var detail =
            escapeHtml(n.model) +
            " agent · " +
            (n.state === "active"
              ? "Turn in progress"
              : n.state === "done"
                ? "Finished"
                : n.state === "error"
                  ? "Error"
                  : "Spawned");
          return (
            '<div class="insights-tree-node state-' +
            escapeHtml(n.state) +
            " model-" +
            escapeHtml(n.model) +
            '" style="margin-left:' +
            pad +
            'px" data-tip="' +
            tip +
            '" data-tip-detail="' +
            detail +
            '">' +
            '<span class="insights-tree-dot" aria-hidden="true"></span>' +
            '<span class="insights-tree-name">' +
            escapeHtml(n.name) +
            "</span>" +
            '<span class="insights-tree-model">' +
            escapeHtml(n.model) +
            "</span>" +
            '<span class="insights-tree-state">' +
            escapeHtml(n.state) +
            "</span>" +
            "</div>" +
            walk(n.children || [], depth + 1)
          );
        })
        .join("");
    }
    if (!roots.length) {
      return (
        '<div class="insights-empty" data-tree-empty data-tip="Quiet workshop" data-tip-detail="No agents in this frame yet. Run a session with subagents to populate the tree.">' +
        emptyBlockFace() +
        "<strong>No agents yet</strong>" +
        (emptyText || "Spawn a subagent in Cursor and replay will list it here.") +
        "</div>"
      );
    }
    return '<div class="insights-tree">' + walk(roots, 0) + "</div>";
  }

  function demoFixtureUrls() {
    var name = CONFIG.fixtureName || "history-demo.json";
    var urls = [];
    try {
      var pathName = (typeof location !== "undefined" && location.pathname) || "";
      var origin = (typeof location !== "undefined" && location.origin) || "";
      if (/\/test(\/|$)/.test(pathName)) {
        urls.push(new URL("fixtures/" + name, location.href).href);
      } else if (origin && origin !== "null") {
        urls.push(origin.replace(/\/$/, "") + "/test/fixtures/" + name);
      }
    } catch (_) {}
    return urls;
  }

  function useInlinedDemoHistory() {
    if (typeof location === "undefined") return false;
    if (location.protocol === "file:") return true;
    return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin || "");
  }

  async function loadDemoEvents() {
    /* file:// and the live bridge do not ship test/fixtures. Use inlined copy */
    if (useInlinedDemoHistory()) {
      return DEMO_HISTORY.events.slice();
    }
    var urls = demoFixtureUrls();
    var i;
    for (i = 0; i < urls.length; i++) {
      try {
        var res = await fetch(urls[i], { cache: "no-store" });
        if (res && res.ok) {
          var data = await res.json();
          if (data && Array.isArray(data.events)) return data.events;
        }
      } catch (_) {}
    }
    return DEMO_HISTORY.events.slice();
  }

  async function loadLiveEvents(opts) {
    var since = (opts && opts.since) || new Date(Date.now() - 7 * 86400000).toISOString();
    var session = (opts && opts.session) || "";
    var q = "/api/history?since=" + encodeURIComponent(since);
    if (session) q += "&session=" + encodeURIComponent(session);
    var res = await fetch(q, { cache: "no-store" });
    if (!res.ok) throw new Error("history " + res.status);
    var data = await res.json();
    return {
      events: (data && data.events) || [],
      latestSessionId: data && data.latestSessionId ? String(data.latestSessionId) : ""
    };
  }

  function el(html) {
    var t = document.createElement("template");
    t.innerHTML = String(html).trim();
    return t.content.firstChild;
  }

  function init(containerEl, opts) {
    if (!containerEl) throw new Error("Insights.init: containerEl required");
    opts = opts || {};
    var demo = !!opts.demo;
    var destroyed = false;
    var loadGeneration = 0;
    /* allEvents = loadedEvents (history) + the live aggregate events (Claude Code rows the page applied). */
    var allEvents = [];
    var loadedEvents = [];
    /* Claude Code live rows are never stored one by one: only a row count, the first and last
       time, and the ledger's per-agent, per-model token totals (bounded however long it runs). */
    var liveRows = 0;
    var liveFirstMs = NaN;
    var liveLastMs = NaN;
    var ledger = createLiveLedger();
    var liveTimer = null;
    var sessionId = "";
    var replayIndex = 0;
    var replayIndexListeners = [];
    var replayMountEl = null;
    /** Events of a Claude Code session shown by the replay; null = replay follows the loaded history. */
    var replayOverride = null;
    /** Copy for an empty replay tree while the Claude Code picker owns the sheet (null: Cursor copy). */
    var replayEmptyText = null;
    var transportPlaying = false;
    var transportSpeed = 1;
    var transportTimer = null;
    var root = el(
      '<section class="insights-root" data-insights="1" aria-label="Insights">' +
        '<header class="insights-header">' +
        '<div class="insights-brand">' +
        '<div class="insights-mascot" aria-hidden="true" data-tip="Insights mascot" data-tip-detail="Decorative block agent. Cost numbers come from transcript token estimates."><span class="insights-mascot-mouth"></span></div>' +
        "<div>" +
        '<div class="insights-eyebrow" data-tip="Cursor Agents" data-tip-detail="Same app shell as the stage and station cards.">Cursor Agents · Workshop</div>' +
        '<h2 class="insights-title" data-tip="Insights" data-tip-detail="Forecast spend, cheaper-model suggestions, session replay, and what-if pricing.">Insights</h2>' +
        '<p class="insights-config-hint" data-estimates-glossary data-tip="Estimates glossary" data-tip-detail="Token math from transcript activity. Not an official invoice.">' +
        "Estimates · not official invoices" +
        "</p>" +
        "</div>" +
        "</div>" +
        '<div class="insights-controls">' +
        '<label class="insights-session-label" data-tip="Session picker" data-tip-detail="Replay &amp; suggestions follow this session; forecast KPIs stay all-sessions.">Session ' +
        '<select class="insights-session" aria-label="Session" data-tip="Session picker" data-tip-detail="Replay and suggestions use the selected session. Forecast KPIs stay all-sessions."></select>' +
        "</label>" +
        '<span class="insights-mode-pill" data-mode data-tip="Insights mode" data-tip-detail="Demo uses inlined fixture data. Live reads history from the bridge on this machine."></span>' +
        "</div>" +
        "</header>" +
        '<nav class="insights-tabs" role="tablist" aria-label="Insights sheets">' +
        '<button type="button" class="insights-tab on" data-tab="forecast" role="tab" aria-selected="true" data-tip="Forecast sheet" data-tip-detail="Spend pace, soft limit, and per-model token tallies for the Insights window.">Forecast</button>' +
        '<button type="button" class="insights-tab" data-tab="suggestions" role="tab" aria-selected="false" data-tip="Suggestions sheet" data-tip-detail="Cheaper-model ideas ranked by estimated savings. Click a row to jump that agent on stage.">Suggestions</button>' +
        '<button type="button" class="insights-tab" data-tab="replay" role="tab" aria-selected="false" data-tip="Replay sheet" data-tip-detail="Scrub the session timeline and inspect the agent tree at each event.">Replay</button>' +
        '<button type="button" class="insights-tab" data-tab="whatif" role="tab" aria-selected="false" data-tip="What-if sheet" data-tip-detail="Same token counts with alternate model prices. Does not change live routing.">What-if</button>' +
        "</nav>" +
        '<div class="insights-panels">' +
        '<div class="insights-panel on" data-panel="forecast" role="tabpanel"></div>' +
        '<div class="insights-panel" data-panel="suggestions" role="tabpanel" hidden></div>' +
        '<div class="insights-panel" data-panel="replay" role="tabpanel" hidden></div>' +
        '<div class="insights-panel" data-panel="whatif" role="tabpanel" hidden></div>' +
        "</div>" +
        '<p class="insights-status" data-status role="status" data-tip="Load status" data-tip-detail="How many history events are loaded, and which mode (Demo / Live)."></p>' +
        "</section>"
    );

    containerEl.innerHTML = "";
    containerEl.appendChild(root);

    var statusEl = root.querySelector("[data-status]");
    var modePill = root.querySelector("[data-mode]");
    var sessionSelect = root.querySelector(".insights-session");
    modePill.textContent = demo ? "Demo" : "Live";
    modePill.classList.toggle("demo", demo);

    function setStatus(msg) {
      statusEl.textContent = msg || "";
    }

    function activeEvents() {
      return filterSession(allEvents, sessionId);
    }

    /** Empty-tree copy: a Claude Code session is not a Cursor one. */
    function treeEmptyText() {
      return replayOverride
        ? "Nothing to show at this point of the session."
        : replayEmptyText || "";
    }

    /** What the replay transport, scrubber and stage walk through. Forecast and suggestions never use it. */
    function replayEvents() {
      return replayOverride || filterSession(loadedEvents, sessionId);
    }

    function pickLatestSessionId(ids, hint) {
      if (hint) return hint;
      var fromEvents = latestSessionIdFromEvents(allEvents);
      if (fromEvents && ids.indexOf(fromEvents) >= 0) return fromEvents;
      return ids.length ? ids[ids.length - 1] : "";
    }

    /** The session ids the picker was last filled with (refreshLive skips a rewrite when equal). */
    var filledKey = null;

    function sessionKey(events) {
      var seen = {};
      (events || []).forEach(function (ev) {
        seen[ev.sessionId || "unknown"] = true;
      });
      return Object.keys(seen).sort().join("\n");
    }

    function fillSessions(hint) {
      filledKey = sessionKey(allEvents);
      var ids = sessionIds(allEvents);
      sessionSelect.innerHTML = ids
        .map(function (id) {
          return (
            '<option value="' +
            escapeHtml(id) +
            '">' +
            escapeHtml(id === LIVE_SESSION_ID ? "Live session" : id) +
            "</option>"
          );
        })
        .join("");
      if (!ids.length) {
        if (hint) {
          sessionSelect.innerHTML =
            '<option value="' + escapeHtml(hint) + '">' + escapeHtml(hint) + "</option>";
          sessionId = hint;
          sessionSelect.value = hint;
          return;
        }
        sessionSelect.innerHTML = '<option value="">No sessions</option>';
        sessionId = "";
        return;
      }
      if (ids.indexOf(sessionId) < 0) sessionId = pickLatestSessionId(ids, hint);
      sessionSelect.value = sessionId;
    }

    function renderForecast() {
      var panel = root.querySelector('[data-panel="forecast"]');
      var period = forecast(allEvents);
      var sessionUsage = usageByModel(activeEvents());
      var rows = Object.keys(sessionUsage)
        .filter(function (m) {
          return sessionUsage[m].in + sessionUsage[m].out > 0;
        })
        .map(function (m) {
          var u = sessionUsage[m];
          var tip = escapeHtml(m) + " · session tally";
          var detail =
            formatTokens(u.in) +
            " in / " +
            formatTokens(u.out) +
            " out · est. " +
            formatMoney(u.cost) +
            " (list-price estimate, not an invoice).";
          return (
            '<tr class="model-' +
            escapeHtml(m) +
            '" data-tip="' +
            tip +
            '" data-tip-detail="' +
            escapeHtml(detail) +
            '">' +
            "<td>" +
            escapeHtml(m) +
            "</td>" +
            "<td>" +
            formatTokens(u.in) +
            "</td>" +
            "<td>" +
            formatTokens(u.out) +
            "</td>" +
            "<td>" +
            formatMoney(u.cost) +
            "</td>" +
            "</tr>"
          );
        })
        .join("");
      var hitLabel = !isFinite(period.daysToLimit)
        ? "No spend pace yet. Cannot project limit."
        : period.remaining <= 0
          ? "Limit already reached at current tally."
          : "All sessions · avg " +
            formatMoney(period.usdPerDay) +
            "/day · limit (" +
            formatMoney(period.limit) +
            ") in ~" +
            (period.daysToLimit < 1
              ? (period.daysToLimit * 24).toFixed(1) + "h"
              : period.daysToLimit.toFixed(1) + "d") +
            (period.hitAt ? " · " + period.hitAt.replace("T", " ").replace(/\.\d+Z$/, "Z") : "");

      panel.innerHTML =
        '<div class="insights-forecast">' +
        '<div class="insights-kpi-row">' +
        '<div class="insights-kpi" data-tip="Period spend" data-tip-detail="Total estimated spend for every session in this Insights window."><span>Period spend</span><strong data-forecast-spend>' +
        formatMoney(period.spend) +
        "</strong></div>" +
        '<div class="insights-kpi" data-tip="Soft limit" data-tip-detail="Ceiling from Insights CONFIG. Used for pace math only, not a billing stop."><span>Limit</span><strong data-forecast-limit>' +
        formatMoney(period.limit) +
        "</strong></div>" +
        '<div class="insights-kpi" data-tip="Average daily" data-tip-detail="Period spend divided by span days (all sessions)."><span>Avg daily</span><strong data-forecast-pace>' +
        formatMoney(period.usdPerDay) +
        "/day</strong></div>" +
        "</div>" +
        '<p class="insights-forecast-note" data-forecast-hit data-forecast-scope="all-sessions" data-tip="Limit forecast" data-tip-detail="Projected date the soft limit is hit if all-session pace continues.">' +
        escapeHtml(hitLabel) +
        "</p>" +
        '<p class="insights-session-breakdown" data-tip="Session slice" data-tip-detail="Model rows follow the session picker; the KPI strip stays all-sessions.">Session breakdown' +
        (sessionId ? " · " + escapeHtml(sessionId) : "") +
        "</p>" +
        '<table class="insights-usage-table" data-forecast-table>' +
        "<thead><tr><th>Model</th><th>In</th><th>Out</th><th>Cost</th></tr></thead>" +
        "<tbody>" +
        (rows ||
          '<tr data-tip="No turns yet" data-tip-detail="No billable turns in this session yet."><td colspan="4"><div class="insights-empty" style="border:none;background:transparent;padding:8px 0">' +
            emptyBlockFace() +
            "<strong>No turns yet</strong>No billable turns in this session yet.</div></td></tr>") +
        "</tbody></table>" +
        '<p class="insights-config-hint" data-tip="Prices and limit" data-tip-detail="$/1M rates come from the Bill rate table (dashboard/bill-math.js RATES). The soft limit (' +
        formatMoney(CONFIG.limitUsd) +
        ') is in dashboard/insights.js CONFIG.">Prices follow the Bill rates; the limit is in Insights CONFIG (limit ' +
        formatMoney(CONFIG.limitUsd) +
        ").</p>" +
        "</div>";
    }

    function jumpToAgentDetail(s) {
      var detail = {
        agentId: s.agentId,
        name: s.name,
        model: s.model,
        suggestion: s.suggestion,
        savings: s.savings
      };
      /* A live agent's id is not a stage role: pass its wire role so the jump finds its card. */
      if (s.role) detail.role = s.role;
      return detail;
    }

    function dispatchJumpToAgent(s) {
      if (!s || !s.agentId) return;
      try {
        window.dispatchEvent(
          new CustomEvent("cursor-agents:jump-to-agent", {
            detail: jumpToAgentDetail(s)
          })
        );
      } catch (_) {}
    }

    function suggestionsNotesText(list) {
      return list
        .map(function (s, i) {
          return (
            i +
            1 +
            ". " +
            (s.name || s.agentId) +
            " · " +
            s.model +
            " → " +
            s.suggestion +
            " · save " +
            formatMoney(s.savings) +
            (s.reason ? ". " + s.reason : "")
          );
        })
        .join("\n");
    }

    function bindSuggestionsPanel(panel, list) {
      panel.querySelectorAll("[data-agent-id]").forEach(function (row) {
        var id = row.getAttribute("data-agent-id");
        var item = null;
        for (var i = 0; i < list.length; i++) {
          if (list[i].agentId === id) {
            item = list[i];
            break;
          }
        }
        if (!item) return;
        row.addEventListener("click", function () {
          dispatchJumpToAgent(item);
        });
        row.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            dispatchJumpToAgent(item);
          }
        });
      });
      var copyBtn = panel.querySelector("[data-suggestions-copy]");
      if (copyBtn) {
        copyBtn.addEventListener("click", function () {
          var text = suggestionsNotesText(list);
          var done = function (ok) {
            copyBtn.textContent = ok ? "Copied" : "Copy failed";
            setTimeout(function () {
              copyBtn.textContent = "Copy as notes";
            }, 1600);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(
              function () {
                done(true);
              },
              function () {
                done(false);
              }
            );
          } else {
            done(false);
          }
        });
      }
    }

    /**
     * The picked session is the Claude Code live one: Suggestions and What-if then read the
     * ledger's agents (priced from the usage rows), never Auto, summed in the Bill's order.
     */
    var LIVE_OPTS = { allowAuto: false, billOrder: true };
    var lastWhatIf = []; // the scenarios last rendered, at full precision (for the smoke)
    var claudeSource = false; // Live on the Claude Code source (set by app.js)
    function liveSessionPicked() {
      return !demo && liveRows > 0 && sessionId === LIVE_SESSION_ID;
    }
    /** The honesty line names the router the shown data came from: Claude Code for the live
        session, and on the Claude Code source also before its first row (nothing else listed). */
    function routingName() {
      var claudeEmpty = claudeSource && !demo && (!sessionId || sessionId === LIVE_SESSION_ID);
      return liveSessionPicked() || claudeEmpty ? "Claude Code routing" : "Cursor routing";
    }

    function renderSuggestions() {
      var panel = root.querySelector('[data-panel="suggestions"]');
      var live = liveSessionPicked();
      var list = live
        ? suggestionsFromAgents(ledger.agents(), LIVE_OPTS)
        : routingSuggestions(activeEvents());
      var routing = routingName();
      if (!list.length) {
        panel.innerHTML =
          '<div class="insights-suggest">' +
          '<p class="insights-suggest-honesty" data-suggestions-honesty data-tip="Honesty chip" data-tip-detail="Suggestions do not change ' +
          routing +
          '. Estimates only.">' +
          "Does not change " +
          routing +
          ". Estimates only." +
          "</p>" +
          '<div class="insights-empty" data-suggestions-empty data-tip="All clear" data-tip-detail="No cheaper-model flags for this session.">' +
          emptyBlockFace() +
          "<strong>No suggestions</strong>" +
          "No cheaper-model flags for this session." +
          "</div>" +
          "</div>";
        return;
      }
      var totalSave = list.reduce(function (sum, s) {
        return sum + (s.savings || 0);
      }, 0);
      panel.innerHTML =
        '<div class="insights-suggest">' +
        '<div class="insights-suggest-hero" data-tip="Potential savings" data-tip-detail="Sum of estimated savings if every ranked suggestion were applied. Not an invoice.">' +
        '<div class="insights-suggest-hero-copy">' +
        '<span class="insights-suggest-hero-label">Est. savings</span>' +
        '<span class="insights-suggest-hero-value">' +
        formatMoney(totalSave) +
        "</span>" +
        '<p class="insights-suggest-hero-sub">' +
        list.length +
        " suggestion" +
        (list.length === 1 ? "" : "s") +
        " · ranked by $</p>" +
        "</div>" +
        "</div>" +
        '<div class="insights-suggest-toolbar">' +
        '<p class="insights-suggest-honesty" data-suggestions-honesty data-tip="Honesty chip" data-tip-detail="Does not change ' +
        routing +
        '. Click a row to jump that agent on the workshop stage.">' +
        "Does not change " +
        routing +
        ". Click a row to jump to that agent on the stage." +
        "</p>" +
        '<button type="button" class="insights-suggest-copy" data-suggestions-copy data-tip="Copy as notes" data-tip-detail="Clipboard a numbered list of savings tips for your own notes.">' +
        "Copy as notes" +
        "</button>" +
        "</div>" +
        '<ul class="insights-suggest-list" data-suggestions-list>' +
        list
          .map(function (s) {
            var saveLabel = "Save " + formatMoney(s.savings);
            var tip = escapeHtml(s.name) + " · jump to stage";
            var detail =
              escapeHtml(s.model) +
              " → " +
              escapeHtml(s.suggestion) +
              " · " +
              escapeHtml(saveLabel) +
              (s.reason ? ". " + escapeHtml(s.reason) : "");
            return (
              '<li class="insights-suggest-row" data-agent-id="' +
              escapeHtml(s.agentId) +
              '" tabindex="0" role="button" aria-label="' +
              escapeHtml(saveLabel + " · " + s.name + " · " + s.model + " to " + s.suggestion) +
              '" data-tip="' +
              tip +
              '" data-tip-detail="' +
              detail +
              '">' +
              '<div class="insights-suggest-head">' +
              '<span class="insights-save" data-suggest-savings>' +
              escapeHtml(saveLabel) +
              "</span>" +
              "<strong>" +
              escapeHtml(s.name) +
              "</strong>" +
              '<span class="insights-badge from">' +
              escapeHtml(s.model) +
              "</span>" +
              '<span class="insights-suggest-arrow" aria-hidden="true">→</span>' +
              '<span class="insights-badge to">' +
              escapeHtml(s.suggestion) +
              "</span>" +
              "</div>" +
              '<p class="insights-suggest-reason">' +
              escapeHtml(s.reason) +
              "</p>" +
              '<span class="insights-suggest-jump">Jump to stage →</span>' +
              "</li>"
            );
          })
          .join("") +
        "</ul>" +
        "</div>";
      bindSuggestionsPanel(panel, list);
    }

    function notifyReplayIndex(source) {
      var payload = {
        index: replayIndex,
        events: replayEvents().slice(),
        source: source || "scrub"
      };
      replayIndexListeners.forEach(function (cb) {
        try {
          cb(payload);
        } catch (_) {}
      });
    }

    function paintReplayInto(host, opts) {
      opts = opts || {};
      if (!host) return;
      var events = replayEvents();
      var max = Math.max(0, events.length - 1);
      if (replayIndex > max) replayIndex = max;
      var snap = buildTreeAt(events, replayIndex);
      var ev = snap.event;
      var showTransport = !!opts.transport;
      host.innerHTML =
        '<div class="insights-replay">' +
        (showTransport
          ? '<div class="insights-transport" data-transport data-tip="Replay transport" data-tip-detail="Play, pause, and change replay speed for this session.">' +
            '<button type="button" class="insights-transport-btn" data-replay-play aria-pressed="false" data-tip="Play" data-tip-detail="Advance the timeline automatically.">Play</button>' +
            '<button type="button" class="insights-transport-btn" data-replay-pause data-tip="Pause" data-tip-detail="Freeze the timeline at this event.">Pause</button>' +
            '<div class="insights-speed" role="group" aria-label="Replay speed">' +
            '<button type="button" data-speed="0.5" aria-pressed="false" data-tip="0.5× speed" data-tip-detail="Half speed.">0.5×</button>' +
            '<button type="button" data-speed="1" aria-pressed="true" data-tip="1× speed" data-tip-detail="Normal speed.">1×</button>' +
            '<button type="button" data-speed="2" aria-pressed="false" data-tip="2× speed" data-tip-detail="Double speed.">2×</button>' +
            "</div>" +
            "</div>"
          : "") +
        '<div class="insights-scrubber-row">' +
        '<input type="range" class="insights-scrubber" data-scrubber min="0" max="' +
        max +
        '" value="' +
        replayIndex +
        '" aria-label="Session timeline" data-tip="Timeline scrubber" data-tip-detail="Drag to peek at any moment in this session&apos;s agent tree." />' +
        '<span class="insights-scrubber-meta" data-scrubber-meta data-tip="Frame counter" data-tip-detail="Which event you&apos;re on versus the whole session stack.">' +
        (events.length ? replayIndex + 1 : 0) +
        " / " +
        events.length +
        "</span>" +
        "</div>" +
        '<p class="insights-replay-event" data-replay-event data-tip="Current event" data-tip-detail="Timestamp, type, agent, and model at this scrubber frame.">' +
        (ev
          ? escapeHtml(ev.ts) +
            " · " +
            escapeHtml(ev.type) +
            " · " +
            escapeHtml(ev.name || ev.agentId) +
            " · " +
            escapeHtml(normalizeModel(ev.model))
          : "No events") +
        "</p>" +
        '<div data-replay-tree data-tip="Agent tree" data-tip-detail="Agents active at this scrubber frame. Hover a node for status.">' +
        renderTree(snap.roots, treeEmptyText()) +
        "</div>" +
        "</div>";

      var scrubber = host.querySelector("[data-scrubber]");
      if (scrubber) {
        scrubber.addEventListener("input", function () {
          if (transportPlaying) pauseTransport();
          setReplayIndex(Number(scrubber.value) || 0, { source: "scrub", skipPaint: true });
          var next = buildTreeAt(events, replayIndex);
          var meta = host.querySelector("[data-scrubber-meta]");
          var eventEl = host.querySelector("[data-replay-event]");
          var treeEl = host.querySelector("[data-replay-tree]");
          if (meta)
            meta.textContent = (events.length ? replayIndex + 1 : 0) + " / " + events.length;
          if (eventEl && next.event) {
            eventEl.textContent =
              next.event.ts +
              " · " +
              next.event.type +
              " · " +
              (next.event.name || next.event.agentId) +
              " · " +
              normalizeModel(next.event.model);
          }
          if (treeEl) treeEl.innerHTML = renderTree(next.roots, treeEmptyText());
          syncScrubbers();
        });
      }

      if (showTransport) {
        var playBtn = host.querySelector("[data-replay-play]");
        var pauseBtn = host.querySelector("[data-replay-pause]");
        if (playBtn) {
          playBtn.addEventListener("click", function () {
            playTransport();
          });
        }
        if (pauseBtn) {
          pauseBtn.addEventListener("click", function () {
            pauseTransport();
          });
        }
        host.querySelectorAll("[data-speed]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            setSpeed(Number(btn.getAttribute("data-speed")) || 1);
          });
        });
        syncTransportUi();
      }
    }

    function replayHosts() {
      return [root.querySelector('[data-panel="replay"]'), replayMountEl].filter(Boolean);
    }

    function syncScrubbers() {
      var events = replayEvents();
      var max = Math.max(0, events.length - 1);
      var metaText = (events.length ? replayIndex + 1 : 0) + " / " + events.length;
      var snap = buildTreeAt(events, replayIndex);
      var eventText = snap.event
        ? snap.event.ts +
          " · " +
          snap.event.type +
          " · " +
          (snap.event.name || snap.event.agentId) +
          " · " +
          normalizeModel(snap.event.model)
        : "No events";
      var treeHtml = renderTree(snap.roots, treeEmptyText());
      replayHosts().forEach(function (host) {
        host.querySelectorAll("[data-scrubber]").forEach(function (s) {
          s.max = String(max);
          s.value = String(replayIndex);
        });
        host.querySelectorAll("[data-scrubber-meta]").forEach(function (m) {
          m.textContent = metaText;
        });
        host.querySelectorAll("[data-replay-event]").forEach(function (el) {
          el.textContent = eventText;
        });
        host.querySelectorAll("[data-replay-tree]").forEach(function (el) {
          el.innerHTML = treeHtml;
        });
      });
    }

    function syncTransportUi() {
      replayHosts().forEach(function (host) {
        var playBtn = host.querySelector("[data-replay-play]");
        if (playBtn) {
          playBtn.setAttribute("aria-pressed", transportPlaying ? "true" : "false");
          playBtn.textContent = transportPlaying ? "Playing" : "Play";
        }
        host.querySelectorAll("[data-speed]").forEach(function (btn) {
          var on = Number(btn.getAttribute("data-speed")) === transportSpeed;
          btn.setAttribute("aria-pressed", on ? "true" : "false");
          btn.classList.toggle("on", on);
        });
      });
    }

    function clearTransportTimer() {
      if (transportTimer) {
        clearInterval(transportTimer);
        transportTimer = null;
      }
    }

    function playTransport() {
      var events = replayEvents();
      if (!events.length) return;
      transportPlaying = true;
      clearTransportTimer();
      /* Sync stage to current scrubber frame before advancing. */
      notifyReplayIndex("play-start");
      var baseMs = 900;
      var tick = Math.max(120, baseMs / Math.max(0.25, transportSpeed));
      transportTimer = setInterval(function () {
        var max = Math.max(0, replayEvents().length - 1);
        if (replayIndex >= max) {
          pauseTransport();
          return;
        }
        setReplayIndex(replayIndex + 1, { source: "play" });
      }, tick);
      syncTransportUi();
    }

    function pauseTransport() {
      transportPlaying = false;
      clearTransportTimer();
      syncTransportUi();
    }

    function setSpeed(mult) {
      var n = Number(mult);
      if (n !== 0.5 && n !== 1 && n !== 2) n = 1;
      transportSpeed = n;
      syncTransportUi();
      if (transportPlaying) playTransport();
    }

    function setReplayIndex(i, opts) {
      opts = opts || {};
      var events = replayEvents();
      var max = Math.max(0, events.length - 1);
      var next = Math.max(0, Math.min(max, Number(i) || 0));
      var changed = next !== replayIndex;
      replayIndex = next;
      if (!opts.skipPaint && opts.source !== "play") {
        renderReplay();
        if (replayMountEl) paintReplayInto(replayMountEl, { transport: true });
      }
      syncScrubbers();
      if (changed || opts.forceNotify) notifyReplayIndex(opts.source || "set");
    }

    function renderReplay() {
      var panel = root.querySelector('[data-panel="replay"]');
      paintReplayInto(panel, { transport: false });
    }

    function showTab(name) {
      var tab = String(name || "forecast").toLowerCase();
      if (tab === "what-if") tab = "whatif";
      var btn = root.querySelector('.insights-tab[data-tab="' + tab + '"]');
      if (!btn) return;
      root.querySelectorAll(".insights-tab").forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("on", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      root.querySelectorAll(".insights-panel").forEach(function (p) {
        var on = p.getAttribute("data-panel") === tab;
        p.classList.toggle("on", on);
        p.hidden = !on;
      });
    }

    function mountReplay(containerEl) {
      replayMountEl = containerEl || null;
      if (replayMountEl) paintReplayInto(replayMountEl, { transport: true });
      return getReplayController();
    }

    function getReplayController() {
      return {
        play: playTransport,
        pause: pauseTransport,
        setSpeed: setSpeed,
        setReplayIndex: setReplayIndex,
        getTransportState: getTransportState,
        getIndex: function () {
          return replayIndex;
        },
        getEvents: function () {
          return replayEvents().slice();
        }
      };
    }

    function getTransportState() {
      return {
        playing: transportPlaying,
        speed: transportSpeed,
        index: replayIndex,
        count: replayEvents().length
      };
    }

    function onReplayIndex(cb) {
      if (typeof cb !== "function") return function () {};
      replayIndexListeners.push(cb);
      return function () {
        replayIndexListeners = replayIndexListeners.filter(function (fn) {
          return fn !== cb;
        });
      };
    }

    function renderWhatIf() {
      var panel = root.querySelector('[data-panel="whatif"]');
      var scenarios = liveSessionPicked()
        ? whatIfFromAgents(ledger.agents(), bucketsCost(ledger.byModel()), LIVE_OPTS)
        : whatIfScenarios(activeEvents());
      lastWhatIf = scenarios;
      var maxCost = Math.max.apply(
        null,
        scenarios
          .map(function (s) {
            return s.cost;
          })
          .concat([0.01])
      );
      panel.innerHTML =
        '<div class="insights-whatif">' +
        '<p class="insights-whatif-disclaimer" data-whatif-disclaimer data-tip="What-if honesty" data-tip-detail="Estimates · not official invoices · same tokens, different prices; real behavior may differ.">' +
        "Estimates · not official invoices · same tokens, different prices; real behavior may differ." +
        "</p>" +
        '<ul class="insights-whatif-list" data-whatif-list>' +
        scenarios
          .map(function (s) {
            var pct = Math.round((s.cost / maxCost) * 100);
            var tip = escapeHtml(s.label);
            var detail =
              "Estimated " +
              formatMoney(s.cost) +
              " · bar is " +
              pct +
              "% of the highest-cost scenario in this list.";
            return (
              '<li data-tip="' +
              tip +
              '" data-tip-detail="' +
              escapeHtml(detail) +
              '">' +
              '<div class="insights-whatif-row">' +
              "<span>" +
              escapeHtml(s.label) +
              "</span>" +
              "<strong>" +
              formatMoney(s.cost) +
              "</strong>" +
              "</div>" +
              '<div class="insights-whatif-bar" style="width:' +
              pct +
              '%" data-tip="' +
              tip +
              ' bar" data-tip-detail="' +
              escapeHtml(detail) +
              '"></div>' +
              "</li>"
            );
          })
          .join("") +
        "</ul>" +
        "</div>";
    }

    function renderAll() {
      renderForecast();
      renderSuggestions();
      renderReplay();
      renderWhatIf();
    }

    root.querySelectorAll(".insights-tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        showTab(btn.getAttribute("data-tab"));
      });
    });

    sessionSelect.addEventListener("change", function () {
      sessionId = sessionSelect.value;
      pauseTransport();
      replayIndex = 0;
      renderAll();
      if (replayMountEl) paintReplayInto(replayMountEl, { transport: true });
      notifyReplayIndex("session");
    });

    /** Models in the ledger's per-model totals that hold tokens. */
    function liveModels(totals) {
      return Object.keys(totals).filter(function (m) {
        return totals[m].in + totals[m].out > 0;
      });
    }

    /** The Claude Code live rows as events: one billable event per model, plus one at the last time. */
    function liveAggregateEvents() {
      if (!liveRows) return [];
      var first = new Date(liveFirstMs).toISOString();
      var totals = ledger.byModel();
      var events = liveModels(totals).map(function (m) {
        return {
          ts: first,
          sessionId: LIVE_SESSION_ID,
          agentId: "live-" + m,
          parentId: null,
          name: "Live session",
          model: m,
          type: "turn",
          inputTokens: totals[m].in,
          outputTokens: totals[m].out,
          tokens: totals[m].tokens,
          files: []
        };
      });
      /* No tokens: it only marks the last time, so the spend pace spans the whole session. */
      events.push({
        ts: new Date(liveLastMs).toISOString(),
        sessionId: LIVE_SESSION_ID,
        agentId: "live-last",
        parentId: null,
        name: "Live session",
        model: "auto",
        type: "turn",
        inputTokens: 0,
        outputTokens: 0,
        files: []
      });
      return events;
    }

    function mergedEvents() {
      return demo || !liveRows
        ? sortEvents(loadedEvents)
        : sortEvents(loadedEvents.concat(liveAggregateEvents()));
    }

    /** Events the status line counts: every history event, and every live row as one. */
    function eventCount() {
      return demo ? allEvents.length : loadedEvents.length + liveRows;
    }

    function statusLine() {
      return (
        (demo ? "Demo" : "Live") +
        " · " +
        eventCount() +
        " events" +
        (sessionId ? " · " + sessionId : "")
      );
    }

    /** Repaint what reads the live rows. The replay is left alone (it never follows them). */
    function refreshLive() {
      liveTimer = null;
      if (destroyed) return;
      allEvents = mergedEvents();
      if (sessionKey(allEvents) !== filledKey) fillSessions("");
      renderForecast();
      renderSuggestions();
      renderWhatIf();
      setStatus(statusLine());
    }

    function scheduleLiveRefresh() {
      if (liveTimer == null) liveTimer = setTimeout(refreshLive, 100);
    }

    /**
     * Claude Code Live: one path-free row the page applied (the same row the stage and the Bill
     * got, in memory only). It joins the session "Live session": every row counts as an event, a
     * row with usage adds its tokens to the ledger (per agent, per model) the way the Bill bills
     * it (a row without usage names no model and only counts). Demo ignores it.
     */
    function addLiveRow(row) {
      if (destroyed || demo || !row || typeof row !== "object") return;
      /* Transcript rows carry a type; the bridge's own status lines ("bridge online") do not. */
      if (typeof row.type !== "string" || !row.type) return;
      var ms = typeof row.iso === "string" && row.iso ? Date.parse(row.iso) : NaN;
      if (!isFinite(ms)) ms = Date.now();
      liveRows += 1;
      if (!(ms >= liveFirstMs)) liveFirstMs = ms;
      if (!(ms <= liveLastMs)) liveLastMs = ms;
      ledger.add(row);
      scheduleLiveRefresh();
    }

    /**
     * A new stream, a reset or a leave of Live: forget the live rows and every agent (subagent
     * numbers restart in a new session, so no old agent may survive).
     */
    function clearLiveRows() {
      if (!liveRows) return;
      liveRows = 0;
      liveFirstMs = NaN;
      liveLastMs = NaN;
      ledger.clear();
      scheduleLiveRefresh();
    }

    async function load(loadOpts) {
      loadOpts = loadOpts || {};
      var gen = ++loadGeneration;
      setStatus(demo ? "Loading demo history…" : "Loading /api/history…");
      try {
        var latestHint = loadOpts.latestSessionId || "";
        if (loadOpts.preferLatest) sessionId = "";
        if (demo) {
          allEvents = await loadDemoEvents();
        } else {
          var livePayload = await loadLiveEvents(loadOpts);
          allEvents = livePayload.events;
          if (!latestHint && livePayload.latestSessionId) {
            latestHint = livePayload.latestSessionId;
          }
        }
        if (destroyed || gen !== loadGeneration) return;
        loadedEvents = sortEvents(allEvents);
        allEvents = mergedEvents();
        fillSessions(latestHint);
        pauseTransport();
        replayIndex = 0;
        renderAll();
        if (replayMountEl) paintReplayInto(replayMountEl, { transport: true });
        notifyReplayIndex("session");
        setStatus(statusLine());
      } catch (err) {
        if (destroyed || gen !== loadGeneration) return;
        loadedEvents = demo ? DEMO_HISTORY.events.slice() : [];
        allEvents = mergedEvents();
        fillSessions(loadOpts.latestSessionId || "");
        renderAll();
        if (replayMountEl) paintReplayInto(replayMountEl, { transport: true });
        setStatus("Load failed: " + (err && err.message ? err.message : String(err)));
      }
    }

    /**
     * Show a Claude Code session in the replay (events are copied; null drops it and the replay
     * follows the loaded history again). Replay only: forecast, suggestions and what-if keep
     * reading the history. The "session" notification does not drive the stage while Live owns it (app.js decides).
     */
    function setReplayEvents(events) {
      pauseTransport();
      replayIndex = 0;
      replayOverride = Array.isArray(events) ? events.slice() : null;
      renderReplay();
      if (replayMountEl) paintReplayInto(replayMountEl, { transport: true });
      if (replayOverride && replayOverride.length) notifyReplayIndex("session");
    }

    /** Wording for an empty replay tree (a string), or null for the Cursor wording. */
    function setReplayEmptyText(text) {
      replayEmptyText = typeof text === "string" && text ? text : null;
      renderReplay();
      if (replayMountEl) paintReplayInto(replayMountEl, { transport: true });
    }

    function focusLatestSession(hint) {
      return load({ preferLatest: true, latestSessionId: hint || "" });
    }

    var readyListeners = [];
    function onReady(cb) {
      if (typeof cb !== "function") return;
      readyListeners.push(cb);
    }
    function notifyReady() {
      readyListeners.forEach(function (fn) {
        try {
          fn();
        } catch (_) {}
      });
      readyListeners = [];
    }

    load().then(notifyReady).catch(notifyReady);

    /** app.js: true while Live shows the Claude Code source (only changes wording). */
    function setClaudeCodeSource(on) {
      if (claudeSource === !!on) return;
      claudeSource = !!on;
      if (root.querySelector('[data-panel="suggestions"]')) renderSuggestions();
    }

    function setDemoMode(isDemo) {
      demo = !!isDemo;
      modePill.textContent = demo ? "Demo" : "Live";
      modePill.classList.toggle("demo", demo);
      return load();
    }

    return {
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        if (liveTimer != null) clearTimeout(liveTimer);
        pauseTransport();
        replayIndexListeners = [];
        replayMountEl = null;
        if (root.parentNode) root.parentNode.removeChild(root);
      },
      reload: load,
      focusLatestSession: focusLatestSession,
      setReplayEvents: setReplayEvents,
      addLiveRow: addLiveRow,
      clearLiveRows: clearLiveRows,
      /* test-only: not used by the page */
      __testLiveState: function () {
        return {
          rows: liveRows,
          models: liveModels(ledger.byModel()).length,
          agents: ledger.agents().length,
          claudeSource: claudeSource,
          whatIf: lastWhatIf.map(function (s) {
            return { id: s.id, cost: s.cost };
          })
        };
      },
      setReplayEmptyText: setReplayEmptyText,
      setClaudeCodeSource: setClaudeCodeSource,
      onReady: onReady,
      setDemoMode: setDemoMode,
      showTab: showTab,
      mountReplay: mountReplay,
      getReplayController: getReplayController,
      onReplayIndex: onReplayIndex,
      setReplayIndex: setReplayIndex,
      play: playTransport,
      pause: pauseTransport,
      setSpeed: setSpeed,
      getTransportState: getTransportState,
      getConfig: function () {
        return CONFIG;
      },
      /** Test helpers */
      _api: {
        forecast: forecast,
        routingSuggestions: routingSuggestions,
        whatIfScenarios: whatIfScenarios,
        costFor: costFor,
        usageByModel: usageByModel,
        buildTreeAt: buildTreeAt
      }
    };
  }

  global.Insights = {
    init: init,
    CONFIG: CONFIG,
    /** Pure helpers for unit-style checks without DOM */
    analyze: {
      forecast: forecast,
      routingSuggestions: routingSuggestions,
      whatIfScenarios: whatIfScenarios,
      suggestionsFromAgents: suggestionsFromAgents,
      whatIfFromAgents: whatIfFromAgents,
      bucketsCost: bucketsCost,
      createLiveLedger: createLiveLedger,
      costFor: costFor,
      formatMoney: formatMoney,
      usageByModel: usageByModel,
      totalCost: totalCost,
      buildTreeAt: buildTreeAt,
      normalizeModel: normalizeModel,
      latestSessionIdFromEvents: latestSessionIdFromEvents,
      sessionIds: sessionIds
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
