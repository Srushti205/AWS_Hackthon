import { clearSession, getSession, updateSession } from "./conversationManager.js";
import {
  compareBaselinePlans,
  getLiveSnapshot,
  runHypotheticalSimulation,
} from "./dataRetriever.js";
import { extractEntities } from "./entityExtractor.js";
import { buildFallbackResponse } from "./fallbackHandler.js";
import { detectIntent } from "./intentDetector.js";
import { generateResponse } from "./responseGenerator.js";
import { normalizeText } from "./synonymDictionary.js";
import {
  CHAT_LANGUAGES,
  detectLanguage,
  getTranslationPack,
} from "./translationService.js";

function parseWhatIfParams(rawText, normalizedText, entities, snapshot) {
  const combined = `${String(rawText || "").toLowerCase()} ${normalizedText}`;
  const params = {};
  const direction = entities.direction || "increase";
  const pct = entities.pctValue;
  const delta = entities.countDelta;
  const factor = pct !== null ? (direction === "decrease" ? Math.max(0.1, 1 - pct / 100) : 1 + pct / 100) : null;

  // 1. Trucks / fleet / transport capacity
  if (/\b(truck|trucks|vehicle|vehicles|fleet|transport|transportation)\b/i.test(combined) || /(ट्रक|वाहन)/.test(combined)) {
    if (pct !== null) {
      params.transport_capacity_multiplier = factor;
    } else if (delta !== null) {
      params.truck_count_delta = direction === "decrease" ? -Math.round(delta) : Math.round(delta);
    } else {
      params.truck_count_delta = direction === "decrease" ? -4 : 5;
    }
  }

  // 2. Storage capacity
  if (/\b(storage|godown|warehouse|headroom)\b/i.test(combined) || /(भंडारण|साठवणूक)/.test(combined)) {
    if (pct !== null) {
      params.storage_multiplier = factor;
    } else if (delta !== null) {
      params.storage_add_mt = direction === "decrease" ? -delta : delta;
    } else {
      params.storage_multiplier = direction === "decrease" ? 0.8 : 1.25;
    }
  }

  // 3. Demand change
  if (/\b(demand|consumption|requirement)\b/i.test(combined) || /(मांग|मागणी)/.test(combined)) {
    if (pct !== null) {
      params.demand_multiplier = factor;
    } else {
      params.demand_multiplier = direction === "decrease" ? 0.85 : 1.2;
    }
  }

  // 4. Severe winter / duration change
  if ((/\b(severe|duration|longer winter|shorter winter|days)\b/i.test(combined) || /(तीव्र|अवधि|दिवस)/.test(combined)) && !params.demand_multiplier) {
    params.duration_multiplier = direction === "decrease" ? 0.8 : 1.25;
  }

  // 5. Commodity priority (e.g. "medicine gets higher priority")
  if (entities.commodities.length > 0 && (/\b(priority|priorit|first|order)\b/i.test(combined) || /(प्राथमिकता|प्राधान्य)/.test(combined))) {
    params.prioritize_commodity = entities.commodities[0];
  }

  // 6. Access priority (remote/walk-in priority)
  if (/\b(remote|walk_in|access|isolated)\b/i.test(combined) && /\b(priority|priorit)\b/i.test(combined)) {
    params.access_priority = direction === "decrease" ? 0.0 : 0.75;
  }

  // 7. Safety multiplier
  if (/\bsafety\b/i.test(combined)) {
    const baseSafety = snapshot.dashboard.active_plan?.safety_multiplier || 1.5;
    params.safety_multiplier = factor ? baseSafety * factor : direction === "decrease" ? 1.0 : 2.0;
  }

  return params;
}

export function getChatbotConfig(lang = "en") {
  const pack = getTranslationPack(lang);
  return {
    languages: CHAT_LANGUAGES,
    activeLanguage: lang,
    ui: pack.ui,
  };
}

export function resetChatbotSession(sessionId = "default") {
  clearSession(sessionId);
  return { cleared: true, sessionId };
}

export async function handleChatMessage({ message, language = "en", sessionId = "default" }) {
  const rawText = String(message || "").trim();
  const resolvedLang = detectLanguage(rawText, language);
  const pack = getTranslationPack(resolvedLang);

  if (!rawText) {
    return {
      language: resolvedLang,
      intent: "welcome",
      response: {
        title: pack.ui.botName,
        paragraphs: [pack.ui.welcome],
        bullets: [],
        metrics: [],
        table: null,
        warning: null,
        followUps: pack.ui.initialSuggestions,
      },
    };
  }

  const session = getSession(sessionId);
  const snapshot = await getLiveSnapshot();
  const { normalizedText, tokens } = normalizeText(rawText);
  const rawEntities = extractEntities(rawText, normalizedText, snapshot);

  const detection = detectIntent({
    rawText,
    normalizedText,
    tokens,
    entities: rawEntities,
    session,
  });

  // Merge missing entity context only when detected as a follow-up or centre detail without a new centre
  const effectiveEntities = {
    ...rawEntities,
    centre:
      rawEntities.centre ||
      (detection.isFollowUp ? session.lastEntities?.centre : null),
    commodities:
      rawEntities.commodities.length > 0
        ? rawEntities.commodities
        : detection.isFollowUp
        ? session.lastEntities?.commodities || []
        : [],
  };

  let responsePayload;
  if (detection.intent === "off_topic" || detection.intent === "fallback" || detection.intent === "clarify") {
    responsePayload = buildFallbackResponse({
      mode: detection.intent === "off_topic" ? "off_topic" : detection.intent === "clarify" ? "clarify" : "unknown",
      candidates: detection.candidates || [],
      lang: resolvedLang,
    });
  } else if (detection.intent === "what_if_simulation") {
    const whatIfParams = parseWhatIfParams(rawText, normalizedText, effectiveEntities, snapshot);
    if (Object.keys(whatIfParams).length === 0) {
      responsePayload = buildFallbackResponse({
        mode: "clarify",
        candidates: ["shortage_reduction", "dispatch_fleet_capacity", "demand_winter_effect"],
        lang: resolvedLang,
      });
    } else {
      const whatIfResult = await runHypotheticalSimulation(whatIfParams);
      responsePayload = generateResponse({
        intent: "what_if_simulation",
        entities: effectiveEntities,
        lang: resolvedLang,
        snapshot,
        whatIfResult,
      });
    }
  } else if (detection.intent === "simulation_compare_plans") {
    const compareResult = await compareBaselinePlans(snapshot.dashboard.active_winter?.scenario_id);
    responsePayload = generateResponse({
      intent: "simulation_compare_plans",
      entities: effectiveEntities,
      lang: resolvedLang,
      snapshot,
      compareResult,
    });
  } else {
    responsePayload = generateResponse({
      intent: detection.intent,
      entities: effectiveEntities,
      lang: resolvedLang,
      snapshot,
    });
  }

  updateSession(sessionId, {
    language: resolvedLang,
    intent: detection.intent,
    entities: effectiveEntities,
    userMessage: rawText,
    botSummary: responsePayload.title,
  });

  return {
    language: resolvedLang,
    intent: detection.intent,
    confidence: Number((detection.confidence || 0).toFixed(2)),
    entities: effectiveEntities,
    response: responsePayload,
  };
}
