/**
 * Maintains per-session conversation state so follow-up questions
 * ("Which centres are affected?", "What about medicine there?") resolve cleanly.
 */

const SESSION_STORE = new Map();
const MAX_HISTORY = 12;

export function getSession(sessionId = "default") {
  const key = String(sessionId || "default");
  if (!SESSION_STORE.has(key)) {
    SESSION_STORE.set(key, {
      sessionId: key,
      language: "en",
      lastIntent: null,
      lastEntities: {},
      history: [],
      updatedAt: Date.now(),
    });
  }
  return SESSION_STORE.get(key);
}

export function updateSession(sessionId, { language, intent, entities, userMessage, botSummary }) {
  const sess = getSession(sessionId);
  if (language) sess.language = language;
  if (intent) sess.lastIntent = intent;
  if (entities) {
    sess.lastEntities = {
      centre: entities.centre || sess.lastEntities.centre || null,
      circle: entities.circle || sess.lastEntities.circle || null,
      commodities: entities.commodities?.length
        ? entities.commodities
        : sess.lastEntities.commodities || [],
      accessClass: entities.accessClass || sess.lastEntities.accessClass || null,
      week: entities.week !== null && entities.week !== undefined ? entities.week : sess.lastEntities.week ?? null,
    };
  }
  sess.history.push({
    userMessage,
    intent,
    botSummary,
    timestamp: Date.now(),
  });
  if (sess.history.length > MAX_HISTORY) {
    sess.history = sess.history.slice(-MAX_HISTORY);
  }
  sess.updatedAt = Date.now();
  return sess;
}

export function clearSession(sessionId = "default") {
  const key = String(sessionId || "default");
  SESSION_STORE.delete(key);
  return getSession(key);
}
