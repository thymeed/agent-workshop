/**
 * Pure bill/usage math: rate table, token and money formatting, model normalization,
 * and session-summary serialization. No DOM and no shared state, so it can be unit
 * tested directly (see test/unit/bill-math.test.js). Loaded before app.js.
 */
(function () {
  "use strict";

  /*
   * USD per 1M tokens, from https://platform.claude.com/docs/en/about-claude/pricing (read
   * 2026-11-30). `in` is uncached input, `cacheWrite` the 5-minute cache write rate (the parser
   * keeps only the write total, so 1-hour writes are under-priced), `cacheRead` a cache hit.
   * Explicit numbers on purpose: the cache-read share of the input rate differs per model.
   */
  var RATES = {
    opus: { in: 4.0, cacheWrite: 5.0, cacheRead: 0.2, out: 20.0 },
    fable: { in: 8.0, cacheWrite: 10.0, cacheRead: 0.2, out: 40.0 },
    sonnet: { in: 2.0, cacheWrite: 2.5, cacheRead: 0.1, out: 10.0 },
    haiku: { in: 0.1, cacheWrite: 0.125, cacheRead: 0.01, out: 0.5 }
  };

  /** Long-tier rates (same page) for a request whose prompt is over LONG_PROMPT_TOKENS. Haiku only. */
  var LONG_RATES = {
    haiku: { in: 0.5, cacheWrite: 0.625, cacheRead: 0.05, out: 2.5 }
  };
  var LONG_PROMPT_TOKENS = 100000;

  /** Token parts of a bucket, in the order they are priced. Each token is in exactly one. */
  var PARTS = ["in", "cacheRead", "cacheWrite", "out"];

  var MODEL_KEYS = ["opus", "fable", "sonnet", "haiku", "explorer", "researcher"];

  /** In/out as before: a number or numeric string, finite and above 0; anything else is 0. */
  function count(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  }

  /** Cache parts and promptTokens: only a finite number above 0 counts (a string is 0). */
  function strictCount(v) {
    return typeof v === "number" && isFinite(v) && v > 0 ? v : 0;
  }

  function partOf(obj, part) {
    if (!obj || typeof obj !== "object") return 0;
    return part === "in" || part === "out" ? count(obj[part]) : strictCount(obj[part]);
  }

  function emptyParts() {
    return { in: 0, out: 0, cacheRead: 0, cacheWrite: 0 };
  }

  /**
   * A usage bucket: the four token parts, plus `long`, the share of them that came from
   * long-prompt rows. The split does not depend on the model, so a bucket can be re-priced at
   * another model (What-if) and keep its tier.
   */
  function emptyBucket() {
    var b = emptyParts();
    b.long = emptyParts();
    return b;
  }

  function emptyUsage() {
    var out = {};
    MODEL_KEYS.forEach(function (key) {
      out[key] = emptyBucket();
    });
    return out;
  }

  /**
   * One usage row as clean parts. `long` is true when the row's request prompt is over
   * LONG_PROMPT_TOKENS: the row's promptTokens (the whole request's prompt, carried by every
   * row of it), or without one (Demo, Cursor, older rows) its own in + cacheRead + cacheWrite.
   */
  function usageParts(row) {
    var p = {
      in: partOf(row, "in"),
      out: partOf(row, "out"),
      cacheRead: partOf(row, "cacheRead"),
      cacheWrite: partOf(row, "cacheWrite")
    };
    /* The request's size, never smaller than this row's own prompt parts (a forged or
       short promptTokens can't pull a long row down to the standard tier). */
    var prompt = Math.max(strictCount(row && row.promptTokens), p.in + p.cacheRead + p.cacheWrite);
    p.long = prompt > LONG_PROMPT_TOKENS;
    return p;
  }

  /**
   * Add usageParts() of a row, or another bucket with its long share, into a bucket. Missing
   * fields read as 0, so a bucket from an older snapshot (in/out only) takes new parts.
   */
  function addParts(bucket, parts) {
    if (!bucket || !parts) return;
    var into = bucket.long && typeof bucket.long === "object" ? bucket.long : null;
    if (!into) into = bucket.long = emptyParts();
    var fromLong = parts.long && typeof parts.long === "object" ? parts.long : null;
    PARTS.forEach(function (part) {
      var n = partOf(parts, part);
      var l = fromLong ? Math.min(n, partOf(fromLong, part)) : parts.long === true ? n : 0;
      bucket[part] = partOf(bucket, part) + n;
      into[part] = partOf(into, part) + l;
    });
  }

  /** Subagent instances per model row that get their own lane; later ones fold into "other". */
  var LANE_CAP = 12;
  /* Path-free lane ids only: the parent, a child file's ordinal, or the fold. */
  var LANE_ID = /^(main|other|subagent:[0-9]{1,6})$/;

  /**
   * Add a row's parts to its lane inside a model bucket (`bucket.lanes`, first seen order). Call
   * it beside addParts() on the same bucket; the bucket stays inclusive. A row without a lane
   * (Demo, Cursor) adds none. "main" is not counted toward LANE_CAP. The "other" lane carries
   * `count`, the number of instances folded into it.
   */
  function addLane(bucket, row, parts) {
    var id = row && row.lane;
    if (!bucket || !parts || typeof id !== "string" || !LANE_ID.test(id)) return;
    var some = PARTS.some(function (part) {
      return partOf(parts, part) > 0;
    });
    if (!some) return;
    var lanes = bucket.lanes || (bucket.lanes = []);
    function find(key) {
      return lanes.filter(function (l) {
        return l.id === key;
      })[0];
    }
    var lane = id === "other" ? null : find(id);
    if (!lane) {
      var kept = lanes.filter(function (l) {
        return l.id !== "main" && l.id !== "other";
      }).length;
      var fold = id === "other" || (id !== "main" && kept >= LANE_CAP);
      lane = fold ? find("other") : null;
      if (!lane) {
        lane = emptyBucket();
        lane.id = fold ? "other" : id;
        lane.role =
          !fold && typeof row.role === "string" && /^[a-z]{1,20}$/.test(row.role) ? row.role : "";
        if (fold) lane.members = [];
        lanes.push(lane);
      }
      if (fold) {
        if (id !== "other" && lane.members.indexOf(id) < 0) lane.members.push(id);
        lane.count = lane.members.length;
      }
    }
    addParts(lane, parts);
  }

  /** Total input of a bucket: uncached + cache read + cache write. */
  function bucketInput(bucket) {
    return partOf(bucket, "in") + partOf(bucket, "cacheRead") + partOf(bucket, "cacheWrite");
  }

  /**
   * The one cost formula: the Bill, the session summary and Insights all call it. Each part is
   * priced once: its long share at the model's long rate (Haiku only), the rest at the
   * standard rate. A model without a rate bills as Opus.
   */
  function bucketCost(modelKey, bucket) {
    var std = RATES[modelKey] || RATES.opus;
    var longRates = LONG_RATES[modelKey] || std;
    var long = bucket && bucket.long && typeof bucket.long === "object" ? bucket.long : null;
    var cost = 0;
    PARTS.forEach(function (part) {
      var total = partOf(bucket, part);
      var l = long ? Math.min(total, partOf(long, part)) : 0;
      cost += ((total - l) / 1000000) * std[part] + (l / 1000000) * longRates[part];
    });
    return cost;
  }

  /** Total input (cache included) + output tokens. Explorer/researcher are Haiku sublines. */
  function usageGrandTotal(usage) {
    var t = 0;
    if (!usage) return 0;
    Object.keys(usage).forEach(function (key) {
      if (key === "explorer" || key === "researcher") return;
      var bucket = usage[key];
      if (!bucket) return;
      t += bucketInput(bucket) + partOf(bucket, "out");
    });
    return t;
  }

  function formatTokens(n) {
    n = Math.max(0, Math.round(n || 0));
    if (n >= 1000000) {
      return (n / 1000000).toFixed(n % 100000 === 0 ? 1 : 2).replace(/\.00$/, ".0") + "M";
    }
    if (n >= 1000) return Math.round(n / 1000) + "K";
    return String(n);
  }

  function formatMoney(n) {
    if (!isFinite(n) || n < 0) n = 0;
    if (n > 0 && n < 0.01) return "$" + n.toFixed(3);
    return "$" + n.toFixed(2);
  }

  /** Model/role to the four billed rate buckets. Explorer and researcher bill as Haiku. */
  function normalizeModel(model, role) {
    var m = String(model || "").toLowerCase();
    var r = String(role || "").toLowerCase();
    if (m === "opus" || m === "fable" || m === "sonnet" || m === "haiku") return m;
    if (r === "parent" || r === "opus") return "opus";
    if (r === "advisor" || r === "fable") return "fable";
    if (r === "worker" || r === "sonnet") return "sonnet";
    if (r === "explorer" || r === "researcher" || r === "haiku") return "haiku";
    return "opus";
  }

  /** The rate bucket a display row bills against (explorer/researcher share Haiku). */
  function rateKeyFor(modelKey) {
    return modelKey === "explorer" || modelKey === "researcher" ? "haiku" : modelKey;
  }

  /** Sum of the four billed buckets. Explorer/researcher ride on Haiku, not on top of it. */
  function sessionCostTotal(usage) {
    var u = usage || emptyUsage();
    return ["opus", "fable", "sonnet", "haiku"].reduce(function (sum, key) {
      return sum + bucketCost(key, u[key]);
    }, 0);
  }

  /**
   * Serialize a session summary. Pure: every input comes from ctx, so the caller owns
   * session state and this can be unit tested without a dashboard.
   * @param {{usage: object, mode?: string, projectId?: string|null, projectLabel?: string|null,
   *          disclaimer?: string, advisorCalls?: number, subagents?: number,
   *          activity?: object[]}} ctx
   */
  function buildSessionSummary(ctx) {
    var c = ctx || {};
    var u = c.usage || emptyUsage();
    /* inputTokens is the total input (uncached + cache read + cache write); the two cache
       parts are listed on their own as well. */
    var models = MODEL_KEYS.map(function (key) {
      var bucket = u[key];
      return {
        model: key,
        inputTokens: bucketInput(bucket),
        cacheReadTokens: partOf(bucket, "cacheRead"),
        cacheWriteTokens: partOf(bucket, "cacheWrite"),
        outputTokens: partOf(bucket, "out"),
        estimatedCostUsd: Number(bucketCost(rateKeyFor(key), bucket).toFixed(6))
      };
    });
    var billed = ["opus", "fable", "sonnet", "haiku"];
    function billedSum(read) {
      return billed.reduce(function (n, k) {
        return n + read(u[k]);
      }, 0);
    }
    function partSum(part) {
      return billedSum(function (b) {
        return partOf(b, part);
      });
    }

    return {
      generatedAt: c.generatedAt || new Date().toISOString(),
      mode: c.mode || "demo",
      projectId: c.projectId || null,
      projectLabel: c.projectLabel || null,
      disclaimer: c.disclaimer || "",
      totals: {
        inputTokens: billedSum(bucketInput),
        cacheReadTokens: partSum("cacheRead"),
        cacheWriteTokens: partSum("cacheWrite"),
        outputTokens: partSum("out"),
        estimatedCostUsd: Number(sessionCostTotal(u).toFixed(6))
      },
      models: models,
      advisorCalls: Number(c.advisorCalls) || 0,
      subagents: Number(c.subagents) || 0,
      activity: (c.activity || []).map(function (a) {
        return { t: a.t, role: a.role, kind: a.kind, path: a.path, detail: a.detail };
      })
    };
  }

  function csvCell(value) {
    var s = value == null ? "" : String(value);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function summaryToCsv(summary) {
    /* The CSV keeps its four columns (a stable contract, pinned in dashboard-units);
       inputTokens already includes cache, and the JSON summary carries the parts. */
    var lines = ["model,inputTokens,outputTokens,estimatedCostUsd"];
    summary.models.forEach(function (row) {
      lines.push([row.model, row.inputTokens, row.outputTokens, row.estimatedCostUsd].join(","));
    });
    lines.push(
      [
        "TOTAL (excl. explorer/researcher; in Haiku)",
        summary.totals.inputTokens,
        summary.totals.outputTokens,
        summary.totals.estimatedCostUsd
      ].join(",")
    );
    lines.push("");
    lines.push(csvCell("note") + "," + csvCell(summary.disclaimer));
    return lines.join("\n") + "\n";
  }

  window.WorkshopBillMath = {
    RATES: RATES,
    LONG_RATES: LONG_RATES,
    LONG_PROMPT_TOKENS: LONG_PROMPT_TOKENS,
    MODEL_KEYS: MODEL_KEYS,
    emptyBucket: emptyBucket,
    emptyUsage: emptyUsage,
    usageParts: usageParts,
    addParts: addParts,
    LANE_CAP: LANE_CAP,
    addLane: addLane,
    bucketInput: bucketInput,
    bucketCost: bucketCost,
    usageGrandTotal: usageGrandTotal,
    formatTokens: formatTokens,
    formatMoney: formatMoney,
    normalizeModel: normalizeModel,
    rateKeyFor: rateKeyFor,
    sessionCostTotal: sessionCostTotal,
    buildSessionSummary: buildSessionSummary,
    csvCell: csvCell,
    summaryToCsv: summaryToCsv
  };
})();
