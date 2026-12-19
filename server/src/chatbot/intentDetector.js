/**
 * Rule-based intent detector using phrase matching, normalized token scoring,
 * fuzzy typo tolerance (Levenshtein distance <= 1 for >=5-char tokens),
 * entity clues, what-if detection, and conversation context.
 */

export const INTENT_CATALOG = [
  // What-if hypotheticals (checked with high priority when whatif/parameter delta detected)
  {
    id: "what_if_simulation",
    category: "G",
    phrases: ["whatif", "what happens if", "if we increase", "if we decrease", "what if we", "suppose"],
    keywords: ["whatif", "increase", "decrease", "trucks", "truck", "fleet", "storage", "demand", "priority", "medicine", "capacity", "severe"],
  },

  // A. General Sanchay
  {
    id: "general_sanchay",
    category: "A",
    phrases: ["what is sanchay", "who can use sanchay", "what problem does it solve", "about sanchay", "different from traditional"],
    keywords: ["sanchay", "platform", "purpose", "problem", "solve", "traditional", "users", "officers", "administrators"],
  },
  {
    id: "general_resilience",
    category: "A",
    phrases: ["winter supply resilience", "improve supply planning", "how does the platform work", "how does sanchay work"],
    keywords: ["resilience", "how", "work", "platform", "improve", "planning", "winter", "preparedness"],
  },

  // B. Demand Estimation
  {
    id: "demand_estimation",
    category: "B",
    phrases: ["what is demand estimation", "how is demand calculated", "factors influence demand", "historical consumption"],
    keywords: ["demand", "estimation", "calculate", "entitlement", "phh", "aay", "npnh", "households", "fodder", "multiplier", "historical"],
  },
  {
    id: "demand_centre_high",
    category: "B",
    phrases: ["higher demand", "highest demand", "which centre has higher demand", "why does one centre have higher demand"],
    keywords: ["higher", "highest", "demand", "centre", "population", "households", "circle", "multiplier"],
  },
  {
    id: "demand_winter_effect",
    category: "B",
    phrases: ["winter severity affect demand", "severe winter", "estimated demand increases", "if demand increases"],
    keywords: ["winter", "severity", "severe", "demand", "duration", "isolated", "isolation", "increase", "multiplier"],
  },

  // C. Supply Allocation
  {
    id: "allocation_unallocated",
    category: "C",
    phrases: ["why is stock unallocated", "unallocated stock", "unallocated inventory", "inventory left", "why are some supplies not", "not being dispatched"],
    keywords: ["unallocated", "leftover", "unspent", "unsent", "stock", "inventory", "distribute", "left"],
  },
  {
    id: "allocation_centre_detail",
    category: "C",
    phrases: ["receive less", "receive more", "got less", "less medicine", "less stock", "why did centre"],
    keywords: ["receive", "less", "more", "centre", "allocation", "cap", "priority", "medicine", "stock"],
  },
  {
    id: "allocation_how",
    category: "C",
    phrases: ["how is stock allocated", "how are priorities assigned", "distribute limited resources", "stock is insufficient"],
    keywords: ["allocation", "priority", "priorities", "pass", "passes", "redistribute", "scarce", "limited", "insufficient"],
  },
  {
    id: "allocation_highest",
    category: "C",
    phrases: ["highest allocation", "most stock", "top allocated centres"],
    keywords: ["highest", "most", "top", "allocation", "allocated", "centres", "received"],
  },

  // D. Dispatch and Transportation
  {
    id: "dispatch_overview",
    category: "D",
    phrases: ["explain the current dispatch plan", "what is dispatch planning", "current dispatch plan", "how much stock has been dispatched", "how much stock has been delivered"],
    keywords: ["dispatch", "dispatched", "delivered", "plan", "schedule", "weekly", "mt"],
  },
  {
    id: "dispatch_routes_modes",
    category: "D",
    phrases: ["delivery routes", "transportation modes", "modes selected", "route plan"],
    keywords: ["route", "routes", "mode", "modes", "road", "track", "walk_in", "depot", "circle", "transport"],
  },
  {
    id: "dispatch_delayed_pending",
    category: "D",
    phrases: ["dispatch delayed", "pending deliveries", "stranded", "closure cut"],
    keywords: ["delayed", "pending", "stranded", "late", "closure", "transit", "arrive", "arrival"],
  },
  {
    id: "dispatch_fleet_capacity",
    category: "D",
    phrases: ["fleet capacity", "capacity insufficient", "more vehicles", "number of trucks", "vehicle allocation"],
    keywords: ["fleet", "vehicle", "truck", "van", "trips", "capacity", "insufficient", "tight"],
  },

  // E. Storage and Inventory
  {
    id: "storage_constrained_centres",
    category: "E",
    phrases: ["storage constraints", "storage capacity", "cannot accommodate", "can't a centre receive", "receive additional stock", "biggest supply constraints"],
    keywords: ["storage", "capacity", "constraint", "constraints", "overflow", "headroom", "godown", "exceeds"],
  },
  {
    id: "inventory_distribution",
    category: "E",
    phrases: ["available inventory", "inventory distributed", "distributed across centres"],
    keywords: ["inventory", "available", "distributed", "across", "centres", "stock"],
  },

  // F. Shortages and Winter Risks
  {
    id: "shortage_vulnerable_centres",
    category: "F",
    phrases: ["most vulnerable", "highest risk", "centres at risk", "which centres are affected", "high risk score", "centres short"],
    keywords: ["vulnerable", "risk", "critical", "short", "shortage", "affected", "centres"],
  },
  {
    id: "shortage_commodities_risk",
    category: "F",
    phrases: ["commodities are at risk", "run out of medicine", "which commodities", "medicine shortage"],
    keywords: ["commodity", "commodities", "medicine", "rice", "atta", "kerosene", "fodder", "risk", "shortage"],
  },
  {
    id: "shortage_high_risk_weeks",
    category: "F",
    phrases: ["which weeks", "highest supply risk", "high risk weeks", "closure week"],
    keywords: ["week", "weeks", "risk", "closure", "timeline", "cutoff"],
  },
  {
    id: "shortage_reduction",
    category: "F",
    phrases: ["how can shortages be reduced", "reduce shortages", "improve the current plan", "how can we reduce"],
    keywords: ["reduce", "reduction", "shortage", "improve", "fix", "mitigate", "better"],
  },

  // G. Simulation and Optimization
  {
    id: "simulation_how",
    category: "G",
    phrases: ["what is winter simulation", "explain the winter simulation", "how does the simulation work"],
    keywords: ["simulation", "simulate", "engine", "work", "weeks", "isolation"],
  },
  {
    id: "simulation_cost_function",
    category: "G",
    phrases: ["cost function", "how score is computed", "score calculated", "lower cost", "considered better"],
    keywords: ["cost", "score", "breakdown", "function", "penalty", "weight", "better", "formula"],
  },
  {
    id: "simulation_compare_plans",
    category: "G",
    phrases: ["compare two", "compare plans", "versus baseline", "flat vs even"],
    keywords: ["compare", "baseline", "flat", "even", "plans", "difference"],
  },

  // H. Dashboard Guidance
  {
    id: "dashboard_metrics",
    category: "H",
    phrases: ["dashboard metric", "interpret the risk dashboard", "where can i find", "centre-wise information"],
    keywords: ["dashboard", "metrics", "interpret", "find", "screen", "delivered", "target", "rate"],
  },
  {
    id: "dashboard_units_mt",
    category: "H",
    phrases: ["what does mt mean", "what is shortage days", "what does delivered stock mean", "what does unallocated stock mean", "warning indicators"],
    keywords: ["mt", "shortage", "days", "meaning", "warning", "indicators", "delivered", "kerosene", "kl"],
  },
];

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const temp = dp[i];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[a.length];
}

function tokenMatchesKeyword(token, kw) {
  if (token === kw) return 1.0;
  if (token.length >= 5 && kw.length >= 5 && levenshtein(token, kw) <= 1) return 0.85;
  return 0;
}

export function detectIntent({ rawText, normalizedText, tokens, entities, session }) {
  const combined = `${String(rawText || "").toLowerCase()} ${normalizedText}`;

  // Off-topic guard: clearly unrelated topics (weather outside winter planning, sports, coding jokes, politics, movies)
  const offTopicRe = /\b(cricket|ipl|movie|film|song|recipe|biryani|bitcoin|crypto|stock market|horoscope|joke|poem|president|prime minister|football)\b/i;
  const hasDomainSignal = tokens.some((t) =>
    ["sanchay", "winter", "stock", "supply", "centre", "demand", "allocation", "dispatch", "storage", "shortage", "fleet", "truck", "medicine", "rice", "atta", "kerosene", "fodder", "simulation", "mt", "kargil", "leh", "plan", "cost", "score"].includes(t)
  );
  if (offTopicRe.test(combined) && !hasDomainSignal) {
    return { intent: "off_topic", confidence: 0.9, runnerUp: null, isFollowUp: false };
  }

  // Contextual follow-up triggers (e.g., "which centres?", "what about medicine?", "why?")
  const isShortFollowUp = tokens.length <= 5 && session?.lastIntent;
  if (isShortFollowUp && /^(which|what about|and|why|how|tell me more|details|show them|affect)/i.test(combined.trim())) {
    if (tokens.includes("centre") && (session.lastIntent === "allocation_unallocated" || session.lastIntent === "storage_constrained_centres")) {
      return { intent: "storage_constrained_centres", confidence: 0.82, runnerUp: session.lastIntent, isFollowUp: true };
    }
    if (entities.centre && (entities.commodities.length > 0 || tokens.includes("less") || tokens.includes("why"))) {
      return { intent: "allocation_centre_detail", confidence: 0.85, runnerUp: session.lastIntent, isFollowUp: true };
    }
    if (tokens.includes("medicine") || tokens.includes("rice") || tokens.includes("atta") || tokens.includes("kerosene") || tokens.includes("fodder")) {
      return { intent: "shortage_commodities_risk", confidence: 0.8, runnerUp: session.lastIntent, isFollowUp: true };
    }
    if (tokens.includes("fix") || tokens.includes("reduce") || tokens.includes("improve")) {
      return { intent: "shortage_reduction", confidence: 0.82, runnerUp: session.lastIntent, isFollowUp: true };
    }
  }

  // Score every intent
  const scores = [];
  for (const item of INTENT_CATALOG) {
    let pts = 0;

    for (const phrase of item.phrases) {
      if (combined.includes(phrase)) {
        pts += 4.5;
      }
    }

    for (const kw of item.keywords) {
      let best = 0;
      for (const tok of tokens) {
        best = Math.max(best, tokenMatchesKeyword(tok, kw));
      }
      pts += best * 1.4;
    }

    // Entity-based boosts
    if (item.id === "allocation_centre_detail" && (entities.centre || entities.genericCentreLabel)) {
      pts += 2.8;
    }
    if (item.id === "what_if_simulation") {
      const hasHypotheticalWord = tokens.includes("whatif") || /\b(what if|suppose|if we|अगर हम|जर आपण)\b/i.test(combined);
      const hasParam =
        entities.pctValue !== null ||
        entities.countDelta !== null ||
        entities.direction !== null ||
        /\b(higher priority|prioritize|more trucks)\b/i.test(combined);
      if (hasHypotheticalWord && hasParam) {
        pts += 6.0;
      } else if (!hasHypotheticalWord) {
        pts *= 0.45; // Don't steal descriptive "how does demand affect..." questions
      }
    }
    if (item.id === "shortage_high_risk_weeks" && entities.week !== null) {
      pts += 2.5;
    }
    if (item.id === "shortage_medicine_risk" && entities.commodities.includes("medicine")) {
      pts += 1.0;
    }

    scores.push({ id: item.id, category: item.category, score: pts });
  }

  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const second = scores[1];

  if (!top || top.score < 1.8) {
    return {
      intent: "fallback",
      confidence: top ? top.score / 5 : 0,
      runnerUp: top?.id || null,
      isFollowUp: false,
      candidates: scores.filter((s) => s.score > 0.8).slice(0, 3).map((s) => s.id),
    };
  }

  // Check ambiguity between two very close non-what-if intents when query is vague
  if (
    tokens.length <= 3 &&
    second &&
    top.score - second.score < 0.4 &&
    top.score < 3.2
  ) {
    return {
      intent: "clarify",
      confidence: 0.5,
      runnerUp: second.id,
      candidates: [top.id, second.id],
      isFollowUp: false,
    };
  }

  return {
    intent: top.id,
    confidence: Math.min(0.99, top.score / 8),
    runnerUp: second?.id || null,
    isFollowUp: false,
    candidates: scores.slice(0, 3).map((s) => s.id),
  };
}
