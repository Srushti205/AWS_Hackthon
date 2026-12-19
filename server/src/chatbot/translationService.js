import en from "./translations/en.js";
import hi from "./translations/hi.js";
import mr from "./translations/mr.js";

export const CHAT_LANGUAGES = [
  { code: "en", label: "English", nativeLabel: "English" },
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी" },
  { code: "mr", label: "Marathi", nativeLabel: "मराठी" },
];

const PACKS = { en, hi, mr };

/**
 * Detect Devanagari text vs English, respecting explicit user selection when provided.
 * Marathi vs Hindi heuristic checks characteristic Marathi markers (आहे, काय, कसे, साठा, तुटवडा, आपण, चे, च्या).
 */
export function detectLanguage(text, preferredLang = "en") {
  if (preferredLang && PACKS[preferredLang]) {
    // Allow explicit selector to stay authoritative, unless the user explicitly didn't lock or typed clear Devanagari while on 'en'
    const hasDevanagari = /[\u0900-\u097F]/.test(String(text || ""));
    if (!hasDevanagari || preferredLang !== "en") {
      return preferredLang;
    }
  }
  const str = String(text || "");
  if (/[\u0900-\u097F]/.test(str)) {
    const isMarathi = /(आहे|आहेत|काय|कसे|कशी|साठा|तुटवडा|किंवा|आपण|मागणी|वाढ|केले|झाले|सांगा|च्या|चा|ची)/.test(str);
    return isMarathi ? "mr" : "hi";
  }
  return PACKS[preferredLang] ? preferredLang : "en";
}

export function getTranslationPack(lang = "en") {
  return PACKS[lang] || PACKS.en;
}
