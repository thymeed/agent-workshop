(function () {
  "use strict";

  var STEP_MS = 1500;
  var ACTIVITY_CAP = 40;
  /* Pure bill/usage math lives in dashboard/bill-math.js so it can be unit tested
     without a browser. Aliased to the old names so call sites are unchanged. */
  var billMath = window.WorkshopBillMath;
  var activity = window.WorkshopActivity;
  var activityKindBucket = activity.activityKindBucket;
  var view = window.WorkshopViewMode;
  var setViewMode = view.setViewMode;
  var remountHistoryReplayIfNeeded = view.remountHistoryReplayIfNeeded;
  var togglePanels = view.togglePanels;
  var updateHistoryHint = view.updateHistoryHint;
  var projects = window.WorkshopProjects;
  var demo = window.WorkshopDemo;
  var bill = window.WorkshopBill;
  var renderBill = bill.render;
  var addUsage = bill.addUsage;
  var setUsageSnapshot = bill.setUsageSnapshot;
  var setCalls = bill.setCalls;
  var setSubs = bill.setSubs;
  var effortState = window.WorkshopEffort.create(window.RoleProfiles);
  var presence = window.WorkshopPresence;
  var setLivePresence = presence.setLivePresence;
  var scheduleQuietHealthy = presence.scheduleQuietHealthy;
  var clearQuietHealthyTimer = presence.clearQuietTimer;
  var formatSyncAge = presence.formatSyncAge;
  var refreshSyncAgeChip = presence.refreshSyncAgeChip;
  var startSyncAgePoll = presence.startSyncAgePoll;
  var applyBridgeSyncMeta = presence.applyBridgeSyncMeta;
  var steps = demo.steps;
  var emptyUsage = billMath.emptyUsage;
  var usageGrandTotal = billMath.usageGrandTotal;
  var formatMoney = billMath.formatMoney;
  var summaryToCsv = billMath.summaryToCsv;
  var BRIDGE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin)
    ? location.origin
    : "http://127.0.0.1:3847";

  var AgentCards = window.AgentCards;
  var escapeHtml = window.SafeHtml.escapeHtml;
  var cards = {};
  var statusEls = {};

  var demoBtn = document.getElementById("demoBtn");
  var modeDemo = document.getElementById("modeDemo");
  var modeLive = document.getElementById("modeLive");
  var liveHint = document.getElementById("liveHint");
  var livePresenceBanner = document.getElementById("livePresenceBanner");
  var liveCoach = document.getElementById("liveCoach");
  var liveCoachDismiss = document.getElementById("liveCoachDismiss");
  var projectPicker = document.getElementById("projectPicker");
  var footerProject = document.getElementById("footerProject");
  var sessionLog = document.getElementById("sessionLog");
  var activityRead = document.getElementById("activityRead");
  var activityEdit = document.getElementById("activityEdit");
  var activityRun = document.getElementById("activityRun");
  var currentProjectLabel = null;
  var currentProjectId = null;
  var advisorCallsEl = document.getElementById("advisorCalls");
  var advisorLastEl = document.getElementById("advisorLast");
  var billEls = {
    opusIn: document.getElementById("billOpusIn"),
    opusOut: document.getElementById("billOpusOut"),
    opusCost: document.getElementById("billOpusCost"),
    fableIn: document.getElementById("billFableIn"),
    fableOut: document.getElementById("billFableOut"),
    fableCost: document.getElementById("billFableCost"),
    sonnetIn: document.getElementById("billSonnetIn"),
    sonnetOut: document.getElementById("billSonnetOut"),
    sonnetCost: document.getElementById("billSonnetCost"),
    haikuIn: document.getElementById("billHaikuIn"),
    haikuOut: document.getElementById("billHaikuOut"),
    haikuCost: document.getElementById("billHaikuCost"),
    explorerIn: document.getElementById("billExplorerIn"),
    explorerOut: document.getElementById("billExplorerOut"),
    explorerCost: document.getElementById("billExplorerCost"),
    explorerName: document.getElementById("billExplorerName"),
    researcherName: document.getElementById("billResearcherName"),
    researcherIn: document.getElementById("billResearcherIn"),
    researcherOut: document.getElementById("billResearcherOut"),
    researcherCost: document.getElementById("billResearcherCost"),
    sessionTotal: document.getElementById("billSessionTotal"),
    allOpus: document.getElementById("billAllOpus"),
    multiplier: document.getElementById("billMultiplier"),
    savingsNote: document.getElementById("billSavingsNote"),
    illustrative: document.getElementById("billIllustrative"),
    shareOpus: document.getElementById("shareOpus"),
    shareFable: document.getElementById("shareFable"),
    shareSonnet: document.getElementById("shareSonnet"),
    shareHaiku: document.getElementById("shareHaiku")
  };
  var asksLabel = document.getElementById("asksLabel");
  var delegatesLabel = document.getElementById("delegatesLabel");
  var hudSessionCost = document.getElementById("hudSessionCost");
  var hudActiveRole = document.getElementById("hudActiveRole");
  var hudSubs = document.getElementById("hudSubs");
  var hudEffort = document.getElementById("hudEffort");
  /** Estimates glossary. Bill + Insights share this trust-layer wording. */
  var ESTIMATES_DISCLAIMER = "Estimates · not official invoices";
  var hudSyncAge = document.getElementById("hudSyncAge");
  (function ensureHudSyncAge() {
    if (hudSyncAge) return;
    var chips = document.querySelector(".hud-chips");
    if (!chips) return;
    var chip = document.createElement("span");
    chip.className = "hud-chip sync-age";
    chip.setAttribute(
      "title",
      "Near-real file polling · last bridge transcript scan (not hook-level realtime)"
    );
    chip.setAttribute("data-tip", "Sync age");
    chip.setAttribute(
      "data-tip-detail",
      "Near-real file polling · last bridge transcript scan (not hook-level realtime)"
    );
    chip.innerHTML = 'sync <strong id="hudSyncAge">n/a</strong>';
    chips.appendChild(chip);
    hudSyncAge = document.getElementById("hudSyncAge");
  })();
  (function tipExistingSyncAge() {
    var chip = hudSyncAge && hudSyncAge.closest ? hudSyncAge.closest(".hud-chip") : null;
    if (!chip || chip.hasAttribute("data-tip")) return;
    chip.setAttribute("data-tip", "Sync age");
    chip.setAttribute(
      "data-tip-detail",
      "Near-real file polling · last bridge transcript scan (not hook-level realtime)"
    );
  })();
  var stageToast = document.getElementById("stageToast");
  var appEl = document.getElementById("app");
  var drawersEl = document.getElementById("drawers");
  var drawerActivity = document.getElementById("drawerActivity");
  var drawerBill = document.getElementById("drawerBill");
  var drawerLog = document.getElementById("drawerLog");
  var drawerStations = document.getElementById("drawerStations");
  var drawerInsights = document.getElementById("drawerInsights");
  var drawerHistory = document.getElementById("drawerHistory");
  var historyHint = document.getElementById("historyHint");
  var panelsBtn = document.getElementById("panelsBtn");
  var soundBtn = document.getElementById("soundBtn");
  var viewStageBtn = document.getElementById("viewStage");
  var viewInsightsBtn = document.getElementById("viewInsights");
  var viewHistoryBtn = document.getElementById("viewHistory");
  var toastTimer = null;
  var replaySessionActive = false;
  /* Claude Code replay guard (dashboard/claude-replay-guard.js): the Live state a replay
     overwrites, and the Live rows that arrive meanwhile. Created next to the stage code below. */
  var replayGuard = null;
  var lastReplayIndex = -1;
  var ReplayStage = window.ReplayStage || null;

  /* Move station cards into Stations drawer (keep same card/status IDs). */
  (function relocateStations() {
    var panel = document.getElementById("stationsPanel");
    var body = document.getElementById("stationsDrawerBody");
    if (panel && body) {
      while (panel.firstChild) body.appendChild(panel.firstChild);
      panel.remove();
    }
  })();

  /* Card module after relocate so avatars/privacy/daily-stats mount on final DOM. */
  var isBridgeOrigin = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin);
  if (AgentCards && typeof AgentCards.init === "function") {
    AgentCards.init(document.getElementById("stationsDrawerBody"), {
      demo: !isBridgeOrigin
    });
    cards = AgentCards.getCards();
    statusEls = AgentCards.getStatusEls();
  } else {
    cards = {
      opus: document.getElementById("card-opus"),
      advisor: document.getElementById("card-advisor"),
      worker: document.getElementById("card-worker"),
      explorer: document.getElementById("card-explorer"),
      researcher: document.getElementById("card-researcher")
    };
    statusEls = {
      opus: document.getElementById("status-opus"),
      advisor: document.getElementById("status-advisor"),
      worker: document.getElementById("status-worker"),
      explorer: document.getElementById("status-explorer"),
      researcher: document.getElementById("status-researcher")
    };
  }

  var mode = "demo"; /* demo | live */
  var insightsPanel = null;
  var claudeHistory = null; /* Claude Code older sessions in the History sheet (created below) */

  /* Insights sheet. Mount inside #drawerInsights (not a stacked sibling under drawers). */
  if (window.Insights && typeof window.Insights.init === "function") {
    try {
      insightsPanel = window.Insights.init(
        document.getElementById("insightsDrawerBody") ||
          document.getElementById("drawerInsights") ||
          document.body,
        { demo: mode === "demo" }
      );
      if (insightsPanel && typeof insightsPanel.onReady === "function") {
        insightsPanel.onReady(remountHistoryReplayIfNeeded);
      }
    } catch (_insightsErr) {}
  }
  /* Replay → stage wiring is registered after onReplayIndexChange is defined (below). */
  var playing = false;
  var timers = [];
  /** Live event ids already applied to UI + daily stats, keyed by project scope. */
  var liveSeenByProject = {};
  var es = null;
  var livePoll = null;
  /** Bounded SSE auto-reconnect: backoff doubles, stops after RECONNECT_MAX_ATTEMPTS. */
  var reconnectTimer = null;
  var reconnectAttempts = 0;
  var RECONNECT_MAX_ATTEMPTS = 6;
  var RECONNECT_BASE_MS = 1000;
  var RECONNECT_MAX_MS = 30000;
  /** A stream must hold this long before the attempt count is forgiven, so a bridge
      that accepts and immediately drops still converges to the cap. */
  var RECONNECT_STABLE_MS = 30000;
  var liveConnectedSince = 0;
  /** True while SSE is draining the bridge's initial backlog (connect / reload / reconnect). */
  var liveSseBacklogReplay = false;
  /* Live rows that arrive while a Claude replay owns the stage are applied without crates or
     sound cues once the replay ends (they still count in the Bill, the log and today's stats). */
  var quietLiveRows = false;
  var liveSseBacklogEndTimer = null;
  var LIVE_SSE_BACKLOG_QUIET_MS = 80;
  /** Live presence: file-origin | connecting | bridge-down | no-projects | quiet-healthy | streaming */
  var lastShipCelebrateAt = 0;
  var lastSessionCostForShip = 0;
  var jumpHighlightTimer = null;

  function scheduleLiveSseBacklogEnd() {
    if (liveSseBacklogEndTimer) clearTimeout(liveSseBacklogEndTimer);
    liveSseBacklogEndTimer = setTimeout(function () {
      liveSseBacklogReplay = false;
      liveSseBacklogEndTimer = null;
    }, LIVE_SSE_BACKLOG_QUIET_MS);
  }

  function armLiveSseBacklogReplay() {
    liveSseBacklogReplay = true;
    scheduleLiveSseBacklogEnd();
  }

  function touchLiveSseBacklogMessage() {
    if (!liveSseBacklogReplay) return;
    scheduleLiveSseBacklogEnd();
  }

  function clearLiveSseBacklogReplay() {
    if (liveSseBacklogEndTimer) clearTimeout(liveSseBacklogEndTimer);
    liveSseBacklogEndTimer = null;
    liveSseBacklogReplay = false;
  }
  var state = {
    calls: 0,
    subs: 0,
    liveSubs: {},
    usage: emptyUsage()
  };

  /** Shared with alerts.js and dashboard/sound.js through localStorage; sound.js reads it. */
  var SNOOZE_KEY = "ca.alerts.snoozeUntil";

  /* Audio cues live in dashboard/sound.js: role-tinted, limiter-protected, shared. */
  var sound = window.WorkshopSound || {
    play: function () {},
    toggle: function () {},
    isMuted: function () {
      return true;
    },
    syncBtn: function () {}
  };

  /* Stage director: characters, crates, portal */
  var CHAR_HOME = {
    opus: { x: 180, y: 150 },
    advisor: { x: 820, y: 150 },
    worker: { x: 500, y: 280 },
    explorer: { x: 280, y: 360 },
    researcher: { x: 720, y: 360 }
  };
  var PORTAL_PT = { x: 500, y: 445 };
  /* Read-only view of the current role labels. Each slot is a getter that asks
     RoleProfiles for the label now, so a holder of this object (demo-playbook, activity)
     follows apply() and no copy goes stale. Writes are ignored (or throw in strict code). */
  var ROLE_LABEL = (function () {
    var view = {};
    ["opus", "advisor", "worker", "explorer", "researcher"].forEach(function (slot) {
      Object.defineProperty(view, slot, {
        enumerable: true,
        get: function () {
          return window.RoleProfiles.label(slot);
        }
      });
    });
    return Object.freeze(view);
  })();

  var stageDirector = (function () {
    var cratesLayer = document.getElementById("cratesLayer");
    var sparksLayer = document.getElementById("sparksLayer");
    var portal = document.getElementById("mergePortal");
    var chars = {
      opus: document.getElementById("char-opus"),
      advisor: document.getElementById("char-advisor"),
      worker: document.getElementById("char-worker"),
      explorer: document.getElementById("char-explorer"),
      researcher: document.getElementById("char-researcher")
    };
    var walkTimers = {};

    function setCharacterState(role, on) {
      var el = chars[role];
      if (!el) return;
      el.classList.toggle("busy", !!on);
    }

    function setActiveRoles(roles) {
      var set = {};
      (roles || []).forEach(function (r) {
        set[r] = true;
      });
      Object.keys(chars).forEach(function (key) {
        setCharacterState(key, !!set[key]);
      });
      if (hudActiveRole) {
        var labels = (roles || []).map(function (r) {
          return ROLE_LABEL[r] || r;
        });
        hudActiveRole.textContent = labels.length ? labels.join(" · ") : "n/a";
      }
    }

    function selectCharacter(role) {
      Object.keys(chars).forEach(function (key) {
        if (chars[key]) chars[key].classList.toggle("selected", key === role);
      });
    }

    function clearSelection() {
      Object.keys(chars).forEach(function (key) {
        if (chars[key]) chars[key].classList.remove("selected");
      });
    }

    function pulsePortal() {
      if (!portal) return;
      portal.classList.remove("inhale");
      void portal.offsetWidth;
      portal.classList.add("inhale");
      setTimeout(
        function () {
          portal.classList.remove("inhale");
        },
        prefersReducedMotion() ? 120 : 750
      );
    }

    /* opts.cost false: the action reported no tokens, so no "$" and no spark sound. */
    function tipSpark(role, opts) {
      var cost = !opts || opts.cost !== false;
      if (!sparksLayer) return;
      var home = CHAR_HOME[role] || CHAR_HOME.opus;
      /* Position lives on the outer group: tip-pop sets CSS transform on the inner one. */
      var pos = document.createElementNS("http://www.w3.org/2000/svg", "g");
      pos.setAttribute("transform", "translate(" + home.x + " " + (home.y - 28) + ")");
      var g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("class", "tip-spark pop");
      pos.appendChild(g);
      var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("r", "5");
      c.setAttribute(
        "fill",
        role === "advisor"
          ? "#f5a524"
          : role === "worker"
            ? "#3ecfff"
            : role === "opus"
              ? "#f2f4f4"
              : "#b8f000"
      );
      g.appendChild(c);
      var t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("y", "-8");
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("fill", "#b8f000");
      t.setAttribute("font-size", "9");
      t.setAttribute("font-family", "ui-monospace, monospace");
      t.textContent = "$";
      if (cost) g.appendChild(t);
      sparksLayer.appendChild(pos);
      if (cost) sound.play("spark");
      setTimeout(
        function () {
          if (pos.parentNode) pos.parentNode.removeChild(pos);
        },
        prefersReducedMotion() ? 200 : 700
      );
    }

    function spawnCrate(activity) {
      if (!cratesLayer || !activity) return;
      var role = activity.role === "parent" ? "opus" : activity.role || "explorer";
      if (!CHAR_HOME[role]) role = "explorer";
      var kind = activityKindBucket(activity.kind);
      var from = CHAR_HOME[role];
      var to = PORTAL_PT;
      var reduce = prefersReducedMotion();
      var narrow = window.matchMedia("(max-width: 900px)").matches;

      var el = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      var codeCrate = kind === "edit" || kind === "run";
      el.setAttribute("class", "crate flying " + (codeCrate ? "code" : "page"));
      el.setAttribute("width", codeCrate ? "14" : "11");
      el.setAttribute("height", codeCrate ? "11" : "14");
      el.setAttribute("rx", "4");
      el.setAttribute("x", String(from.x - 6));
      el.setAttribute("y", String(from.y - 10));
      el.dataset.path = activity.path || "n/a";
      el.dataset.detail = activity.detail || kind;
      el.dataset.role = role;
      el.setAttribute("data-tip", activity.path || "Crate");
      el.setAttribute(
        "data-tip-detail",
        (ROLE_LABEL[role] || role) +
          " · " +
          (activity.action
            ? "action crate"
            : kind === "edit"
              ? "edit crate"
              : kind === "run"
                ? "run crate"
                : "read crate") +
          (activity.detail ? " · " + activity.detail : "") +
          " → merge"
      );
      cratesLayer.appendChild(el);

      /* An action crate (no file or command behind it) flies silently. */
      var silent = !!activity.action;
      if (!silent) sound.play(kind === "edit" ? "edit" : "tick");

      if (!reduce && !narrow) {
        var start = performance.now();
        var dur = 900;
        function frame(now) {
          var p = Math.min(1, (now - start) / dur);
          var ease = 1 - Math.pow(1 - p, 2.4);
          var x = from.x + (to.x - from.x) * ease;
          var y = from.y + (to.y - from.y) * ease - Math.sin(Math.PI * ease) * 55;
          el.setAttribute("x", String(x - 6));
          el.setAttribute("y", String(y - 6));
          if (p < 1) {
            requestAnimationFrame(frame);
          } else {
            if (!silent) sound.play("pop");
            pulsePortal();
            setTimeout(function () {
              if (el.parentNode) el.parentNode.removeChild(el);
            }, 180);
          }
        }
        requestAnimationFrame(frame);
      } else {
        el.setAttribute("x", String(to.x - 6));
        el.setAttribute("y", String(to.y - 8));
        el.style.opacity = "0.7";
        pulsePortal();
        if (!silent) sound.play("pop");
        setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 400);
      }
    }

    var ROUTE_TOKEN_PATH = {
      advisor: "path-asks-pulse",
      worker: "path-d-worker-pulse",
      explorer: "path-d-explorer-pulse",
      researcher: "path-d-researcher-pulse"
    };
    var ROUTE_TOKEN_CFG = {
      advisor: {
        duration: 880,
        easePow: 2.6,
        bobAmp: 7,
        bobFreq: 1.4,
        wiggleAmp: 0,
        liftAmp: 0,
        landHop: false
      },
      worker: {
        duration: 700,
        easePow: 1.7,
        bobAmp: 3,
        bobFreq: 2.2,
        wiggleAmp: 0,
        liftAmp: 0,
        landHop: true
      },
      explorer: {
        duration: 920,
        easePow: 2.2,
        bobAmp: 0,
        bobFreq: 1,
        wiggleAmp: 9,
        liftAmp: 18,
        landHop: false
      },
      researcher: {
        duration: 900,
        easePow: 2.9,
        bobAmp: 5,
        bobFreq: 1.1,
        wiggleAmp: 0,
        liftAmp: 4,
        landHop: false
      }
    };
    var MAX_ROUTE_TOKENS = 3;
    var activeRouteTokens = [];

    function removeRouteToken(el) {
      var idx = activeRouteTokens.indexOf(el);
      if (idx >= 0) activeRouteTokens.splice(idx, 1);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }

    function landCatch(role) {
      var char = chars[role];
      if (!char) return;
      char.classList.add("catching");
      if (ROUTE_TOKEN_CFG[role] && ROUTE_TOKEN_CFG[role].landHop) {
        char.classList.add("catch-hop");
      }
      setTimeout(function () {
        if (!chars[role]) return;
        chars[role].classList.remove("catching", "catch-hop");
      }, 250);
    }

    /**
     * Fly a small role-shaped glyph along the inbound pulse path into a station.
     * Called from animateRoute on ask/delegate. Caps concurrent tokens; reduced
     * motion / narrow layouts snap to the end with a brief land catch.
     * @param {string} role - advisor | worker | explorer | researcher
     */
    function spawnRouteToken(role) {
      if (!cratesLayer || !role || !ROUTE_TOKEN_PATH[role]) return;
      var path = document.getElementById(ROUTE_TOKEN_PATH[role]);
      if (!path || typeof path.getTotalLength !== "function") return;
      var cfg = ROUTE_TOKEN_CFG[role];
      var reduce = prefersReducedMotion();
      var narrow = window.matchMedia("(max-width: 900px)").matches;
      var total = path.getTotalLength();
      if (!total) return;

      while (activeRouteTokens.length >= MAX_ROUTE_TOKENS) {
        removeRouteToken(activeRouteTokens[0]);
      }

      var g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("class", "route-token role-" + role + " flying");
      g.setAttribute("data-role", role);
      g.setAttribute("pointer-events", "none");

      var body = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      body.setAttribute("class", "block-agent-fill");
      body.setAttribute("x", "-8");
      body.setAttribute("y", "-6");
      body.setAttribute("width", "16");
      body.setAttribute("height", "10");
      g.appendChild(body);
      ["-4", "2"].forEach(function (ex) {
        var eye = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        eye.setAttribute("class", "block-agent-eye");
        eye.setAttribute("x", ex);
        eye.setAttribute("y", "-3");
        eye.setAttribute("width", "2.5");
        eye.setAttribute("height", "2.5");
        g.appendChild(eye);
      });

      function placeAt(dist, t) {
        var pt = path.getPointAtLength(Math.max(0, Math.min(total, dist)));
        var bob = cfg.bobAmp ? Math.sin(t * Math.PI * cfg.bobFreq) * cfg.bobAmp : 0;
        var lift = cfg.liftAmp ? Math.sin(Math.PI * t) * cfg.liftAmp : 0;
        var wig = cfg.wiggleAmp ? Math.sin(t * Math.PI * 3) * cfg.wiggleAmp : 0;
        g.setAttribute("transform", "translate(" + (pt.x + wig) + " " + (pt.y + bob - lift) + ")");
      }

      placeAt(0, 0);
      cratesLayer.appendChild(g);
      activeRouteTokens.push(g);

      if (!reduce && !narrow) {
        var start = performance.now();
        var dur = cfg.duration;
        function frame(now) {
          if (!g.parentNode) return;
          var p = Math.min(1, (now - start) / dur);
          var ease = 1 - Math.pow(1 - p, cfg.easePow);
          placeAt(total * ease, ease);
          if (p < 1) {
            requestAnimationFrame(frame);
          } else {
            landCatch(role);
            setTimeout(function () {
              removeRouteToken(g);
            }, 120);
          }
        }
        requestAnimationFrame(frame);
      } else {
        placeAt(total, 1);
        g.style.opacity = "0.7";
        landCatch(role);
        setTimeout(function () {
          removeRouteToken(g);
        }, 220);
      }
    }

    function playRoute(route, routeTo) {
      sound.play(route === "asks" ? "chime" : "whoosh");
      var walker = null;
      if (route === "asks") walker = "advisor";
      else if (route === "delegates") walker = routeTo || "worker";
      if (!walker || !chars[walker]) return;
      if (window.matchMedia("(max-width: 900px)").matches || prefersReducedMotion()) {
        chars[walker].classList.add("busy");
        return;
      }
      chars[walker].classList.add("walking", "busy");
      if (walkTimers[walker]) clearTimeout(walkTimers[walker]);
      walkTimers[walker] = setTimeout(function () {
        if (chars[walker]) chars[walker].classList.remove("walking");
      }, 850);
    }

    function reset() {
      Object.keys(chars).forEach(function (key) {
        if (!chars[key]) return;
        chars[key].classList.remove("busy", "walking", "selected", "catching", "catch-hop");
        if (walkTimers[key]) {
          clearTimeout(walkTimers[key]);
          delete walkTimers[key];
        }
      });
      activeRouteTokens.length = 0;
      if (cratesLayer) cratesLayer.innerHTML = "";
      if (sparksLayer) sparksLayer.innerHTML = "";
      if (portal) portal.classList.remove("inhale");
      if (hudActiveRole) hudActiveRole.textContent = "n/a";
      clearSelection();
      hideTooltip();
    }

    return {
      setCharacterState: setCharacterState,
      setActiveRoles: setActiveRoles,
      selectCharacter: selectCharacter,
      clearSelection: clearSelection,
      spawnCrate: spawnCrate,
      spawnRouteToken: spawnRouteToken,
      playRoute: playRoute,
      tipSpark: tipSpark,
      pulsePortal: pulsePortal,
      reset: reset,
      chars: chars
    };
  })();

  function showToast(msg) {
    if (!stageToast) return;
    stageToast.textContent = msg;
    stageToast.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      stageToast.classList.remove("show");
    }, 1600);
  }

  function hideTooltip() {
    if (window.TipLayer && typeof window.TipLayer.hide === "function") {
      window.TipLayer.hide();
    }
  }

  function showCrateTooltip(ev, el) {
    if (!el || !window.TipLayer || typeof window.TipLayer.show !== "function") return;
    var tip = el.dataset.path || "n/a";
    var detail = (el.dataset.role || "") + (el.dataset.detail ? " · " + el.dataset.detail : "");
    window.TipLayer.show({ tip: tip, detail: detail }, ev);
  }

  function openActivityDrawer(filterRole) {
    activity.setFilter(filterRole);
    if (drawerActivity) drawerActivity.open = true;
    sound.play("click");
  }

  function normalizeJumpRole(role) {
    var r = String(role || "").toLowerCase();
    if (r === "parent" || r === "opus") return "opus";
    if (r === "advisor" || r === "fable") return "advisor";
    if (r === "worker" || r === "sonnet") return "worker";
    if (r === "explorer") return "explorer";
    if (r === "researcher") return "researcher";
    return "";
  }

  /**
   * Shared stage focus: select character, Activity filter, scroll card, toast.
   * @param {{ role?: string, agentId?: string, name?: string, model?: string }} opts
   */
  function jumpToAgent(opts) {
    opts = opts || {};
    var role = normalizeJumpRole(opts.role);
    if (!role && ReplayStage && typeof ReplayStage.roleFromHistory === "function") {
      role = normalizeJumpRole(
        ReplayStage.roleFromHistory({
          agentId: opts.agentId,
          name: opts.name,
          model: opts.model
        })
      );
    }
    if (!role) role = "opus";

    stageDirector.selectCharacter(role);
    openActivityDrawer(role);
    if (drawerStations) drawerStations.open = true;

    var label = opts.name || ROLE_LABEL[role] || role;
    showToast(label + " · filtering Activity");

    var card = cards[role];
    if (card) {
      card.scrollIntoView({
        block: "nearest",
        behavior: prefersReducedMotion() ? "auto" : "smooth"
      });
      card.classList.add("jump-highlight");
      if (jumpHighlightTimer) clearTimeout(jumpHighlightTimer);
      jumpHighlightTimer = setTimeout(
        function () {
          card.classList.remove("jump-highlight");
          jumpHighlightTimer = null;
        },
        prefersReducedMotion() ? 400 : 1400
      );
    }
    return role;
  }

  function onJumpToAgentEvent(ev) {
    var d = (ev && ev.detail) || {};
    jumpToAgent({
      role: d.role,
      agentId: d.agentId,
      name: d.name,
      model: d.model
    });
  }

  function sessionCostTotal() {
    return billMath.sessionCostTotal(state.usage);
  }

  function triggerShipCelebration(roles, label) {
    var now = Date.now();
    if (now - lastShipCelebrateAt < 8000) return;
    lastShipCelebrateAt = now;
    var cost = sessionCostTotal();
    var delta = Math.max(0, cost - lastSessionCostForShip);
    lastSessionCostForShip = cost;

    stageDirector.pulsePortal();
    var roleLabel = label || "";
    if (!roleLabel && roles && roles.length) {
      roleLabel = ROLE_LABEL[roles[0]] || roles[0];
    }
    if (!roleLabel) roleLabel = "Session";
    var toast = roleLabel + " · shipped";
    if (delta > 0.0005) toast += " · +" + formatMoney(delta);
    showToast(toast);
    if (AgentCards && typeof AgentCards.celebrateShip === "function") {
      AgentCards.celebrateShip(roles);
    }
    sound.play("chime");
  }

  function looksLikeShipEvent(ev, role, cardRole) {
    if (!ev) return false;
    if (ev.kind === "done" || ev.type === "done") return true;
    var msg = String(ev.message || "");
    if (/\b(Reviewed · shipped|shipped|ship it)\b/i.test(msg)) return true;
    if (/\bmerge(d)?\b/i.test(msg) && (role === "parent" || cardRole === "opus")) return true;
    return false;
  }

  /**
   * Single source of truth for Live hint + stage banner + empty log copy.
   */

  /**
   * Primary nav: Stage | Insights | History.
   * Sets `data-view-mode` on #app, syncs header buttons, persists to sessionStorage
   * (unless opts.skipPersist). Each mode opens the matching lower drawer and closes others:
   * stage → Activity; insights → Insights (forecast tab); history → History (replay tab,
   * remounts replay transport, scrolls drawer into view; does not auto-play).
   * Focus is left on the invoking control (these are non-modal panels); if focus was
   * inside a sheet that this change hides, it is moved back to the view control.
   */
  /**
   * Focus ownership for the drawer sheets. These are non-modal panels revealed by
   * aria-pressed toggle buttons, so opening one must NOT steal focus - the toggle stays
   * focused and keyboard users Tab onward. The real hazard is the reverse: if focus sits
   * inside a sheet and a view change hides that sheet, focus is destroyed and the next
   * Tab restarts from the top of the document. This moves it back to the view control.
   */

  /** Return focus to the active view control after its sheet took focus away. */

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function clearTimers() {
    timers.forEach(function (t) {
      clearTimeout(t);
    });
    timers = [];
  }

  /* The roles last lit on the stage (a replay snapshot puts them back). */
  var currentActiveRoles = [];

  function setActive(roles, opts) {
    currentActiveRoles = (roles || []).slice();
    if (AgentCards && typeof AgentCards.setActive === "function") {
      AgentCards.setActive(roles || [], opts);
    } else {
      var set = {};
      (roles || []).forEach(function (r) {
        set[r] = true;
      });
      Object.keys(cards).forEach(function (key) {
        if (cards[key]) cards[key].classList.toggle("active", !!set[key]);
      });
    }
    stageDirector.setActiveRoles(roles || []);
  }

  /* Live only: non-opus cards stay lit across parent active:["opus"] chatter. */
  var STICKY_MS = 14000;
  var stickyActive = {};
  var lastLiveActive = [];
  var stickyTimer = null;

  function clearStickyActive() {
    stickyActive = {};
    lastLiveActive = [];
    if (stickyTimer) {
      clearTimeout(stickyTimer);
      stickyTimer = null;
    }
  }

  function pruneStickyActive(now) {
    now = now || Date.now();
    Object.keys(stickyActive).forEach(function (card) {
      if (!(stickyActive[card] > now)) delete stickyActive[card];
    });
  }

  function scheduleStickyExpiry() {
    if (stickyTimer) {
      clearTimeout(stickyTimer);
      stickyTimer = null;
    }
    var next = 0;
    Object.keys(stickyActive).forEach(function (card) {
      var exp = stickyActive[card];
      if (!next || exp < next) next = exp;
    });
    if (!next) return;
    stickyTimer = setTimeout(
      function () {
        stickyTimer = null;
        pruneStickyActive();
        if (mode !== "live") return;
        setActive(mergeStickyActive(lastLiveActive));
        scheduleStickyExpiry();
      },
      Math.max(0, next - Date.now()) + 30
    );
  }

  function nonOpusCards(active) {
    var out = [];
    var seen = {};
    (active || []).forEach(function (card) {
      if (!card || card === "opus" || seen[card] || !cards[card]) return;
      seen[card] = true;
      out.push(card);
    });
    return out;
  }

  /* Non-Lead cards a finish row ("done" or "error" status) names; [] for every other row. */
  function finishedCards(ev, explicit) {
    if (!ev || ev.kind !== "status") return [];
    if (ev.type !== "done" && ev.type !== "error") return [];
    return nonOpusCards(explicit);
  }

  function touchStickyActive(stick) {
    var now = Date.now();
    pruneStickyActive(now);
    stick.forEach(function (card) {
      stickyActive[card] = now + STICKY_MS;
    });
    scheduleStickyExpiry();
  }

  function mergeStickyActive(active) {
    pruneStickyActive();
    var merged = [];
    var seen = {};
    (active || []).forEach(function (card) {
      if (!card || seen[card]) return;
      seen[card] = true;
      merged.push(card);
    });
    Object.keys(stickyActive).forEach(function (card) {
      if (!seen[card]) {
        seen[card] = true;
        merged.push(card);
      }
    });
    return merged;
  }

  function rememberLiveFocus(explicit, active) {
    lastLiveActive = (active || []).slice();
    if (explicit && explicit.length === 0) {
      stickyActive = {};
      if (stickyTimer) {
        clearTimeout(stickyTimer);
        stickyTimer = null;
      }
      return;
    }
    var stick = nonOpusCards(active);
    if (stick.length) {
      touchStickyActive(stick);
      return;
    }
    pruneStickyActive();
    scheduleStickyExpiry();
  }

  function setStatus(role, html, cls) {
    if (AgentCards && typeof AgentCards.setStatus === "function") {
      AgentCards.setStatus(role, html, cls);
      return;
    }
    var el = statusEls[role];
    if (!el) return;
    el.className = "status" + (cls ? " " + cls : "");
    el.innerHTML = html;
  }

  function layoutFlow() {
    /* Workshop paths are fixed in SVG viewBox. No card-geometry layout. */
  }

  function pulsePath(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.remove("run");
    void el.offsetWidth;
    el.classList.add("run");
    setTimeout(
      function () {
        el.classList.remove("run");
      },
      prefersReducedMotion() ? 200 : 900
    );
  }

  function animateRoute(route, routeTo) {
    var labelMs = prefersReducedMotion() ? 200 : 900;
    stageDirector.playRoute(route, routeTo);
    if (route === "asks") {
      pulsePath("path-asks-pulse");
      if (asksLabel) {
        asksLabel.classList.add("pulse");
        setTimeout(function () {
          asksLabel.classList.remove("pulse");
        }, labelMs);
      }
      stageDirector.spawnRouteToken("advisor");
      return;
    }
    if (route === "delegates") {
      if (delegatesLabel) {
        delegatesLabel.classList.add("pulse");
        setTimeout(function () {
          delegatesLabel.classList.remove("pulse");
        }, labelMs);
      }
      var map = {
        worker: "path-d-worker-pulse",
        explorer: "path-d-explorer-pulse",
        researcher: "path-d-researcher-pulse",
        advisor: "path-asks-pulse"
      };
      if (routeTo && map[routeTo]) {
        pulsePath(map[routeTo]);
        if (routeTo === "advisor" && asksLabel) {
          asksLabel.classList.add("pulse");
          setTimeout(function () {
            asksLabel.classList.remove("pulse");
          }, labelMs);
        }
        stageDirector.spawnRouteToken(routeTo);
      } else {
        pulsePath("path-d-worker-pulse");
        pulsePath("path-d-explorer-pulse");
        pulsePath("path-d-researcher-pulse");
      }
    }
  }

  function resetUI(opts) {
    opts = opts || {};
    clearTimers();
    clearStickyActive();
    playing = false;
    activity.resetSeq();
    state.liveSubs = {};
    stageDirector.reset();
    demoBtn.classList.remove("playing");
    demoBtn.setAttribute("aria-pressed", "false");
    lastSessionCostForShip = 0;
    if (mode === "demo") {
      demoBtn.textContent = "Play";
      demoBtn.hidden = false;
      liveHint.hidden = true;
      projects.setProjectPickerVisible(false);
      projects.updateFooterProject();
      setLivePresence(null);
    } else {
      demoBtn.textContent = "Reconnect";
      demoBtn.hidden = false;
      projects.setProjectPickerVisible(true);
    }
    if (!opts.keepActive) setActive([]);
    setStatus("opus", '<span class="live">Idle · waiting for task</span>');
    setStatus("advisor", '<span class="live">Quiet</span>');
    setStatus("worker", '<span class="live">Standby</span>');
    setStatus("explorer", '<span class="live">Standby</span>');
    setStatus("researcher", '<span class="live">Standby</span>');
    setCalls(0);
    setSubs(0);
    advisorLastEl.textContent = "Last advice: none";
    effortState.clearLive();
    paintEffort();
    bill.resetUsage();
    if (insightsPanel && typeof insightsPanel.clearLiveRows === "function") {
      insightsPanel.clearLiveRows();
    }
    activity.clear();
    if (AgentCards && typeof AgentCards.reset === "function") {
      AgentCards.reset({ keepDaily: mode === "live", mode: mode });
    }
    billEls.illustrative.textContent =
      mode === "live"
        ? ESTIMATES_DISCLAIMER + " · near-real transcript activity"
        : ESTIMATES_DISCLAIMER + " · demo narrative";
    refreshSyncAgeChip();
    activity.resetLogEmpty();
  }

  function liveProjectScope() {
    return String(currentProjectId || currentProjectLabel || "_default");
  }

  function hasSeenLiveEvent(ev) {
    if (!ev || ev.id == null) return false;
    var bucket = liveSeenByProject[liveProjectScope()];
    return !!(bucket && bucket[String(ev.id)]);
  }

  function markSeenLiveEvent(ev) {
    if (!ev || ev.id == null) return;
    var scope = liveProjectScope();
    if (!liveSeenByProject[scope]) liveSeenByProject[scope] = {};
    liveSeenByProject[scope][String(ev.id)] = true;
  }

  function clearLiveSeenEvents() {
    liveSeenByProject = {};
  }

  /** The only code that writes effort to the page: the five cards and the HUD chip. */
  function paintEffort() {
    var shown = effortState.view(mode === "demo" ? "demo" : cardNamesOn() ? "claude" : "cursor");
    if (AgentCards && typeof AgentCards.setEffort === "function") {
      Object.keys(shown.cards).forEach(function (slot) {
        AgentCards.setEffort(slot, shown.cards[slot]);
      });
    }
    bill.setEffort(shown.chip);
  }

  function applyLiveEvent(ev, opts) {
    if (!ev) return;
    opts = opts || {};
    var isReplay = !!opts.replay;
    /* History replay owns the stage. Ignore Live/Demo ingress until Stage resumes; a Claude
       Code replay keeps the rows (in order) and applies them when it ends. */
    if (replaySessionActive && !isReplay) {
      if (replayGuard) replayGuard.offer(ev);
      return;
    }

    var alreadySeen = false;
    if (!isReplay) {
      alreadySeen = hasSeenLiveEvent(ev);
      if (!alreadySeen) markSeenLiveEvent(ev);
    }
    /* Claude Code catch-up rows (`replay: true` from the bridge) count toward today's stats only
       when dated today and not counted before (claimDailyRow); older rows and History replays do not. */
    var bridgeReplay = ev.replay === true;
    if (!isReplay) noteSessionRow(ev);
    if (!isReplay && !bridgeReplay && claudeDay) claudeDay.liveRow();
    var countsDaily = false;
    if (!isReplay && !alreadySeen) {
      var evRole = ev.role || "parent";
      var isDelegate = ev.kind === "delegates" || (ev.route === "delegates" && evRole !== "parent");
      var evUsage = ev.usage || {};
      var claimed = false;
      if (ev.usage || ev.tokensDelta || isDelegate) {
        var dailyKey = JSON.stringify([
          ev.iso,
          ev.role,
          ev.type,
          ev.message,
          evUsage.model,
          evUsage.in,
          evUsage.out,
          evUsage.cacheRead,
          evUsage.cacheWrite
        ]);
        claimed =
          !!AgentCards &&
          typeof AgentCards.claimDailyRow === "function" &&
          AgentCards.claimDailyRow(dailyKey, ev.iso);
      }
      countsDaily = !bridgeReplay || claimed;
    }
    var usageOpts = { skipDaily: !countsDaily };
    var skipTiming =
      !!opts.skipTiming || alreadySeen || liveSseBacklogReplay || !!ev.sseBacklog || bridgeReplay;
    /* The one motion gate. Backfill is silent: a bridge replay row and the SSE connect backlog (the
       row's own mark or the page's quiet window). State is still applied. Only rows after the live
       edge animate. A row id already seen is not backfill: after a bridge restart the ids restart
       while the project ids stay, so a new row can carry an old id (it still skips timing and stats). A user-driven History replay (isReplay) is not
       backfill: its Play steps animate one at a time, its scrub rebuild passes skipMotion. */
    var backfillRow = !isReplay && (bridgeReplay || liveSseBacklogReplay || !!ev.sseBacklog);
    var skipMotion = !!opts.skipMotion || backfillRow || (isReplay && prefersReducedMotion());
    /* Crates, route tokens and the $ spark are spawned deep inside activity and bill: quietLiveRows
       is their existing off switch, held for this row only. */
    var prevQuiet = quietLiveRows;
    if (skipMotion) quietLiveRows = true;
    try {
      applyLiveEventBody(ev, isReplay, alreadySeen, countsDaily, usageOpts, skipTiming, skipMotion);
    } finally {
      quietLiveRows = prevQuiet;
    }
  }

  function applyLiveEventBody(
    ev,
    isReplay,
    alreadySeen,
    countsDaily,
    usageOpts,
    skipTiming,
    skipMotion
  ) {
    var bridgeReplay = ev.replay === true;
    var role = ev.role || "parent";
    var cardRole =
      role === "parent"
        ? "opus"
        : role === "advisor"
          ? "advisor"
          : role === "worker"
            ? "worker"
            : role === "explorer"
              ? "explorer"
              : role === "researcher"
                ? "researcher"
                : "opus";

    if (effortState.noteRow(ev, cardRole, isReplay)) paintEffort();

    var explicit = Array.isArray(ev.active) ? ev.active : null;
    var active = explicit ? explicit.slice() : [cardRole];
    /* A finish row names the card that finished: that card leaves ACTIVE now and its sticky
       window ends (the row itself would otherwise re-arm it). Empty set: nothing lit, no fallback. */
    var finished = finishedCards(ev, explicit);
    if (finished.length) {
      active = active.filter(function (card) {
        return finished.indexOf(card) < 0;
      });
      if (!isReplay) {
        finished.forEach(function (card) {
          delete stickyActive[card];
        });
      }
    }
    if (!isReplay) rememberLiveFocus(explicit, active);
    setActive(isReplay ? active : mergeStickyActive(active), {
      skipTiming: skipTiming
    });

    var msg = ev.message || "";
    var statusCls = ev.replayError || ev.failed === true ? "err" : "live";
    setStatus(cardRole, '<span class="' + statusCls + '">' + escapeHtml(msg) + "</span>");
    if (
      window.WorkshopErrorSound.shouldPlay(ev, {
        isReplay: isReplay,
        backlog: liveSseBacklogReplay,
        alreadySeen: alreadySeen
      })
    )
      sound.play("error", { role: cardRole });
    if (!isReplay && (role === "advisor" || ev.kind === "asks")) {
      setCalls(state.calls + 1);
      advisorLastEl.textContent = "Last advice: " + msg;
    } else if (isReplay && (role === "advisor" || ev.kind === "asks")) {
      setCalls(state.calls + 1);
      advisorLastEl.textContent = "Last advice: " + msg;
    }
    if (ev.kind === "delegates" || (ev.route === "delegates" && role !== "parent")) {
      var key = role + ":" + (ev.source || "");
      if (!state.liveSubs[key] && role !== "parent" && role !== "advisor") {
        state.liveSubs[key] = true;
        /* A catch-up subagent that does not count today (older, or already counted) shows in subs
           but is not one of today's runs. A row already seen (a Reconnect or project pick resends
           the SSE backlog) is catch-up too. */
        if (
          !isReplay &&
          !countsDaily &&
          AgentCards &&
          typeof AgentCards.absorbBackfillSub === "function"
        ) {
          AgentCards.absorbBackfillSub();
        }
        setSubs(Object.keys(state.liveSubs).length);
      }
    }
    /* Insights follows the Bill: the same applied rows (never a History replay's), in memory only. */
    if (
      !isReplay &&
      mode === "live" &&
      view.currentSource() === "claude-code" &&
      insightsPanel &&
      typeof insightsPanel.addLiveRow === "function"
    ) {
      insightsPanel.addLiveRow(ev);
    }
    /* A replayed row keeps the bill's own dot; a live row's dot comes from showAction. */
    var usageOptsRow = { skipDaily: usageOpts.skipDaily, skipSpark: !isReplay };
    var hasCost = false;
    if (ev.usage) {
      hasCost = addUsage(
        {
          model: ev.usage.model,
          role: ev.usage.role || role,
          in: ev.usage.in,
          out: ev.usage.out,
          cacheRead: ev.usage.cacheRead,
          cacheWrite: ev.usage.cacheWrite,
          promptTokens: ev.usage.promptTokens,
          lane: ev.usage.lane
        },
        usageOptsRow
      );
    } else if (ev.tokensDelta) {
      /* Backward compat: attribute legacy deltas to Haiku reads */
      hasCost = addUsage(
        {
          model: "haiku",
          role: role === "researcher" ? "researcher" : "explorer",
          in: Number(ev.tokensDelta) || 0,
          out: 0
        },
        usageOptsRow
      );
    }
    if (ev.activity) {
      activity.append(
        {
          kind: ev.activity.kind,
          path: ev.activity.path,
          detail: ev.activity.detail,
          role: role === "parent" ? "parent" : role
        },
        ev.ts
      );
    }
    if (ev.route && !skipMotion) animateRoute(ev.route, ev.routeTo || cardRole);
    /* Every agent action shows on the agent that did it: a dot over its head and a crate to the
       merge portal. The bridge's own status lines are not actions, nor is a row marked
       actor "none"; actor "parent" means the Lead acted although role names the child. */
    if (!isReplay && !skipMotion && ev.source !== "bridge" && ev.actor !== "none") {
      showAction(ev.actor === "parent" ? "opus" : cardRole, msg, hasCost, !!ev.activity);
    }

    var logRole = role === "parent" ? "parent" : role;
    activity.appendLog(
      logRole,
      msg,
      ev.replayError || ev.failed === true ? "err" : null,
      ev.ts,
      ev.iso
    );

    if (!isReplay && !alreadySeen && mode === "live") {
      presence.noteLiveEvent();
      if (
        demoBtn.classList.contains("live-connected") &&
        presence.getPresence() !== "no-projects" &&
        presence.getPresence() !== "bridge-down" &&
        presence.getPresence() !== "file-origin"
      ) {
        setLivePresence("streaming");
        scheduleQuietHealthy();
      }
    }

    if (
      !isReplay &&
      !alreadySeen &&
      !skipMotion &&
      !bridgeReplay &&
      !liveSseBacklogReplay &&
      looksLikeShipEvent(ev, role, cardRole)
    ) {
      var shipRoles = active && active.length ? active.slice() : [cardRole];
      triggerShipCelebration(shipRoles, ROLE_LABEL[cardRole] || cardRole);
    }
  }

  /** hasActivity: activity.append already sent that row's own crate. */
  function showAction(cardRole, msg, hasCost, hasActivity) {
    if (quietLiveRows) return;
    stageDirector.tipSpark(cardRole, { cost: hasCost });
    if (!hasActivity) stageDirector.spawnCrate({ role: cardRole, detail: msg, action: true });
  }

  function resetReplaySession() {
    replaySessionActive = true;
    lastReplayIndex = -1;
    clearStickyActive();
    clearTimers();
    if (playing) stopDemo();
    stageDirector.reset();
    effortState.clearView();
    paintEffort();
    /* A Live role cut off by the replay is not a finished run: keep it out of today's fastest. */
    setActive([], { skipTiming: true });
    setStatus("opus", '<span class="live">Replay · idle</span>');
    setStatus("advisor", '<span class="live">Quiet</span>');
    setStatus("worker", '<span class="live">Standby</span>');
    setStatus("explorer", '<span class="live">Standby</span>');
    setStatus("researcher", '<span class="live">Standby</span>');
    setCalls(0);
    setSubs(0);
    advisorLastEl.textContent = "Last advice: none";
    state.liveSubs = {};
    bill.resetUsage();
    activity.clear();
    activity.resetLogEmpty("Replay session…");
  }

  /**
   * The only way a Claude Code replay stops owning the stage: pause the transport, hand the stage
   * back, put the Live state it overwrote back and apply the Live rows that arrived meanwhile.
   * opts.discard skips the restore when the stage is about to be rebuilt anyway (a new stream).
   * Safe to call at any time: with no snapshot it only clears the replay flags.
   */
  function endClaudeReplay(opts) {
    if (insightsPanel && typeof insightsPanel.pause === "function") insightsPanel.pause();
    replaySessionActive = false;
    lastReplayIndex = -1;
    if (replayGuard) replayGuard.end(opts);
  }

  function endReplaySession() {
    endClaudeReplay();
  }

  /** The Live state a replay's reset is about to destroy (exactly what resetReplaySession clears). */
  function captureLiveStage() {
    var snap = {
      calls: state.calls,
      subs: state.subs,
      liveSubs: Object.assign({}, state.liveSubs),
      advisorLast: advisorLastEl.textContent,
      activeRoles: currentActiveRoles.slice(),
      stickyActive: Object.assign({}, stickyActive),
      lastLiveActive: lastLiveActive.slice(),
      bill: bill.snapshot(),
      activity: activity.snapshot(),
      cards: AgentCards && typeof AgentCards.snapshot === "function" ? AgentCards.snapshot() : null
    };
    /* From here until the guard ends the replay (its release dep), today's counters and role
       clocks are frozen. Set last, so a capture that throws freezes nothing. */
    if (AgentCards && typeof AgentCards.setReplaying === "function") AgentCards.setReplaying(true);
    effortState.beginReplay();
    return snap;
  }

  function restoreLiveStage(snap) {
    stageDirector.reset();
    state.liveSubs = Object.assign({}, snap.liveSubs);
    bill.restore(snap.bill);
    setCalls(snap.calls);
    setSubs(snap.subs);
    advisorLastEl.textContent = snap.advisorLast;
    activity.restore(snap.activity);
    if (AgentCards && typeof AgentCards.restore === "function") AgentCards.restore(snap.cards);
    currentActiveRoles = snap.activeRoles.slice();
    stageDirector.setActiveRoles(currentActiveRoles);
    stickyActive = Object.assign({}, snap.stickyActive);
    lastLiveActive = snap.lastLiveActive.slice();
    scheduleStickyExpiry();
  }

  /**
   * A Live row that arrived during a replay. Real work, so it counts in today's stats like any
   * live row, but quietly: the SSE backlog flag (no error sound, no ship celebration) plus
   * skipTiming and skipMotion (no fastest timing, no route animation), and quietLiveRows keeps
   * the crates and their sound cues off. Alerts are SSE alert events the replay never gated,
   * so none are raised here.
   */
  function applyQueuedLiveRow(ev) {
    if (mode !== "live") return;
    var prev = liveSseBacklogReplay;
    var prevQuiet = quietLiveRows;
    liveSseBacklogReplay = true;
    quietLiveRows = true;
    try {
      applyLiveEvent(ev, { skipTiming: true, skipMotion: true });
    } finally {
      liveSseBacklogReplay = prev;
      quietLiveRows = prevQuiet;
    }
  }

  if (window.ClaudeReplayGuard) {
    replayGuard = window.ClaudeReplayGuard.create({
      capture: captureLiveStage,
      restore: restoreLiveStage,
      /* Every way a held replay ends (restore, discard, rebuild) unfreezes today's counters first. */
      release: function () {
        if (AgentCards && typeof AgentCards.setReplaying === "function")
          AgentCards.setReplaying(false);
        effortState.endReplay();
        paintEffort();
        replayStartMs = null;
        renderSessionChip();
      },
      applyQueued: applyQueuedLiveRow,
      rebuild: function () {
        if (mode === "live") startLive();
      }
    });
  }

  var replayStageApi = {
    applyLiveEvent: applyLiveEvent,
    resetReplay: resetReplaySession,
    prefersReducedMotion: prefersReducedMotion
  };

  /* HUD session chip (dashboard/session-chip.js): which Claude Code session Live reads. */
  var sessionChip = window.WorkshopSessionChip ? window.WorkshopSessionChip.create() : null;
  var sessionChipConnected = false;
  /* Start (ms) of the History session a Claude Code replay holds the stage with; null when Live. */
  var replayStartMs = null;
  function renderSessionChip() {
    var el = document.getElementById("hudSession");
    if (!el || !sessionChip) return;
    var r = window.WorkshopSessionChip.view(sessionChip, {
      claudeSource: mode === "live" && view.currentSource() === "claude-code",
      connected: sessionChipConnected,
      replayStart: replayStartMs
    });
    el.hidden = !r.show;
    document.getElementById("hudSessionValue").textContent = r.text;
  }
  function noteSessionRow(ev) {
    if (sessionChip) window.WorkshopSessionChip.noteRow(sessionChip, ev);
    renderSessionChip();
  }

  /* Daily bench in Live on Claude Code: the bridge's total for today (dashboard/claude-day.js). */
  var claudeDay = null;
  function syncClaudeDay() {
    if (!claudeDay && window.ClaudeDay && isBridgeOrigin) {
      claudeDay = window.ClaudeDay.create({
        cards: function () {
          return AgentCards;
        },
        fetchTotal: function () {
          return fetch(BRIDGE + "/api/claude/today").then(function (res) {
            return res.ok ? res.json() : null;
          });
        },
        active: function () {
          return mode === "live" && view.currentSource() === "claude-code";
        },
        projectId: function () {
          return currentProjectId;
        }
      });
    }
    if (claudeDay) claudeDay.sync();
  }

  /** Card names (Log, Activity, Bill sub-rows) show only in Live on Claude Code. */
  function cardNamesOn() {
    return mode === "live" && view.currentSource() === "claude-code";
  }

  /** Live on Claude Code: the History drawer can replay a session without the History view. */
  function drawerReplayAvailable() {
    return mode === "live" && view.currentSource() === "claude-code";
  }

  /** The History view always owns the stage; the drawer does too, but only for a Claude Code replay. */
  function replayOwnsStage() {
    if (view.getMode() === "history") return true;
    return view.isHistoryOpen() && drawerReplayAvailable();
  }

  function onReplayIndexChange(payload) {
    if (!ReplayStage || !payload) return;
    /* Insights reloads history in the background on Stage/Insights. Only History (or the open drawer on Claude Code) owns the stage. */
    if (!replayOwnsStage()) {
      replaySessionActive = false;
      if (replayGuard) replayGuard.end();
      return;
    }
    var events = payload.events || [];
    var index = Number(payload.index);
    if (!isFinite(index)) return;
    var source = payload.source || "scrub";

    if (source === "scrub") sound.play("scrub");
    if (playing) stopDemo();
    /* Live + session load (project pick / focusLatestSession): paint History frame but keep Live SSE. */
    var claudeLive = mode === "live" && view.currentSource() === "claude-code";
    /* Claude Code: choosing a session must not touch the Live stage, Bill or log (a frame would
       reset them). Only a scrub or Play takes the stage; a new pick then repaints the replay. */
    if (claudeLive && source === "session" && !(replayGuard && replayGuard.holding())) return;
    var liveSessionBrowse = mode === "live" && source === "session" && !claudeLive;
    if (!liveSessionBrowse) replaySessionActive = true;
    /* Keep the Live state the replay is about to overwrite (a second scrub keeps the first copy). */
    if (claudeLive && events.length && replayGuard) {
      var tookReplay = replayGuard.take();
      /* Earliest replayed row's time is the session start the chip shows. Recomputed on every notice,
         so a second History session (take() false, guard still holding) updates the chip too. */
      if (tookReplay || replayGuard.holding()) {
        replayStartMs = null;
        events.forEach(function (rowEv) {
          var t = rowEv && typeof rowEv.iso === "string" ? Date.parse(rowEv.iso) : NaN;
          if (isFinite(t) && (replayStartMs === null || t < replayStartMs)) replayStartMs = t;
        });
        renderSessionChip();
      }
    }

    if (source === "play" && index === lastReplayIndex + 1 && lastReplayIndex >= 0) {
      var stepEv = events[index];
      if (stepEv) {
        ReplayStage.applyOne(replayStageApi, stepEv, {
          skipTiming: false,
          skipMotion: prefersReducedMotion()
        });
      }
      lastReplayIndex = index;
      if (replayOwnsStage()) updateHistoryHint(true);
      return;
    }

    /* Scrub / play-start / session / test. Rebuild [0..index] */
    ReplayStage.seek(replayStageApi, events, index, {
      prefersReducedMotion: prefersReducedMotion()
    });
    if (liveSessionBrowse) replaySessionActive = false;
    lastReplayIndex = index;
    if (replayOwnsStage()) updateHistoryHint(true);
  }

  if (insightsPanel && typeof insightsPanel.onReplayIndex === "function") {
    insightsPanel.onReplayIndex(onReplayIndexChange);
  }

  function stopLive() {
    clearReconnectTimer();
    if (es) {
      try {
        es.close();
      } catch (_) {}
      es = null;
    }
    if (livePoll) {
      clearInterval(livePoll);
      livePoll = null;
    }
    clearLiveSseBacklogReplay();
    clearQuietHealthyTimer();
    clearStickyActive();
    demoBtn.classList.remove("live-connected");
    if (window.AlertCenter && typeof window.AlertCenter.attachEventSource === "function") {
      window.AlertCenter.attachEventSource(null);
    }
    refreshSyncAgeChip();
  }

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  /** Backoff for reconnect attempt N (0-based): 1s, 2s, 4s, 8s, 16s, then capped. */
  function reconnectDelayMs(attempt) {
    return Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * Math.pow(2, attempt));
  }

  /**
   * Retry the Live stream after a drop. Bounded, jittered exponential backoff; the manual
   * Reconnect button and any mode change cancel it. Never retries from file:// (the bridge
   * rejects Origin "null" by design).
   */
  function scheduleLiveReconnect() {
    if (mode !== "live" || location.protocol === "file:") return;
    if (reconnectAttempts >= RECONNECT_MAX_ATTEMPTS) {
      setLivePresence("bridge-down", "no retries left. Start the bridge, then click Reconnect.");
      return;
    }
    var delay = reconnectDelayMs(reconnectAttempts) + Math.floor(Math.random() * 250);
    reconnectAttempts += 1;
    setLivePresence(
      "bridge-down",
      "retry " +
        reconnectAttempts +
        "/" +
        RECONNECT_MAX_ATTEMPTS +
        " in " +
        Math.max(1, Math.round(delay / 1000)) +
        "s"
    );
    clearReconnectTimer();
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      startLive();
    }, delay);
  }

  function startLive() {
    /* A new stream rebuilds the stage from the bridge: a held replay snapshot is useless. */
    endClaudeReplay({ discard: true });
    stopLive();
    resetUI();
    liveHint.hidden = false;
    liveHint.className = "live-hint";

    // file:// cannot use Live (Origin "null" is rejected by the bridge on purpose).
    if (location.protocol === "file:") {
      demoBtn.classList.remove("live-connected");
      demoBtn.textContent = "Reconnect";
      projects.setProjectPickerVisible(false);
      setLivePresence("file-origin");
      refreshSyncAgeChip();
      return;
    }

    setLivePresence("connecting");
    projects.setProjectPickerVisible(true);
    projects.loadProjects();
    startSyncAgePoll();

    /* The label the bridge sends after a hello or reset; see WorkshopSource.projectLabelsFrom. */
    function takeBridgeLabels(meta) {
      if (!window.WorkshopSource) return;
      var next = window.WorkshopSource.projectLabelsFrom(
        meta,
        currentProjectLabel,
        currentProjectId
      );
      currentProjectLabel = next.label;
      currentProjectId = next.id;
    }

    function onOk(meta) {
      sessionChipConnected = true;
      applyBridgeModels(meta);
      if (window.WorkshopSource && meta)
        window.WorkshopSource.reconcile(meta.source, meta.explicitDir);
      if (!liveConnectedSince) liveConnectedSince = Date.now();
      if (meta) takeBridgeLabels(meta);
      projects.updateFooterProject();
      if (projectPicker && currentProjectId) {
        projectPicker.value = currentProjectId;
      }
      applyBridgeSyncMeta(meta);
      syncClaudeDay();
      demoBtn.classList.add("live-connected");
      demoBtn.textContent = "Connected";
      if (
        projectPicker &&
        projectPicker.disabled &&
        projectPicker.options.length === 1 &&
        !projectPicker.options[0].value
      ) {
        setLivePresence("no-projects");
      } else if (
        Date.now() - presence.getLastEventAt() < presence.QUIET_AFTER_MS &&
        presence.getLastEventAt() > 0
      ) {
        setLivePresence("streaming");
        scheduleQuietHealthy();
      } else {
        setLivePresence("quiet-healthy");
      }
      if (window.AlertCenter && typeof window.AlertCenter.hydrate === "function") {
        window.AlertCenter.hydrate(BRIDGE);
      }
    }

    /* Claude Code mode: the bridge sends full model ids per slot; RoleProfiles checks them. */
    function applyBridgeModels(body) {
      if (
        body &&
        body.models &&
        window.RoleProfiles &&
        typeof window.RoleProfiles.setModels === "function"
      ) {
        window.RoleProfiles.setModels(body.models);
      }
      if (
        body &&
        body.seen &&
        window.RoleProfiles &&
        typeof window.RoleProfiles.setSeen === "function"
      ) {
        window.RoleProfiles.setSeen(body.seen);
      }
      if (body && body.efforts) {
        effortState.setLive(body.efforts);
        effortState.setActed(body.acted);
        paintEffort();
      }
    }

    function onErr(msg) {
      sessionChipConnected = false;
      renderSessionChip();
      demoBtn.classList.remove("live-connected");
      demoBtn.textContent = "Reconnect";
      clearQuietHealthyTimer();
      setLivePresence("bridge-down", msg);
    }

    function onReset(meta) {
      /* The bridge rebuilds Live (reset + backlog): an ongoing Claude replay ends without restoring. */
      if (replayGuard && replayGuard.holding()) endClaudeReplay({ discard: true });
      armLiveSseBacklogReplay();
      if (sessionChip) window.WorkshopSessionChip.reset(sessionChip);
      renderSessionChip();
      if (meta) {
        takeBridgeLabels(meta);
        if (window.WorkshopSource) window.WorkshopSource.applySource(meta.source);
      }
      resetUI({ keepActive: false });
      syncClaudeDay();
      demoBtn.classList.add("live-connected");
      demoBtn.textContent = "Connected";
      projects.updateFooterProject();
      setLivePresence("quiet-healthy");
      projects.loadProjects();
      if (window.AlertCenter && typeof window.AlertCenter.hydrate === "function") {
        window.AlertCenter.hydrate(BRIDGE);
      }
    }

    if (typeof EventSource === "undefined") {
      onErr("EventSource unavailable in this browser");
      return;
    }

    try {
      armLiveSseBacklogReplay();
      es = new EventSource(BRIDGE + "/api/stream");
    } catch (_e) {
      onErr("Cannot open SSE. Start the app (npm start)");
      return;
    }

    if (window.AlertCenter && typeof window.AlertCenter.attachEventSource === "function") {
      window.AlertCenter.attachEventSource(es);
    }

    es.addEventListener("hello", function (msg) {
      try {
        onOk(JSON.parse(msg.data));
      } catch (_) {
        onOk();
      }
    });
    es.addEventListener("models", function (msg) {
      try {
        applyBridgeModels(JSON.parse(msg.data));
      } catch (_) {}
    });
    es.addEventListener("reset", function (msg) {
      try {
        onReset(JSON.parse(msg.data));
      } catch (_) {
        onReset(null);
      }
    });
    es.onopen = function () {
      onOk();
    };
    es.onmessage = function (msg) {
      try {
        touchLiveSseBacklogMessage();
        applyLiveEvent(JSON.parse(msg.data));
      } catch (_) {}
    };
    es.onerror = function () {
      if (liveConnectedSince && Date.now() - liveConnectedSince >= RECONNECT_STABLE_MS) {
        reconnectAttempts = 0;
      }
      liveConnectedSince = 0;
      onErr(
        "Bridge offline. Retrying on its own; use npm start or node live-bridge.js to restart it."
      );
      stopLive();
      scheduleLiveReconnect();
    };
  }

  /* Demo narrative. Advances Opus / Fable / Sonnet / Haiku bill buckets */

  function playDemo() {
    stopLive();
    resetUI();
    playing = true;
    demoBtn.textContent = "Stop";
    demoBtn.classList.add("playing");
    demoBtn.setAttribute("aria-pressed", "true");
    layoutFlow();
    if (AgentCards && typeof AgentCards.recordRun === "function") {
      AgentCards.recordRun({ agent: "opus", tokens: 0, durationMs: STEP_MS * steps.length });
    }

    var delay = prefersReducedMotion() ? 400 : STEP_MS;
    steps.forEach(function (fn, i) {
      var t = setTimeout(function () {
        if (!playing && i < steps.length - 1) return;
        fn();
      }, delay * i);
      timers.push(t);
    });
  }

  function stopDemo() {
    clearTimers();
    clearStickyActive();
    playing = false;
    demoBtn.textContent = "Play";
    demoBtn.classList.remove("playing");
    demoBtn.setAttribute("aria-pressed", "false");
    setActive([]);
    stageDirector.reset();
  }

  /** History is available in Demo and in Live on both sources. */
  function syncHistoryAllowed() {
    view.syncHistoryAllowed(mode);
    syncClaudeHistory();
  }

  /** Reload the Claude Code session list when the mode, source or project changed. */
  function syncClaudeHistory() {
    if (!claudeHistory) return;
    claudeHistory.sync([mode, view.currentSource(), currentProjectId || ""].join("|"));
  }

  /** Role names follow the page: Claude Code labels only in Live on Claude Code. */
  function syncRoleProfile() {
    renderSessionChip();
    syncClaudeDay();
    window.RoleProfiles.apply(window.RoleProfiles.profileFor(mode, view.currentSource()));
    paintEffort();
    if (bill && typeof bill.syncLabels === "function") bill.syncLabels();
    // same moments (mode or source shown): the Insights honesty line names the source's router
    if (insightsPanel && typeof insightsPanel.setClaudeCodeSource === "function") {
      insightsPanel.setClaudeCodeSource(mode === "live" && view.currentSource() === "claude-code");
    }
  }

  function setMode(next) {
    if (next === mode && next === "live" && es) return;
    endClaudeReplay({ discard: true });
    mode = next;
    modeDemo.classList.toggle("on", mode === "demo");
    modeLive.classList.toggle("on", mode === "live");
    modeLive.classList.toggle("live-on", mode === "live");
    if (window.WorkshopSource) window.WorkshopSource.setVisible(mode === "live");
    syncHistoryAllowed();
    syncRoleProfile();
    bill.resetDemoTotal();
    if (next === "demo") clearLiveSeenEvents();
    if (AgentCards && typeof AgentCards.onModeChange === "function") {
      AgentCards.onModeChange(next);
    }
    if (insightsPanel && typeof insightsPanel.setDemoMode === "function" && isBridgeOrigin) {
      insightsPanel.setDemoMode(mode === "demo");
    }
    stopDemo();
    stopLive();
    if (mode === "demo") {
      resetUI();
    } else {
      reconnectAttempts = 0;
      startLive();
    }
    layoutFlow();
  }

  modeDemo.addEventListener("click", function () {
    setMode("demo");
  });
  modeLive.addEventListener("click", function () {
    setMode("live");
  });

  if (projectPicker) {
    projectPicker.addEventListener("change", function () {
      var id = projectPicker.value;
      var previousId = currentProjectId;
      if (!id || id === previousId) return;
      projects.selectProject(id).then(function (data) {
        if (!data || !data.ok) {
          /* The pick changed nothing, so a running replay hands the stage back to this project. */
          endClaudeReplay();
          if (previousId) projectPicker.value = previousId;
          else projectPicker.selectedIndex = 0;
          liveHint.hidden = false;
          liveHint.className = "live-hint err";
          liveHint.textContent = (data && data.error) || "Could not switch project";
          return;
        }
        currentProjectId = data.projectId || id;
        currentProjectLabel = data.projectLabel || currentProjectLabel;
        projects.updateFooterProject();
        // Restart Live stream; SSE "reset" may be missed if the old EventSource closes first
        startLive();
        // Cursor opens History; Claude Code stays on the current view (History is a header tab).
        view.navigateAfterProjectPick();
        syncClaudeHistory();
        projects.onScopeChange(data, { navigateHistory: false });
      });
    });
  }

  demoBtn.addEventListener("click", function () {
    if (mode === "live") {
      reconnectAttempts = 0;
      startLive();
      return;
    }
    if (playing) stopDemo();
    else playDemo();
  });

  sound.init();

  demo.init({
    setActive: setActive,
    setStatus: setStatus,
    setCalls: setCalls,
    setSubs: setSubs,
    /* Each Demo step names its acting agent here, so the effort chip follows it. */
    setUsageSnapshot: function (usage, actingRole) {
      setUsageSnapshot(usage, actingRole);
      effortState.noteActor(actingRole);
      paintEffort();
    },
    triggerShipCelebration: triggerShipCelebration,
    animateRoute: animateRoute,
    prefersReducedMotion: prefersReducedMotion,
    setPlaying: function (v) {
      playing = v;
    },
    activity: activity,
    advisorLastEl: advisorLastEl,
    demoBtn: demoBtn,
    ROLE_LABEL: ROLE_LABEL
  });

  bill.init({
    state: state,
    billEls: billEls,
    hud: {
      sessionCost: hudSessionCost,
      subs: hudSubs,
      effort: hudEffort
    },
    advisorCallsEl: advisorCallsEl,
    billMath: billMath,
    cardNames: cardNamesOn,
    getMode: function () {
      return mode;
    },
    cards: function () {
      return AgentCards;
    },
    tipSpark: function (role) {
      if (quietLiveRows) return;
      stageDirector.tipSpark(role);
    }
  });

  presence.init({
    appEl: appEl,
    liveHint: liveHint,
    livePresenceBanner: livePresenceBanner,
    liveCoach: liveCoach,
    hudSyncAge: hudSyncAge,
    sessionLog: sessionLog,
    bridgeUrl: BRIDGE,
    sound: sound,
    getMode: function () {
      return mode;
    },
    getProjectLabel: function () {
      return currentProjectLabel;
    },
    isBridgeConnected: function () {
      return !!demoBtn.classList.contains("live-connected");
    },
    refreshEmptyLog: function () {
      activity.refreshEmptyLog();
    },
    getSource: function () {
      return view.currentSource();
    }
  });

  projects.init({
    projectPicker: projectPicker,
    footerProject: footerProject,
    bridgeUrl: BRIDGE,
    quietAfterMs: presence.QUIET_AFTER_MS,
    getMode: function () {
      return mode;
    },
    getLivePresence: function () {
      return presence.getPresence();
    },
    setLivePresence: function (state, detail) {
      setLivePresence(state, detail);
    },
    isBridgeConnected: function () {
      return !!demoBtn.classList.contains("live-connected");
    },
    getLastLiveEventAt: function () {
      return presence.getLastEventAt();
    },
    getProjectId: function () {
      return currentProjectId;
    },
    getProjectLabel: function () {
      return currentProjectLabel;
    },
    setProject: function (id, label) {
      if (id != null) currentProjectId = id;
      if (label != null) currentProjectLabel = label;
    },
    getInsightsPanel: function () {
      return insightsPanel;
    },
    remountHistoryReplayIfNeeded: function () {
      remountHistoryReplayIfNeeded();
    },
    setViewMode: function (m) {
      setViewMode(m);
    },
    getSource: function () {
      return view.currentSource();
    }
  });

  if (window.WorkshopSource) {
    window.WorkshopSource.init({
      cursorButton: document.getElementById("sourceCursor"),
      claudeButton: document.getElementById("sourceClaude"),
      group: document.getElementById("sourceSeg"),
      chip: document.getElementById("hudSource"),
      chipValue: document.getElementById("hudSourceValue"),
      liveHint: liveHint,
      bridgeUrl: BRIDGE,
      onSourceShown: function () {
        syncHistoryAllowed();
        syncRoleProfile();
      },
      onChanged: function () {
        // Same follow-up as a project pick: restart the stream on the new source.
        // History is not opened by a switch. Only in Live: a switch that
        // finishes after the user went to Demo must not open a stream.
        // startLive() discards a held replay snapshot, so a rebuild is the only outcome.
        if (mode === "live") {
          currentProjectLabel = null;
          currentProjectId = null;
          startLive();
        }
        projects.updateFooterProject();
      }
    });
  }

  view.init({
    appEl: appEl,
    drawersEl: drawersEl,
    drawerActivity: drawerActivity,
    drawerBill: drawerBill,
    drawerLog: drawerLog,
    drawerStations: drawerStations,
    drawerInsights: drawerInsights,
    drawerHistory: drawerHistory,
    panelsBtn: panelsBtn,
    historyHint: historyHint,
    viewStageBtn: viewStageBtn,
    viewInsightsBtn: viewInsightsBtn,
    viewHistoryBtn: viewHistoryBtn,
    sound: sound,
    endReplaySession: function () {
      endReplaySession();
    },
    getInsightsPanel: function () {
      return insightsPanel;
    },
    onHistoryOpen: function () {
      if (claudeHistory) claudeHistory.onHistoryOpen();
    },
    drawerReplayAvailable: drawerReplayAvailable,
    onHistoryLeave: function () {
      endClaudeReplay();
    }
  });

  if (window.ClaudeHistory && document.getElementById("claudeHistoryHost")) {
    claudeHistory = window.ClaudeHistory.create({
      bridgeUrl: BRIDGE,
      els: {
        wrap: document.getElementById("claudeHistoryHost"),
        select: document.getElementById("claudeHistorySession"),
        status: document.getElementById("claudeHistoryStatus")
      },
      getMode: function () {
        return mode;
      },
      getSource: function () {
        return view.currentSource();
      },
      getPanel: function () {
        return insightsPanel;
      },
      isHistoryOpen: function () {
        return view.isHistoryOpen();
      },
      /* The replay is dropped (Choose a session…, a project, source or mode change). */
      onReplayDropped: function () {
        endClaudeReplay();
      }
    });
    syncClaudeHistory();
    if (view.getMode() === "history") claudeHistory.onHistoryOpen();
  }

  activity.init({
    sessionLog: sessionLog,
    activityRead: activityRead,
    activityEdit: activityEdit,
    activityRun: activityRun,
    escapeHtml: escapeHtml,
    roleLabel: ROLE_LABEL,
    cardNames: cardNamesOn,
    stepMs: STEP_MS,
    cap: ACTIVITY_CAP,
    getMode: function () {
      return mode;
    },
    getLivePresence: function () {
      return presence.getPresence();
    },
    getSource: function () {
      return view.currentSource();
    },
    noteSensitivePath: function (role, path) {
      if (AgentCards && typeof AgentCards.noteSensitivePath === "function") {
        AgentCards.noteSensitivePath(role, path);
      }
    },
    spawnCrate: function (entry) {
      if (quietLiveRows) return;
      stageDirector.spawnCrate(entry);
    }
  });

  var exportJsonBtn = document.getElementById("exportJsonBtn");
  var exportCsvBtn = document.getElementById("exportCsvBtn");
  if (exportJsonBtn) {
    exportJsonBtn.addEventListener("click", function () {
      exportSession("json");
    });
  }
  if (exportCsvBtn) {
    exportCsvBtn.addEventListener("click", function () {
      exportSession("csv");
    });
  }

  if (soundBtn) {
    soundBtn.addEventListener("click", function () {
      sound.toggle();
    });
  }

  if (panelsBtn) {
    panelsBtn.addEventListener("click", function () {
      togglePanels();
    });
    panelsBtn.setAttribute("title", "Open panels");
    panelsBtn.setAttribute("aria-label", "Open panels");
  }

  view.bindViewModeButton(viewStageBtn, "stage");
  view.bindViewModeButton(viewInsightsBtn, "insights");
  view.bindViewModeButton(viewHistoryBtn, "history");

  Object.keys(stageDirector.chars).forEach(function (role) {
    var el = stageDirector.chars[role];
    if (!el) return;
    function onChar() {
      jumpToAgent({ role: role, name: ROLE_LABEL[role] || role });
    }
    el.addEventListener("click", onChar);
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onChar();
      }
    });
  });

  window.addEventListener("cursor-agents:jump-to-agent", onJumpToAgentEvent);

  if (liveCoachDismiss) {
    liveCoachDismiss.addEventListener("click", function () {
      presence.markOnboardSeen();
      presence.setCoachVisible(false);
    });
  }

  if (window.AlertCenter && typeof window.AlertCenter.init === "function") {
    window.AlertCenter.init({
      bridge: BRIDGE,
      isQuiet: function () {
        return !!liveSseBacklogReplay;
      },
      onJump: function (detail) {
        jumpToAgent(detail || {});
      }
    });
  }

  globalThis.__cursorAgentsDash = {
    jumpToAgent: jumpToAgent,
    setLivePresence: setLivePresence,
    getLivePresence: function () {
      return presence.getPresence();
    },
    triggerShipCelebration: triggerShipCelebration,
    /* Alert center calls this after snooze/un-snooze so the sound button reflects it. */
    syncSound: function () {
      sound.syncBtn();
    }
  };
  var mergePortal = document.getElementById("mergePortal");
  if (mergePortal) {
    function onPortal() {
      stageDirector.clearSelection();
      openActivityDrawer(null);
      stageDirector.pulsePortal();
      showToast("Activity");
    }
    mergePortal.addEventListener("click", onPortal);
    mergePortal.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onPortal();
      }
    });
  }

  var cratesLayerEl = document.getElementById("cratesLayer");
  if (cratesLayerEl) {
    cratesLayerEl.addEventListener("mouseover", function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains("crate")) showCrateTooltip(e, t);
    });
    cratesLayerEl.addEventListener("mousemove", function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains("crate")) showCrateTooltip(e, t);
    });
    cratesLayerEl.addEventListener("mouseout", function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains("crate")) hideTooltip();
    });
  }

  window.addEventListener("resize", function () {
    layoutFlow();
  });

  // Initial
  renderBill();
  if (billEls.illustrative) {
    billEls.illustrative.textContent =
      mode === "live"
        ? ESTIMATES_DISCLAIMER + " · near-real transcript activity"
        : ESTIMATES_DISCLAIMER + " · demo narrative";
  }
  refreshSyncAgeChip();
  activity.clear();
  projects.updateFooterProject();
  sound.syncBtn();
  requestAnimationFrame(function () {
    layoutFlow();
  });

  // Auto-Live when served by the bridge (any localhost port)
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin)) {
    setMode("live");
  }

  /**
   * Local session summary. Built entirely client-side from the numbers already on screen;
   * nothing is uploaded and the bridge is not involved.
   */
  function buildSessionSummary() {
    return billMath.buildSessionSummary({
      usage: state.usage,
      mode: mode,
      projectId: currentProjectId || null,
      projectLabel: currentProjectLabel || null,
      disclaimer: ESTIMATES_DISCLAIMER,
      advisorCalls: state.calls,
      subagents: state.subs,
      activity: activity.getItems()
    });
  }

  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 0);
  }

  function exportSession(format) {
    var summary = buildSessionSummary();
    var stamp = summary.generatedAt.replace(/[:.]/g, "-");
    if (format === "csv") {
      downloadText("agent-workshop-session-" + stamp + ".csv", summaryToCsv(summary), "text/csv");
    } else {
      downloadText(
        "agent-workshop-session-" + stamp + ".json",
        JSON.stringify(summary, null, 2),
        "application/json"
      );
    }
    sound.play("click");
    showToast("Session summary downloaded");
    return summary;
  }

  /* Introspection hooks. Defined on every origin, including file:// Demo, so the
     smoke and unit suites can drive the stage without a bridge. Read-only. */
  globalThis.__cursorAgentsDashTest = {
    ROLE_LABEL: ROLE_LABEL,
    applyLiveEvent: applyLiveEvent,
    jumpToAgent: jumpToAgent,
    getLivePresence: function () {
      return presence.getPresence();
    },
    setLivePresence: setLivePresence,
    triggerShipCelebration: triggerShipCelebration,
    setViewMode: setViewMode,
    getViewMode: function () {
      return view.getMode();
    },
    replaySeek: function (events, index, source) {
      if (!ReplayStage) return;
      onReplayIndexChange({
        events: events || [],
        index: index,
        source: source || "test"
      });
    },
    isReplaySessionActive: function () {
      return replaySessionActive;
    },
    insightsLiveState: function () {
      return insightsPanel && typeof insightsPanel.__testLiveState === "function"
        ? insightsPanel.__testLiveState()
        : null;
    },
    replayGuardInfo: function () {
      return replayGuard ? replayGuard.info() : null;
    },
    demoUsageTokenTotal: function () {
      return usageGrandTotal(state.usage);
    },
    measureDemoUsageTokens: function (usage) {
      return usageGrandTotal(usage || emptyUsage());
    },
    setDemoUsageAndSyncDaily: function (usage) {
      if (mode !== "demo") return;
      bill.replaceUsage(usage);
    },
    getDailyStats: function () {
      return AgentCards && typeof AgentCards.getDailyStats === "function"
        ? AgentCards.getDailyStats()
        : null;
    },
    getHudSessionCost: function () {
      return hudSessionCost ? hudSessionCost.textContent.trim() : "";
    },
    getHudSyncAge: function () {
      return hudSyncAge ? hudSyncAge.textContent.trim() : "";
    },
    formatSyncAge: formatSyncAge,
    estimatesDisclaimer: ESTIMATES_DISCLAIMER,
    getLogLineCount: function () {
      return sessionLog ? sessionLog.querySelectorAll(".log-line").length : 0;
    },
    liveProjectScope: liveProjectScope,
    hasSeenLiveEvent: hasSeenLiveEvent,
    isLiveBacklogReplay: function () {
      return liveSseBacklogReplay;
    },
    reconnectState: function () {
      return {
        attempts: reconnectAttempts,
        max: RECONNECT_MAX_ATTEMPTS,
        pending: !!reconnectTimer
      };
    },
    reconnectDelayMs: reconnectDelayMs,
    scheduleLiveReconnect: scheduleLiveReconnect,
    buildSessionSummary: buildSessionSummary,
    summaryToCsv: summaryToCsv,
    /* Snooze-aware audio: true when muted by preference or while alerts are snoozed. */
    isSoundSuppressed: function () {
      return sound.isMuted();
    },
    snoozeKey: SNOOZE_KEY
  };
})();
