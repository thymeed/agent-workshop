/**
 * Session Bill: the usage counters and their DOM. Owns the demo usage baseline and does
 * all bill math through dashboard/bill-math.js. Exposed as window.WorkshopBill. The
 * shared session state object is passed in by reference, so the rest of the dashboard
 * keeps reading `state.usage` / `state.calls` / `state.subs` unchanged.
 */
(function () {
  "use strict";

  var d = null;
  var lastDemoUsageTotal = 0;

  function init(deps) {
    d = deps || {};
  }

  function usage() {
    return d.state.usage;
  }

  function syncDailyStats() {
    if (!d.cards()) return;
    if (d.getMode() === "live") {
      if (typeof d.cards().syncLiveSubs === "function") d.cards().syncLiveSubs(d.state.subs);
      return;
    }
    var total = d.billMath.usageGrandTotal(d.state.usage);
    var delta = total - lastDemoUsageTotal;
    if (delta > 0 && typeof d.cards().addTokens === "function") d.cards().addTokens(delta);
    lastDemoUsageTotal = total;
  }

  /** Paint the bill grid, the session total, and the savings comparison. */
  function render() {
    var u = usage();
    var m = d.billMath;
    var els = d.billEls;
    var costs = {};
    ["opus", "fable", "sonnet", "haiku", "explorer", "researcher"].forEach(function (key) {
      var b = u[key];
      costs[key] = m.bucketCost(m.rateKeyFor(key), b);
      /* IN = uncached + cache read + cache write; the tip lists the three parts. */
      els[key + "In"].textContent = m.formatTokens(m.bucketInput(b));
      setInTip(els[key + "In"], key, b);
      els[key + "Out"].textContent = m.formatTokens(b && b.out);
      els[key + "Cost"].textContent = m.formatMoney(costs[key]);
    });
    syncLabels();
    renderLanes();

    var sessionTotal = costs.opus + costs.fable + costs.sonnet + costs.haiku;
    /* The same tokens (cache parts and long share included) priced at Opus rates. */
    var everything = m.emptyBucket();
    ["opus", "fable", "sonnet", "haiku"].forEach(function (key) {
      m.addParts(everything, u[key]);
    });
    var allOpus = m.bucketCost("opus", everything);

    els.sessionTotal.textContent = m.formatMoney(sessionTotal);
    els.allOpus.textContent = m.formatMoney(allOpus);
    if (d.hud.sessionCost) d.hud.sessionCost.textContent = m.formatMoney(sessionTotal);

    if (sessionTotal > 0 && allOpus > sessionTotal) {
      var mult = allOpus / Math.max(sessionTotal, 0.0001);
      els.multiplier.textContent = "~" + (mult >= 10 ? Math.round(mult) : mult.toFixed(1)) + "×";
      els.savingsNote.textContent =
        m.formatMoney(allOpus) + " → " + m.formatMoney(sessionTotal) + " · vs all-Opus";
    } else if (sessionTotal > 0) {
      els.multiplier.textContent = "~1×";
      els.savingsNote.textContent = "routed cost near all-Opus";
    } else {
      els.multiplier.textContent = "n/a";
      els.savingsNote.textContent = "savings vs all-Opus";
    }

    var shareTotal = sessionTotal || 0;
    function setShare(el, cost) {
      el.style.width = (shareTotal > 0 ? (cost / shareTotal) * 100 : 0) + "%";
    }
    setShare(els.shareOpus, costs.opus);
    setShare(els.shareFable, costs.fable);
    setShare(els.shareSonnet, costs.sonnet);
    setShare(els.shareHaiku, costs.haiku);
  }

  var ROW_LABEL = {
    opus: "Opus",
    fable: "Fable",
    sonnet: "Sonnet",
    haiku: "Haiku",
    explorer: "explorer",
    researcher: "researcher"
  };

  /* Claude Code shows the slot's card name on the Haiku sub-rows (explorer slot = researcher,
     researcher slot = reviewer). Demo and Cursor keep the raw slot names. */
  function subRowLabel(key) {
    if (d.cardNames && d.cardNames()) {
      return key === "explorer" ? "researcher" : "reviewer";
    }
    return ROW_LABEL[key];
  }

  /** Paint the Haiku sub-row names (and their In tips) for the current source. */
  function syncLabels() {
    if (!d || !d.billEls) return;
    var els = d.billEls;
    ["explorer", "researcher"].forEach(function (key) {
      if (els[key + "Name"]) els[key + "Name"].textContent = subRowLabel(key);
      if (els[key + "In"]) setInTip(els[key + "In"], key, usage()[key]);
    });
    /* Claude Code always hides the legacy Haiku sub-rows (their lanes take the place);
       Demo and Cursor hide them only while Haiku lanes exist. Screen only. */
    var haikuLanes = laneList(usage().haiku).length > 0;
    ["explorer", "researcher"].forEach(function (key) {
      var legacy = els[key + "In"] && els[key + "In"].parentNode;
      if (legacy) legacy.hidden = (d.cardNames && d.cardNames()) || haikuLanes;
    });
  }

  /* Wire roles are slot keys; these are the names the Claude Code cards show for them. */
  var LANE_ROLE = {
    advisor: "planner",
    worker: "worker",
    explorer: "researcher",
    researcher: "reviewer"
  };
  var laneRows = {};

  /** A model bucket's lanes in display order with their labels: main, subagents, other. */
  function laneList(bucket) {
    var main = [];
    var subs = [];
    var other = [];
    var seen = {};
    ((bucket && bucket.lanes) || []).forEach(function (lane) {
      if (lane.id === "main") {
        main.push({ label: "main", lane: lane });
      } else if (lane.id === "other") {
        other.push({ label: lane.count > 0 ? "other (" + lane.count + ")" : "other", lane: lane });
      } else {
        var name = Object.prototype.hasOwnProperty.call(LANE_ROLE, lane.role)
          ? LANE_ROLE[lane.role]
          : "subagent";
        seen[name] = (seen[name] || 0) + 1;
        subs.push({ label: name + " " + seen[name], lane: lane });
      }
    });
    return main.concat(subs, other);
  }

  /** Paint each model's lane rows under it; Haiku lanes take the legacy sub-rows' place. */
  function renderLanes() {
    var m = d.billMath;
    var els = d.billEls;
    m.MODEL_KEYS.forEach(function (key) {
      var modelRow = els[key + "In"] && els[key + "In"].parentNode;
      if (!modelRow) return;
      var list = laneList(usage()[key]);
      var rows = laneRows[key] || (laneRows[key] = []);
      while (rows.length > list.length) {
        var gone = rows.pop();
        gone.parentNode.removeChild(gone);
      }
      list.forEach(function (item, i) {
        var tr = rows[i];
        if (!tr) {
          var doc = modelRow.ownerDocument;
          tr = doc.createElement("tr");
          tr.className = "bill-sub bill-lane " + key;
          for (var c = 0; c < 5; c++) tr.appendChild(doc.createElement("td"));
          tr.children[0].className = "model-name";
          tr.children[4].className = "cost-cell";
          modelRow.parentNode.insertBefore(tr, (rows[i - 1] || modelRow).nextSibling);
          rows.push(tr);
        }
        var cells = tr.children;
        cells[0].textContent = item.label;
        cells[1].textContent = m.formatTokens(m.bucketInput(item.lane));
        setInTip(cells[1], key, item.lane, item.label);
        cells[2].textContent = m.formatTokens(item.lane.out);
        cells[4].textContent = m.formatMoney(m.bucketCost(m.rateKeyFor(key), item.lane));
      });
    });
  }

  /** The In cell's tip: the three input parts, each counted once. */
  function setInTip(el, key, b, label) {
    if (!el || typeof el.setAttribute !== "function") return;
    var f = d.billMath.formatTokens;
    el.setAttribute("data-tip", (label || subRowLabel(key)) + " input");
    el.setAttribute(
      "data-tip-detail",
      "uncached " +
        f(b && b.in) +
        " · cache read " +
        f(b && b.cacheRead) +
        " · cache write " +
        f(b && b.cacheWrite)
    );
  }

  /** Which station's spark an incoming usage row belongs to. */
  function sparkRoleFor(role, model) {
    /* The Lead keeps its own station whatever model it runs on. */
    if (role === "parent" || role === "opus") return "opus";
    if (role === "advisor" || role === "fable") return "advisor";
    if (role === "worker" || role === "sonnet") return "worker";
    if (role === "explorer") return "explorer";
    if (role === "researcher") return "researcher";
    if (model === "fable") return "advisor";
    if (model === "sonnet") return "worker";
    if (model === "haiku") return "explorer";
    return "opus";
  }

  /** Add one usage row to the session totals; true if it carried tokens. opts.skipDaily skips
     the daily counter, opts.skipSpark leaves the stage dot to the caller. */
  function addUsage(usageRow, opts) {
    opts = opts || {};
    if (!usageRow) return false;
    var m = d.billMath;
    var role = String(usageRow.role || "").toLowerCase();
    var model = m.normalizeModel(usageRow.model, role);
    /* Clean parts: uncached in, out, cache read, cache write, and the row's long-prompt flag. */
    var parts = m.usageParts(usageRow);
    var tokens = parts.in + parts.cacheRead + parts.cacheWrite + parts.out;
    if (!tokens) return false;

    var u = usage();
    m.addParts(u[model], parts);
    m.addLane(u[model], usageRow, parts);
    /* Only Haiku rows feed the explorer/researcher sublines: a Reviewer on Opus is Opus only. */
    if (model === "haiku") {
      if (role === "explorer" || role === "researcher") {
        m.addParts(u[role], parts);
      } else {
        /* Live may send model=haiku without a role. Attribute to explorer by default. */
        m.addParts(u.explorer, parts);
      }
    }
    render();

    var spark = sparkRoleFor(role, model);
    if (!opts.skipSpark) d.tipSpark(spark);
    if (opts.skipDaily) return true;
    if (d.getMode() === "live" && d.cards() && typeof d.cards().addTokens === "function") {
      d.cards().addTokens(tokens, spark);
    } else {
      syncDailyStats();
    }
    return true;
  }

  /** Replace the whole usage snapshot (demo beats, replay seek). */
  function setUsageSnapshot(snap, sparkRole) {
    var m = d.billMath;
    d.state.usage = m.emptyUsage();
    var u = d.state.usage;
    if (!snap) {
      render();
      return;
    }
    m.MODEL_KEYS.forEach(function (key) {
      if (!snap[key]) return;
      m.addParts(u[key], snap[key]);
    });
    /* The Haiku row is the max of its explorer/researcher sublines and any explicit haiku,
       part by part (long share included). */
    var subs = m.emptyBucket();
    m.addParts(subs, u.explorer);
    m.addParts(subs, u.researcher);
    ["in", "out", "cacheRead", "cacheWrite"].forEach(function (part) {
      if (subs[part] > u.haiku[part]) u.haiku[part] = subs[part];
      if (subs.long[part] > u.haiku.long[part]) u.haiku.long[part] = subs.long[part];
    });
    render();
    if (sparkRole) d.tipSpark(sparkRole);
    syncDailyStats();
  }

  /** Swap in a prebuilt usage object and re-baseline the demo daily counter. */
  function replaceUsage(next) {
    d.state.usage = next || d.billMath.emptyUsage();
    lastDemoUsageTotal = 0;
    syncDailyStats();
  }

  /** Zero the session usage and the demo baseline, then repaint. */
  function resetUsage() {
    d.state.usage = d.billMath.emptyUsage();
    lastDemoUsageTotal = 0;
    render();
  }

  /** A copy of the usage table and the demo baseline (later changes do not reach it). */
  function snapshot() {
    return { usage: JSON.parse(JSON.stringify(usage())), demoTotal: lastDemoUsageTotal };
  }

  /** Put a snapshot() back and repaint. The snapshot stays unchanged, so it can be reused. */
  function restore(snap) {
    if (!snap || !snap.usage) return;
    d.state.usage = JSON.parse(JSON.stringify(snap.usage));
    lastDemoUsageTotal = Number(snap.demoTotal) || 0;
    render();
  }

  /** Re-baseline the demo daily counter without touching the usage table. */
  function resetDemoTotal() {
    lastDemoUsageTotal = 0;
  }

  function setCalls(n) {
    d.state.calls = n;
    d.advisorCallsEl.textContent = String(n);
  }

  function setSubs(n) {
    d.state.subs = n;
    if (d.hud.subs) d.hud.subs.textContent = String(n);
    syncDailyStats();
  }

  /** view: the chip entry of WorkshopEffort.view() ({ text, tip, detail }). */
  function setEffort(view) {
    var el = d.hud.effort;
    if (!el) return;
    el.textContent = (view && view.text) || "–";
    var chip = el.parentElement;
    if (chip && view && view.tip) {
      chip.setAttribute("data-tip", view.tip);
      chip.setAttribute("data-tip-detail", view.detail);
    }
  }

  window.WorkshopBill = {
    init: init,
    render: render,
    syncLabels: syncLabels,
    addUsage: addUsage,
    setUsageSnapshot: setUsageSnapshot,
    replaceUsage: replaceUsage,
    resetUsage: resetUsage,
    snapshot: snapshot,
    restore: restore,
    resetDemoTotal: resetDemoTotal,
    syncDailyStats: syncDailyStats,
    setCalls: setCalls,
    setSubs: setSubs,
    setEffort: setEffort,
    sparkRoleFor: sparkRoleFor
  };
})();
