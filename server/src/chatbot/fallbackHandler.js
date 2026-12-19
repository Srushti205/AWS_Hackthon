import { getTranslationPack } from "./translationService.js";

const CLARIFY_LABELS = {
  en: {
    allocation_unallocated: "Why is stock unallocated?",
    storage_constrained_centres: "Which centres have storage constraints?",
    shortage_vulnerable_centres: "Which centres are most vulnerable?",
    dispatch_overview: "Explain the current dispatch plan",
    demand_estimation: "How is demand calculated?",
    simulation_how: "Explain the winter simulation",
    allocation_centre_detail: "Why did a specific centre receive less stock?",
    dispatch_fleet_capacity: "What is fleet capacity and vehicle allocation?",
  },
  hi: {
    allocation_unallocated: "स्टॉक बिना आवंटित (unallocated) क्यों है?",
    storage_constrained_centres: "किन केंद्रों में भंडारण (storage) की बाधा है?",
    shortage_vulnerable_centres: "सबसे अधिक जोखिम वाले केंद्र कौन से हैं?",
    dispatch_overview: "वर्तमान डिस्पैच योजना समझाएं",
    demand_estimation: "मांग (demand) की गणना कैसे होती है?",
    simulation_how: "शीतकालीन सिमुलेशन समझाएं",
    allocation_centre_detail: "किसी विशेष केंद्र को कम स्टॉक क्यों मिला?",
    dispatch_fleet_capacity: "फ्लिट क्षमता (fleet capacity) क्या है?",
  },
  mr: {
    allocation_unallocated: "साठा शिल्लक / unallocated का राहिला आहे?",
    storage_constrained_centres: "कोणत्या केंद्रांमध्ये साठवणूक (storage) मर्यादा आहे?",
    shortage_vulnerable_centres: "सर्वात जास्त धोका असलेली केंद्रे कोणती आहेत?",
    dispatch_overview: "सध्याची dispatch योजना समजावून सांगा",
    demand_estimation: "मागणी (demand) कशी मोजली जाते?",
    simulation_how: "हिवाळी सिमुलेशन समजावून सांगा",
    allocation_centre_detail: "एखाद्या केंद्राला कमी साठा का मिळाला?",
    dispatch_fleet_capacity: "वाहन क्षमता (fleet capacity) म्हणजे काय?",
  },
};

export function buildFallbackResponse({ mode = "unknown", candidates = [], lang = "en" }) {
  const pack = getTranslationPack(lang);
  const labelMap = CLARIFY_LABELS[lang] || CLARIFY_LABELS.en;

  if (mode === "off_topic") {
    return {
      title: pack.ui.botName,
      paragraphs: [pack.fallback.offTopic],
      bullets: [],
      metrics: [],
      table: null,
      warning: null,
      followUps: pack.fallback.suggestions,
    };
  }

  if (mode === "clarify" && candidates.length > 0) {
    const options = candidates.map((id) => labelMap[id]).filter(Boolean);
    return {
      title: pack.fallback.clarifyTitle,
      paragraphs: [pack.fallback.clarifyBody],
      bullets: options.map((opt) => `• ${opt}`),
      metrics: [],
      table: null,
      warning: null,
      followUps: options.length ? options : pack.fallback.suggestions,
    };
  }

  const candidateSuggestions = candidates.map((id) => labelMap[id]).filter(Boolean);
  return {
    title: pack.ui.botName,
    paragraphs: [pack.fallback.unknown],
    bullets: [],
    metrics: [],
    table: null,
    warning: null,
    followUps: candidateSuggestions.length ? candidateSuggestions : pack.fallback.suggestions,
  };
}
