import {
  explainCentreAllocation,
  explainScoreAndCost,
  explainUnallocatedStock,
  explainVulnerableCentres,
} from "./explanationEngine.js";
import { KNOWLEDGE_BASE } from "./knowledgeBase.js";
import { getTranslationPack } from "./translationService.js";

function fmt(n, dec = 1) {
  return Number(n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

function fmtInt(n) {
  return fmt(n, 0);
}

function sign(n, dec = 1, suffix = "") {
  const val = Number(n || 0);
  const str = fmt(val, dec) + suffix;
  return val > 0 ? `+${str}` : str;
}

function pickFollowUps(lang, pairs) {
  return pairs.map((p) => p[lang] || p.en);
}

const FOLLOWUPS = {
  vulnerable: {
    en: "Which centres are most vulnerable?",
    hi: "सबसे अधिक जोखिम वाले केंद्र कौन से हैं?",
    mr: "सर्वात जास्त धोका असलेली केंद्रे कोणती आहेत?",
  },
  unallocated: {
    en: "Why is stock unallocated?",
    hi: "स्टॉक बिना आवंटित (unallocated) क्यों है?",
    mr: "साठा शिल्लक / unallocated का राहिला आहे?",
  },
  reduce: {
    en: "How can we reduce shortages?",
    hi: "कमी (shortages) कैसे कम की जा सकती है?",
    mr: "तुटवडा (shortages) कसा कमी करता येईल?",
  },
  storage: {
    en: "Which centres have storage constraints?",
    hi: "किन केंद्रों में भंडारण (storage) की बाधा है?",
    mr: "कोणत्या केंद्रांमध्ये साठवणूक मर्यादा आहे?",
  },
  dispatch: {
    en: "Explain the current dispatch plan.",
    hi: "वर्तमान डिस्पैच योजना समझाएं।",
    mr: "सध्याची dispatch योजना समजावून सांगा.",
  },
  whatIfTrucks: {
    en: "What if we increase trucks by 5?",
    hi: "अगर हम 5 ट्रक बढ़ा दें तो क्या होगा?",
    mr: "जर आपण 5 ट्रक वाढवले तर काय होईल?",
  },
  whatIfMed: {
    en: "What if medicine gets higher priority?",
    hi: "अगर दवा (medicine) को अधिक प्राथमिकता दी जाए तो क्या होगा?",
    mr: "जर औषधांना (medicine) जास्त प्राधान्य दिले तर काय होईल?",
  },
  whatIfDemand: {
    en: "What if winter demand increases by 20%?",
    hi: "अगर सर्दियों की मांग 20% बढ़ जाए तो क्या होगा?",
    mr: "जर हिवाळी मागणी 20% वाढली तर काय होईल?",
  },
  cost: {
    en: "What is the cost function?",
    hi: "लागत फ़ंक्शन (cost function) क्या है?",
    mr: "खर्च सूत्र (cost function) काय आहे?",
  },
  compare: {
    en: "Can we compare two supply plans?",
    hi: "क्या हम दो आपूर्ति योजनाओं की तुलना कर सकते हैं?",
    mr: "आपण दोन पुरवठा योजनांची तुलना करू शकतो का?",
  },
};

export function generateResponse({
  intent,
  entities,
  lang,
  snapshot,
  whatIfResult = null,
  compareResult = null,
}) {
  const pack = getTranslationPack(lang);
  const kb = KNOWLEDGE_BASE[lang] || KNOWLEDGE_BASE.en;
  const { dashboard, demand, dispatch, scenarios } = snapshot;
  const kpis = dashboard.kpis;
  const winter = dashboard.active_winter;
  const plan = dashboard.active_plan;

  // 1. Conceptual / KB + Live Context Intents (A, B, D-modes, H)
  if (intent === "general_sanchay" || intent === "general_resilience") {
    const entry = kb[intent];
    return {
      title: entry.title,
      paragraphs: [],
      bullets: entry.bullets,
      metrics: [
        { label: pack.labels.target, value: `${fmt(kpis.total_target_mt)} MT` },
        { label: pack.labels.delivered, value: `${fmt(kpis.delivered_mt)} MT (${fmt(kpis.delivery_rate_pct)}%)` },
        { label: pack.labels.centresShort, value: `${kpis.centres_short} / ${kpis.total_centres}` },
      ],
      table: null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.vulnerable, FOLLOWUPS.dispatch, FOLLOWUPS.unallocated]),
    };
  }

  if (intent === "demand_estimation") {
    const entry = kb.demand_estimation;
    const sum = demand.summary;
    return {
      title: entry.title,
      paragraphs: [
        lang === "hi"
          ? `वर्तमान डेटासेट (${sum.total_centres} केंद्र, ${fmtInt(sum.total_population)} जनसंख्या) के लिए मासिक कुल मांग ${fmt(sum.total_monthly_mt, 2)} MT और नियोजित लक्ष्य ${fmt(sum.total_target_mt)} MT है।`
          : lang === "mr"
          ? `सध्याच्या डेटानुसार (${sum.total_centres} केंद्रे, ${fmtInt(sum.total_population)} लोकसंख्या) एकूण मासिक मागणी ${fmt(sum.total_monthly_mt, 2)} MT आणि नियोजन उद्दिष्ट ${fmt(sum.total_target_mt)} MT आहे.`
          : `For the active dataset (${sum.total_centres} centres, ${fmtInt(sum.total_population)} estimated population), total monthly demand is ${fmt(sum.total_monthly_mt, 2)} MT and the 3-month planning target is ${fmt(sum.total_target_mt)} MT.`,
      ],
      bullets: entry.bullets,
      metrics: [
        { label: pack.labels.target, value: `${fmt(sum.total_target_mt)} MT` },
        { label: "Monthly", value: `${fmt(sum.total_monthly_mt, 1)} MT` },
        { label: "Storage Constrained", value: `${sum.storage_constrained_count} / ${sum.total_centres}` },
      ],
      table: {
        headers: ["Commodity", "Monthly (MT)", "Target (MT)"],
        rows: (demand.charts?.by_commodity || []).map((c) => [
          c.commodity,
          fmt(c.monthly_mt, 2),
          fmt(c.target_mt, 1),
        ]),
      },
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.storage, FOLLOWUPS.whatIfDemand, FOLLOWUPS.unallocated]),
    };
  }

  if (intent === "demand_centre_high") {
    const sorted = [...(demand.centres || [])].sort((a, b) => b.target_total_mt - a.target_total_mt);
    const filtered = entities.circle
      ? sorted.filter((c) => c.circle.toLowerCase() === entities.circle.toLowerCase())
      : sorted;
    const top5 = filtered.slice(0, 5);
    return {
      title:
        lang === "hi"
          ? "सर्वाधिक मांग वाले केंद्र"
          : lang === "mr"
          ? "सर्वाधिक मागणी असलेली केंद्रे"
          : "Centres with Highest Demand",
      paragraphs: [
        lang === "hi"
          ? "किसी केंद्र की मांग मुख्य रूप से जनसंख्या (PHH + NPNH + 5×AAY), परिवारों की संख्या (केरोसीन और चारा) तथा सर्कल चारा गुणक (Changthang 3×, Nyoma 2.5×, Durbuk 2×) से बढ़ती है।"
          : lang === "mr"
          ? "एखाद्या केंद्राची मागणी लोकसंख्या (PHH + NPNH + 5×AAY), कुटुंबांची संख्या (केरोसीन व वैरण) आणि सर्कल वैरण गुणक (Changthang 3×, Nyoma 2.5×, Durbuk 2×) यावर अवलंबून असते."
          : "Centre demand is driven by population (`PHH + NPNH + 5×AAY`), household count (kerosene and fodder), and circle fodder multipliers (`Changthang 3×`, `Nyoma 2.5×`, `Durbuk 2×`).",
      ],
      bullets: top5.map(
        (c) =>
          `**${c.name}** (${c.circle}): ${fmtInt(c.population)} pop, ${fmt(c.monthly_total_mt, 2)} MT/mo → **${fmt(c.target_total_mt, 1)} MT** target`
      ),
      metrics: top5[0]
        ? [
            { label: "Highest Centre", value: top5[0].name },
            { label: pack.labels.target, value: `${fmt(top5[0].target_total_mt, 1)} MT` },
          ]
        : [],
      table: {
        headers: ["Centre", "Circle", "Monthly (MT)", "Target (MT)"],
        rows: top5.map((c) => [c.name, c.circle, fmt(c.monthly_total_mt, 2), fmt(c.target_total_mt, 1)]),
      },
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.storage, FOLLOWUPS.vulnerable]),
    };
  }

  if (intent === "demand_winter_effect") {
    return {
      title:
        lang === "hi"
          ? "सर्दियों की तीव्रता का मांग और कमी पर प्रभाव"
          : lang === "mr"
          ? "हिवाळ्याच्या तीव्रतेचा मागणी व तुटवड्यावर होणारा परिणाम"
          : "How Winter Severity Affects Demand & Shortages",
      paragraphs: [
        lang === "hi"
          ? `वर्तमान शीतकालीन परिदृश्य #${winter.scenario_id} की अवधि ${winter.duration_days} दिन है (मॉडल में ${kpis.weeks_isolated} सप्ताह अलगाव)। मॉडल के नियम के अनुसार, योजना लक्ष्य (planning target) बंद होने से पहले तय होता है और सर्दियों की अवधि से नहीं बदलता — लेकिन लंबी सर्दी में वास्तविक खपत बढ़ जाती है।`
          : lang === "mr"
          ? `सध्याच्या हिवाळी परिस्थिती #${winter.scenario_id} चा कालावधी ${winter.duration_days} दिवस आहे (${kpis.weeks_isolated} आठवडे संपर्क तुटलेला). मॉडेलच्या नियमानुसार नियोजन उद्दिष्ट (planning target) रस्ता बंद होण्यापूर्वी निश्चित असते, परंतु तीव्र हिवाळ्यात प्रत्यक्ष खप वाढतो आणि तुटवडा वाढतो.`
          : `Active winter scenario #${winter.scenario_id} lasts ${winter.duration_days} days (${kpis.weeks_isolated} isolated weeks). By design, Sanchay never leaks future winter duration into pre-closure planning targets (` +
            "`monthly × 3 × safety_multiplier`" +
            `), so longer or harsher winters increase isolation consumption and shortage days unless safety multiplier and storage are sufficient.`,
      ],
      bullets: [
        `Current closure: **${winter.closure_start}** (Week ${winter.closure_week}), isolated **${kpis.weeks_isolated} weeks**.`,
        `Current shortages: **${fmt(kpis.total_shortage_days, 1)}** commodity-shortage days across **${kpis.centres_short}** centres.`,
      ],
      metrics: [
        { label: "Isolated Weeks", value: `${kpis.weeks_isolated} wks` },
        { label: pack.labels.shortageDays, value: fmt(kpis.total_shortage_days, 1) },
      ],
      table: null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.whatIfDemand, FOLLOWUPS.reduce]),
    };
  }

  // 2. Allocation Intents (C)
  if (intent === "allocation_unallocated") {
    const exp = explainUnallocatedStock(snapshot);
    const reasonBullets = [];
    for (const r of exp.reasons) {
      if (r.key === "storage") {
        reasonBullets.push(
          lang === "hi"
            ? `**भंडारण क्षमता सीमा:** ${r.count} केंद्रों का 3-माह का लक्ष्य उनकी स्थानीय storage capacity से अधिक है (कुल ${fmt(r.excessMt)} MT अतिरिक्त)। उदाहरण: ${r.examples[0]}।`
            : lang === "mr"
            ? `**साठवणूक क्षमता मर्यादा:** ${r.count} केंद्रांचे 3-महिन्यांचे उद्दिष्ट त्यांच्या स्थानिक storage capacity पेक्षा जास्त आहे (एकूण ${fmt(r.excessMt)} MT जादा). उदाहरण: ${r.examples[0]}.`
            : `**Storage capacity caps (${r.count} centres):** Target exceeds depot storage by **${fmt(r.excessMt)} MT** total. Example: ${r.examples[0]}.`
        );
      } else if (r.key === "weekly_pass_cap") {
        reasonBullets.push(
          lang === "hi"
            ? `**साप्ताहिक 3-पास आवंटन सीमा:** सभी केंद्रों की storage headroom भरने के बाद ${fmt(r.unspentMt)} MT साप्ताहिक बजट बिना आवंटित (unspent) रहा।`
            : lang === "mr"
            ? `**साप्ताहिक 3-फेरी वाटप मर्यादा:** सर्व केंद्रांची storage headroom पूर्ण झाल्यानंतर ${fmt(r.unspentMt)} MT साप्ताहिक बजेट खर्च न होता शिल्लक राहिले.`
            : `**3-pass allocation cap:** After capping each centre at min(outstanding need, storage headroom), **${fmt(r.unspentMt)} MT** of weekly budget remained unspent.`
        );
      } else if (r.key === "closure_cutoff") {
        reasonBullets.push(
          lang === "hi"
            ? `**सड़क बंद समय-सीमा:** ${r.closureStart} (सप्ताह ${r.closureWeek}) से आगे ${r.closedWeeksCount} सप्ताह सड़कें बंद रहने से डिस्पैच रुक जाता है (मार्ग में फंसा स्टॉक: ${fmt(r.strandedMt, 2)} MT)।`
            : lang === "mr"
            ? `**रस्ता बंद मर्यादा:** ${r.closureStart} (आठवडा ${r.closureWeek}) पासून ${r.closedWeeksCount} आठवडे रस्ते बंद असल्याने पाठवणी थांबते (मार्गात अडकलेला साठा: ${fmt(r.strandedMt, 2)} MT).`
            : `**Closure cutoff:** Roads close on **${r.closureStart}** (Week ${r.closureWeek}), halting dispatch for ${r.closedWeeksCount} closed week(s); stranded in-transit stock = **${fmt(r.strandedMt, 2)} MT**.`
        );
      } else if (r.key === "fleet_tight") {
        reasonBullets.push(
          lang === "hi"
            ? `**फ्लिट दबाव:** ${r.tightWeeksCount} सप्ताहों (${r.weeks.join(", ")}) में आवश्यक वाहन ट्रिप उपलब्ध वाहनों से अधिक हैं।`
            : lang === "mr"
            ? `**वाहन क्षमता तणाव:** ${r.tightWeeksCount} आठवड्यांत (${r.weeks.join(", ")}) आवश्यक फेऱ्या उपलब्ध वाहनांपेक्षा जास्त आहेत.`
            : `**Fleet pressure:** Required vehicle trips exceed available vehicles in ${r.tightWeeksCount} weeks (${r.weeks.join(", ")}).`
        );
      }
    }

    const whatHap =
      lang === "hi"
        ? `कुल ${fmt(exp.totalTargetMt)} MT नियोजित लक्ष्य में से ${fmt(exp.deliveredMt)} MT वितरित हुआ और **${fmt(exp.undeliveredMt)} MT** अवितरित (unallocated/stranded) रहा।`
        : lang === "mr"
        ? `एकूण ${fmt(exp.totalTargetMt)} MT उद्दिष्टापैकी ${fmt(exp.deliveredMt)} MT पोहोचवले गेले आणि **${fmt(exp.undeliveredMt)} MT** शिल्लक / न वाटलेले (unallocated/stranded) राहिले.`
        : `Out of **${fmt(exp.totalTargetMt)} MT** planned target, **${fmt(exp.deliveredMt)} MT** was delivered and **${fmt(exp.undeliveredMt)} MT** remained undelivered (unspent budget: ${fmt(exp.unspentBudgetMt)} MT, stranded: ${fmt(exp.strandedMt, 2)} MT).`;

    const rec =
      lang === "hi"
        ? "सुधार के लिए डिलीवरी को शुरुआती सप्ताहों (front-loaded या flat 8 weeks) में शिफ्ट करें, रिमोट केंद्रों के लिए access_priority बढ़ाएं, या भंडारण क्षमता बढ़ाकर देखें।"
        : lang === "mr"
        ? "सुधारणेसाठी पाठवणी सुरुवातीच्या आठवड्यांत (front-loaded किंवा flat 8 weeks) करा, दुर्गम केंद्रांसाठी access_priority वाढवा, किंवा storage capacity वाढवून पहा."
        : "To reduce unallocated stock, shift dispatch earlier (front-loaded or 8-week schedule) before closure, expand constrained storage, or adjust safety multiplier to match depot headroom.";

    return {
      title:
        lang === "hi"
          ? "स्टॉक बिना आवंटित (Unallocated) क्यों है?"
          : lang === "mr"
          ? "साठा शिल्लक / Unallocated का राहिला आहे?"
          : "Why Is Stock Unallocated / Undelivered?",
      paragraphs: [`**${pack.labels.whatHappened}:** ${whatHap}`],
      bullets: reasonBullets.length ? reasonBullets : ["No active storage or closure bottlenecks detected."],
      metrics: [
        { label: pack.labels.target, value: `${fmt(exp.totalTargetMt)} MT` },
        { label: pack.labels.delivered, value: `${fmt(exp.deliveredMt)} MT` },
        { label: pack.labels.undelivered, value: `${fmt(exp.undeliveredMt)} MT` },
      ],
      table: null,
      warning:
        exp.reasons.length > 0
          ? `${pack.labels.recommendation}: ${rec}`
          : null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.storage, FOLLOWUPS.vulnerable, FOLLOWUPS.whatIfTrucks]),
    };
  }

  if (intent === "allocation_centre_detail") {
    if (entities.genericCentreLabel && !entities.centre) {
      const sample = (dashboard.centre_rows || []).slice(0, 5).map((c) => `${c.name} (${c.centre_id})`).join(", ");
      return {
        title:
          lang === "hi"
            ? "केंद्र का नाम या ID स्पष्ट करें"
            : lang === "mr"
            ? "कृपया केंद्राचे नाव किंवा ID स्पष्ट करा"
            : "Which specific centre would you like to inspect?",
        paragraphs: [
          lang === "hi"
            ? `सक्रिय डेटासेट में '${entities.genericCentreLabel}' नाम का केंद्र नहीं है। कृपया केंद्र ID (जैसे centre-0001) या नाम बताएं। उच्च जोखिम वाले कुछ केंद्र: ${sample}।`
            : lang === "mr"
            ? `सध्याच्या डेटामध्ये '${entities.genericCentreLabel}' नावाचे केंद्र नाही. कृपया केंद्र ID (उदा. centre-0001) किंवा नाव सांगा. काही मुख्य केंद्रे: ${sample}.`
            : `There is no '${entities.genericCentreLabel}' in the active simulation dataset. Please specify a centre ID (e.g., \`centre-0000\`) or name. Highest-impact centres include: ${sample}.`,
        ],
        bullets: [],
        metrics: [],
        table: null,
        warning: null,
        followUps: ["Why did centre-0001 receive less medicine?", "Which centres are most vulnerable?"],
      };
    }

    const cid = entities.centre?.centre_id || dashboard.centre_rows?.[0]?.centre_id;
    const exp = explainCentreAllocation(cid, entities.commodities, snapshot);
    if (!exp) {
      return {
        title: "Centre data unavailable",
        paragraphs: ["No centre allocation records are available in the current simulation."],
        bullets: [],
        metrics: [],
        table: null,
        warning: null,
        followUps: pickFollowUps(lang, [FOLLOWUPS.vulnerable]),
      };
    }

    const c = exp.centre;
    const bullets = [];
    if (exp.commodityFocus) {
      const cf = exp.commodityFocus;
      bullets.push(
        `**${cf.commodity}:** Monthly need ${fmt(cf.monthlyMt, 3)} MT, 3-month target ${fmt(cf.targetMt, 2)} MT, allocated **${fmt(cf.allocatedMt, 2)} MT**, shortage **${fmt(cf.shortageDays, 1)} days** (max gap ${fmt(cf.maxShortageMt, 3)} MT).`
      );
    }
    if (exp.limitingFactors.includes("storage_cap")) {
      bullets.push(
        `Storage cap: Target (${fmt(c.planned_target_mt, 1)} MT) exceeds depot capacity (**${fmt(c.storage_capacity_mt, 1)} MT**), capping weekly grants.`
      );
    }
    if (exp.limitingFactors.includes("zero_access_priority")) {
      bullets.push(
        `Access priority is **0.00**: despite access weight **${c.access_weight}**, remote centres receive no priority boost over road centres.`
      );
    }
    if (exp.limitingFactors.includes("stranded_after_closure")) {
      bullets.push(
        `Stranded stock: **${fmt(c.stranded_mt, 2)} MT** arrived on/after closure (${winter.closure_start}); last safe dispatch week is **W${c.last_safe_dispatch_week}**.`
      );
    }
    if (exp.limitingFactors.includes("budget_or_closure_unsent")) {
      bullets.push(
        `Unsent target: **${fmt(c.unsent_mt, 2)} MT** could not be sent before closure / within 3 allocation passes.`
      );
    }
    bullets.push(`Commodity fill order in active plan: ${exp.commodityOrder.join(" → ")}.`);

    return {
      title: `${c.name} (${c.centre_id}) — Allocation & Constraints`,
      paragraphs: [
        lang === "hi"
          ? `**${c.name}** (${c.circle}, ${c.access_class}, weight ${c.access_weight}) का लक्ष्य ${fmt(c.planned_target_mt, 1)} MT था, जिसमें से **${fmt(c.delivered_mt, 1)} MT** मिला और ${fmt(c.shortage_days, 1)} shortage days दर्ज हुए।`
          : lang === "mr"
          ? `**${c.name}** (${c.circle}, ${c.access_class}, weight ${c.access_weight}) चे उद्दिष्ट ${fmt(c.planned_target_mt, 1)} MT होते; त्यापैकी **${fmt(c.delivered_mt, 1)} MT** पोहोचले आणि ${fmt(c.shortage_days, 1)} shortage days नोंदवले गेले.`
          : `**${c.name}** (${c.circle}, ${c.access_class.replace("_", "-")}, weight ${c.access_weight}) had a target of **${fmt(c.planned_target_mt, 1)} MT**, received **${fmt(c.delivered_mt, 1)} MT**, and experienced **${fmt(c.shortage_days, 1)} shortage days**.`,
      ],
      bullets,
      metrics: [
        { label: pack.labels.target, value: `${fmt(c.planned_target_mt, 1)} MT` },
        { label: pack.labels.delivered, value: `${fmt(c.delivered_mt, 1)} MT` },
        { label: "Storage", value: `${fmt(c.storage_capacity_mt, 1)} MT` },
        { label: pack.labels.shortageDays, value: fmt(c.shortage_days, 1) },
      ],
      table: {
        headers: ["Commodity", "Allocated (MT)"],
        rows: Object.entries(exp.allocation?.allocated_by_commodity || {}).map(([k, v]) => [k, fmt(v, 2)]),
      },
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.whatIfMed, FOLLOWUPS.unallocated, FOLLOWUPS.vulnerable]),
    };
  }

  if (intent === "allocation_how") {
    const entry = kb.allocation_how;
    return {
      title: entry.title,
      paragraphs: [
        `Active plan **${plan.name}** uses \`access_priority = ${plan.access_priority}\`, \`safety_multiplier = ${plan.safety_multiplier}×\`, and commodity order **${plan.commodity_order.join(" → ")}**.`,
      ],
      bullets: entry.bullets,
      metrics: [
        { label: "Access Priority", value: String(plan.access_priority) },
        { label: "Safety Multiplier", value: `${plan.safety_multiplier}×` },
      ],
      table: null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.unallocated, FOLLOWUPS.whatIfMed]),
    };
  }

  if (intent === "allocation_highest") {
    const top = [...(dispatch.centre_deliveries || [])]
      .sort((a, b) => b.allocated_mt - a.allocated_mt)
      .slice(0, 5);
    return {
      title:
        lang === "hi"
          ? "सर्वाधिक आवंटन प्राप्त करने वाले केंद्र"
          : lang === "mr"
          ? "सर्वाधिक साठा मिळालेली केंद्रे"
          : "Centres with Highest Stock Allocation",
      paragraphs: [
        "Allocation depends on outstanding need (population & households) and available local storage capacity.",
      ],
      bullets: top.map(
        (c) => `**${c.name}** (${c.circle}): **${fmt(c.allocated_mt, 1)} MT** allocated (storage ${fmt(c.storage_capacity_mt, 1)} MT)`
      ),
      metrics: top[0]
        ? [
            { label: "Top Centre", value: top[0].name },
            { label: "Allocated", value: `${fmt(top[0].allocated_mt, 1)} MT` },
          ]
        : [],
      table: {
        headers: ["Centre", "Circle", "Allocated (MT)", "Storage (MT)"],
        rows: top.map((c) => [c.name, c.circle, fmt(c.allocated_mt, 1), fmt(c.storage_capacity_mt, 1)]),
      },
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.vulnerable, FOLLOWUPS.storage]),
    };
  }

  // 3. Dispatch & Fleet Intents (D)
  if (intent === "dispatch_overview" || intent === "dispatch_delivered_vs_dispatched") {
    const s = dispatch.summary;
    return {
      title:
        lang === "hi"
          ? "वर्तमान डिस्पैच और वितरण सारांश"
          : lang === "mr"
          ? "सध्याचे Dispatch आणि वितरण विवरण"
          : "Current Dispatch & Delivery Plan",
      paragraphs: [
        lang === "hi"
          ? `सक्रिय योजना **${dispatch.plan.name}** के तहत परिदृश्य #${winter.scenario_id} (${winter.closure_start} बंद तिथि) के लिए **${fmt(s.total_dispatched_mt)} MT** डिस्पैच किया गया, जिसमें से **${fmt(s.total_delivered_mt)} MT** समय पर पहुंचा। कुल **${fmtInt(s.total_trips)}** ट्रिप और **${fmtInt(s.total_transport_cost)} cost units** परिवहन लागत लगी।`
          : lang === "mr"
          ? `सध्याच्या **${dispatch.plan.name}** योजनेनुसार परिस्थिती #${winter.scenario_id} (${winter.closure_start} बंद तारीख) साठी **${fmt(s.total_dispatched_mt)} MT** पाठवले गेले असून **${fmt(s.total_delivered_mt)} MT** वेळेवर पोहोचले. एकूण **${fmtInt(s.total_trips)}** फेऱ्या आणि **${fmtInt(s.total_transport_cost)} cost units** खर्च आला.`
          : `Under active plan **${dispatch.plan.name}** for Scenario #${winter.scenario_id} (closure ${winter.closure_start}, Week ${winter.closure_week}), **${fmt(s.total_dispatched_mt)} MT** was dispatched across **${s.open_weeks} open weeks** and **${fmt(s.total_delivered_mt)} MT** arrived before closure.`,
      ],
      bullets: [
        `Weekly dispatch capacity cap: **${fmt(dispatch.plan.week_capacity_mt, 1)} MT/week**.`,
        `Stranded in transit: **${fmt(s.total_stranded_mt, 2)} MT** · Unspent weekly budget: **${fmt(s.total_unspent_mt, 1)} MT**.`,
        `Total depot-circle routes: **${dispatch.routes.length} routes**, **${fmtInt(s.total_trips)} vehicle trips**.`,
      ],
      metrics: [
        { label: "Dispatched", value: `${fmt(s.total_dispatched_mt)} MT` },
        { label: pack.labels.delivered, value: `${fmt(s.total_delivered_mt)} MT` },
        { label: pack.labels.trips, value: fmtInt(s.total_trips) },
        { label: pack.labels.transportCost, value: fmtInt(s.total_transport_cost) },
      ],
      table: {
        headers: ["Route", "Stops", "Load (MT)", "Trips"],
        rows: dispatch.routes.slice(0, 6).map((r) => [r.route_id, String(r.stop_count), fmt(r.total_allocated_mt, 1), String(r.total_trips)]),
      },
      warning: dispatch.warnings?.[0]?.message || null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.unallocated, FOLLOWUPS.whatIfTrucks, FOLLOWUPS.vulnerable]),
    };
  }

  if (intent === "dispatch_routes_modes") {
    const entry = kb.dispatch_routes_modes;
    return {
      title: entry.title,
      paragraphs: [
        `Active dispatch organizes ${dispatch.centre_deliveries.length} centres into **${dispatch.routes.length} depot-circle routes**.`,
      ],
      bullets: entry.bullets,
      metrics: [
        { label: "Routes", value: String(dispatch.routes.length) },
        { label: pack.labels.trips, value: fmtInt(dispatch.summary.total_trips) },
      ],
      table: {
        headers: ["Route", "Stops", "Round-trip km", "Trips"],
        rows: dispatch.routes.map((r) => [r.route_id, String(r.stop_count), fmt(r.total_round_trip_km, 0), String(r.total_trips)]),
      },
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.dispatch, FOLLOWUPS.whatIfTrucks]),
    };
  }

  if (intent === "dispatch_delayed_pending") {
    const stranded = (dashboard.centre_rows || []).filter((c) => c.stranded_mt > 0.01);
    const unsent = (dashboard.centre_rows || []).filter((c) => c.unsent_mt > 0.01);
    return {
      title:
        lang === "hi"
          ? "विलंबित / फंसी हुई और लंबित डिलीवरी"
          : lang === "mr"
          ? "विलंबित / अडकलेली आणि प्रलंबित पाठवणी"
          : "Stranded & Pending Deliveries",
      paragraphs: [
        `Shipments only count as delivered if arrival week is strictly before closure (${winter.closure_start}, Week ${winter.closure_week}). Walk-in centres need **2 weeks** transit; road/track need **1 week**.`,
      ],
      bullets: [
        `Stranded in transit (arrives on/after closure): **${fmt(dispatch.summary.total_stranded_mt, 2)} MT** across **${stranded.length} centres**.`,
        `Unsent target stock (pending / capped by storage or closure): **${unsent.length} centres** have remaining target stock.`,
      ],
      metrics: [
        { label: "Stranded", value: `${fmt(dispatch.summary.total_stranded_mt, 2)} MT` },
        { label: "Pending Centres", value: `${unsent.length}` },
      ],
      table: stranded.length
        ? {
            headers: ["Centre", "Access", "Last Safe Wk", "Stranded (MT)"],
            rows: stranded.slice(0, 5).map((c) => [c.name, c.access_class, `W${c.last_safe_dispatch_week}`, fmt(c.stranded_mt, 2)]),
          }
        : null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.unallocated, FOLLOWUPS.vulnerable]),
    };
  }

  if (intent === "dispatch_fleet_capacity") {
    const fl = dispatch.fleet;
    const tightWeeks = (dispatch.weekly_dispatch || []).filter((w) => w.fleet_over_capacity);
    return {
      title:
        lang === "hi"
          ? "फ्लिट क्षमता (Fleet Capacity) और वाहन आवंटन"
          : lang === "mr"
          ? "वाहन क्षमता (Fleet Capacity) आणि फेऱ्या"
          : "Fleet Capacity & Vehicle Allocation",
      paragraphs: [
        lang === "hi"
          ? `वर्तमान में प्रति सप्ताह ${fmt(dispatch.plan.week_capacity_mt, 1)} MT डिस्पैच क्षमता और ${fl.road.available_vehicles} ट्रक (${fl.road.capacity_mt} MT), ${fl.track.available_vehicles} वैन (${fl.track.capacity_mt} MT), ${fl.walk_in.available_vehicles} पैक-एनिमल दल (${fl.walk_in.capacity_mt} MT) उपलब्ध हैं।`
          : lang === "mr"
          ? `सध्या प्रति आठवडा ${fmt(dispatch.plan.week_capacity_mt, 1)} MT मर्यादा आणि ${fl.road.available_vehicles} ट्रक (${fl.road.capacity_mt} MT), ${fl.track.available_vehicles} व्हॅन (${fl.track.capacity_mt} MT), ${fl.walk_in.available_vehicles} पॅक-अ‍ॅनिमल तुकड्या (${fl.walk_in.capacity_mt} MT) आहेत.`
          : `Fleet sizing converts weekly MT dispatches (with kerosene counted 1:1 as MT) into trips per access class. Tight weeks occur when required trips exceed available weekly vehicles.`,
      ],
      bullets: [
        `Road: **${fl.road.vehicle_type}** — ${fl.road.capacity_mt} MT × ${fl.road.available_vehicles}/wk`,
        `Track: **${fl.track.vehicle_type}** — ${fl.track.capacity_mt} MT × ${fl.track.available_vehicles}/wk`,
        `Walk-in: **${fl.walk_in.vehicle_type}** — ${fl.walk_in.capacity_mt} MT × ${fl.walk_in.available_vehicles}/wk`,
        tightWeeks.length
          ? `Fleet bottleneck detected in **${tightWeeks.length} weeks**: ${tightWeeks.map((w) => `W${w.week} (${w.trips_total} trips)`).join(", ")}.`
          : "Available fleet covers weekly trips in all open weeks.",
      ],
      metrics: [
        { label: "Total Trips", value: fmtInt(dispatch.summary.total_trips) },
        { label: "Tight Weeks", value: String(tightWeeks.length) },
        { label: "Week Cap", value: `${fmt(dispatch.plan.week_capacity_mt, 1)} MT` },
      ],
      table: null,
      warning: tightWeeks.length ? `Required trips exceed fleet limits in ${tightWeeks.length} week(s).` : null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.whatIfTrucks, FOLLOWUPS.dispatch]),
    };
  }

  // 4. Storage & Inventory Intents (E)
  if (intent === "storage_constrained_centres" || intent === "inventory_distribution") {
    const constrained = (demand.centres || [])
      .filter((c) => c.exceeds_storage)
      .sort((a, b) => b.storage_gap_mt - a.storage_gap_mt);

    return {
      title:
        lang === "hi"
          ? "भंडारण क्षमता (Storage Capacity) और बाधाएं"
          : lang === "mr"
          ? "साठवणूक क्षमता (Storage Capacity) आणि मर्यादा"
          : "Storage Capacity & Supply Constraints",
      paragraphs: [
        lang === "hi"
          ? `कुल **${demand.summary.total_centres}** में से **${constrained.length} केंद्रों** का नियोजित लक्ष्य उनकी स्थानीय भंडारण क्षमता (कुल ${fmt(demand.summary.total_storage_mt)} MT) से अधिक है। इंजन रास्ते के स्टॉक (in-transit) के लिए भी भंडारण आरक्षित रखता है।`
          : lang === "mr"
          ? `एकूण **${demand.summary.total_centres}** केंद्रांपैकी **${constrained.length} केंद्रांचे** नियोजित उद्दिष्ट त्यांच्या स्थानिक साठवणूक क्षमतेपेक्षा (एकूण ${fmt(demand.summary.total_storage_mt)} MT) जास्त आहे.`
          : `Out of **${demand.summary.total_centres}** centres (total storage **${fmt(demand.summary.total_storage_mt)} MT**), **${constrained.length} centres** have a 3-month planning target above their depot storage capacity. Because \`allocate()\` reserves storage for in-transit cargo, those centres cannot receive excess stock beyond headroom.`,
      ],
      bullets: constrained.slice(0, 5).map(
        (c) => `**${c.name}** (${c.circle}): Target ${fmt(c.target_total_mt, 1)} MT vs Storage ${fmt(c.storage_capacity_mt, 1)} MT (+${fmt(c.storage_gap_mt, 1)} MT over)`
      ),
      metrics: [
        { label: "Constrained Centres", value: `${constrained.length} / ${demand.summary.total_centres}` },
        { label: "Total Storage", value: `${fmt(demand.summary.total_storage_mt)} MT` },
        { label: pack.labels.undelivered, value: `${fmt(kpis.undelivered_mt)} MT` },
      ],
      table: constrained.length
        ? {
            headers: ["Centre", "Target (MT)", "Storage (MT)", "Gap (MT)"],
            rows: constrained.slice(0, 5).map((c) => [c.name, fmt(c.target_total_mt, 1), fmt(c.storage_capacity_mt, 1), `+${fmt(c.storage_gap_mt, 1)}`]),
          }
        : null,
      warning: constrained.length ? `${constrained.length} centres cannot hold their full 3-month target at once.` : null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.unallocated, FOLLOWUPS.vulnerable, FOLLOWUPS.reduce]),
    };
  }

  // 5. Shortages & Risks (F)
  if (intent === "shortage_vulnerable_centres") {
    const exp = explainVulnerableCentres(snapshot, 6);
    return {
      title:
        lang === "hi"
          ? "सबसे अधिक संवेदनशील और जोखिम वाले केंद्र"
          : lang === "mr"
          ? "सर्वात जास्त संवेदनशील व धोक्यात असलेली केंद्रे"
          : "Most Vulnerable & High-Risk Centres",
      paragraphs: [
        lang === "hi"
          ? `वर्तमान सिमुलेशन (#${winter.scenario_id}, ${exp.weeksIsolated} सप्ताह अलगाव) में **${exp.shortCentresCount} / ${exp.totalCentres} केंद्रों** में कुल **${fmt(exp.totalShortageDays, 1)} shortage days** हैं। इनमें से **${exp.walkInShortCount}** उच्च-भार (track/walk-in) केंद्र हैं।`
          : lang === "mr"
          ? `सध्याच्या सिमुलेशनमध्ये (#${winter.scenario_id}, ${exp.weeksIsolated} आठवडे) **${exp.shortCentresCount} / ${exp.totalCentres} केंद्रांमध्ये** एकूण **${fmt(exp.totalShortageDays, 1)} shortage days** आहेत. यापैकी **${exp.walkInShortCount}** दुर्गम (track/walk-in) केंद्रे आहेत.`
          : `In Scenario #${winter.scenario_id} (${exp.weeksIsolated} isolated weeks), **${exp.shortCentresCount} of ${exp.totalCentres} centres** experience shortages totaling **${fmt(exp.totalShortageDays, 1)} commodity-shortage days** (${exp.walkInShortCount} are remote track/walk-in centres with higher penalty weights).`,
      ],
      bullets: exp.topCentres.map(
        (c) => `**${c.name}** (${c.circle}, ${c.access_class.replace("_", "-")}, wt ${c.access_weight}): **${fmt(c.shortage_days, 1)} shortage days**, delivered ${fmt(c.delivered_mt, 1)} / ${fmt(c.planned_target_mt, 1)} MT`
      ),
      metrics: [
        { label: pack.labels.centresShort, value: `${exp.shortCentresCount} / ${exp.totalCentres}` },
        { label: pack.labels.shortageDays, value: fmt(exp.totalShortageDays, 1) },
        { label: "Remote Short", value: String(exp.walkInShortCount) },
      ],
      table: {
        headers: ["Centre", "Circle", "Access (Wt)", "Shortage Days", "Status"],
        rows: exp.topCentres.map((c) => [c.name, c.circle, `${c.access_class} (${c.access_weight})`, fmt(c.shortage_days, 1), c.status.toUpperCase()]),
      },
      warning: exp.walkInShortCount > 0 ? `${exp.walkInShortCount} remote centres with access weight > 1 have active shortages.` : null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.reduce, FOLLOWUPS.whatIfMed, FOLLOWUPS.unallocated]),
    };
  }

  if (intent === "shortage_commodities_risk" || intent === "shortage_medicine_risk") {
    const comms = [...(dashboard.charts?.by_commodity || [])].sort((a, b) => b.shortage_days - a.shortage_days);
    const medShorts = (dashboard.shortage_details || [])
      .filter((s) => s.commodity === (entities.commodities[0] || "medicine"))
      .slice(0, 5);

    return {
      title:
        lang === "hi"
          ? "जोखिम में रहने वाली वस्तुएं (Commodities)"
          : lang === "mr"
          ? "तुटवड्याचा धोका असलेल्या वस्तू (Commodities)"
          : "Commodities at Risk of Shortage",
      paragraphs: [
        `Medicine carries the highest criticality weight (**4.0**), followed by rice and atta (**3.0**), kerosene (**2.0**), and fodder (**1.5**).`,
      ],
      bullets: comms.map(
        (c) => `**${c.commodity}**: **${fmt(c.shortage_days, 1)} shortage days**, delivered ${fmt(c.delivered_mt, 1)} / ${fmt(c.target_mt, 1)} MT`
      ),
      metrics: comms[0]
        ? [
            { label: "Highest Risk Commodity", value: comms[0].commodity },
            { label: pack.labels.shortageDays, value: fmt(comms[0].shortage_days, 1) },
          ]
        : [],
      table: medShorts.length
        ? {
            headers: ["Centre", "Commodity", "Shortage Days", "Max Gap (MT)"],
            rows: medShorts.map((s) => [s.centre_name, s.commodity, fmt(s.shortage_days, 1), fmt(s.max_shortage_mt, 3)]),
          }
        : null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.whatIfMed, FOLLOWUPS.reduce]),
    };
  }

  if (intent === "shortage_high_risk_weeks") {
    const timeline = dashboard.weekly_timeline || [];
    const closed = timeline.filter((w) => w.status === "closed");
    const strandedWks = timeline.filter((w) => w.stranded_mt > 0.01);
    const tightWks = (dispatch.weekly_dispatch || []).filter((w) => w.fleet_over_capacity);

    return {
      title:
        lang === "hi"
          ? "उच्च जोखिम वाले सप्ताह और बंद समय-सीमा"
          : lang === "mr"
          ? "जास्त धोक्याचे आठवडे आणि रस्ता बंद मर्यादा"
          : "Highest-Risk Weeks & Closure Cut-offs",
      paragraphs: [
        `Closure starts on **${winter.closure_start}** (Week **${winter.closure_week}**). Walk-in centres (2-week transit) must dispatch by **Week ${Math.max(0, winter.closure_week - 3)}** to arrive strictly before closure.`,
      ],
      bullets: [
        `Closed weeks (no dispatch allowed): ${closed.length ? closed.map((w) => `W${w.week}`).join(", ") : "None within W0–W15"}.`,
        `Weeks with stranded arrivals: ${strandedWks.length ? strandedWks.map((w) => `W${w.week} (${fmt(w.stranded_mt, 1)} MT)`).join(", ") : "0 weeks"}.`,
        `Weeks exceeding fleet vehicle count: ${tightWks.length ? tightWks.map((w) => `W${w.week}`).join(", ") : "0 weeks"}.`,
      ],
      metrics: [
        { label: "Closure Week", value: `W${winter.closure_week}` },
        { label: "Isolated Weeks", value: `${kpis.weeks_isolated} wks` },
      ],
      table: null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.dispatch, FOLLOWUPS.reduce]),
    };
  }

  if (intent === "shortage_reduction") {
    const exp = explainUnallocatedStock(snapshot);
    const suggestions = [];
    if (plan.commodity_order[0] !== "medicine") {
      suggestions.push("**1. Prioritize Medicine first:** Medicine has criticality 4.0 and very small tonnage—putting it first in `commodity_order` cuts weighted shortage cost sharply.");
    }
    if (plan.access_priority < 0.5) {
      suggestions.push(`**2. Increase access_priority (currently ${plan.access_priority}):** Raising access priority toward 0.5–1.0 protects walk-in (2-week transit) and track centres earlier.`);
    }
    if ((plan.weekly_fractions || []).slice(8).some((f) => f > 0)) {
      suggestions.push("**3. Front-load weekly dispatch:** Moving budget into Weeks 0–7 ensures arrivals land before early December closures.");
    }
    if (exp.reasons.some((r) => r.key === "storage")) {
      suggestions.push("**4. Expand storage at constrained depots:** Or run Inventory Optimization (Screen 4) to pick the best safety multiplier under current storage limits.");
    }

    return {
      title:
        lang === "hi"
          ? "कमियाँ (Shortages) कम करने के व्यावहारिक उपाय"
          : lang === "mr"
          ? "तुटवडा (Shortages) कमी करण्याचे उपाय"
          : "How to Reduce Shortages in the Current Plan",
      paragraphs: [
        `Current scenario #${winter.scenario_id} has **${fmt(kpis.total_shortage_days, 1)} shortage days** across **${kpis.centres_short} centres**. Based on current parameters, these actions improve resilience:`,
      ],
      bullets: suggestions,
      metrics: [
        { label: pack.labels.shortageDays, value: fmt(kpis.total_shortage_days, 1) },
        { label: pack.labels.scoreTotal, value: `${fmt(kpis.score_total, 0)} units` },
      ],
      table: null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.whatIfMed, FOLLOWUPS.whatIfTrucks, FOLLOWUPS.compare]),
    };
  }

  // 6. Simulation, Cost Function & Comparisons (G)
  if (intent === "simulation_how" || intent === "simulation_constraints") {
    const entry = kb.general_resilience;
    return {
      title:
        lang === "hi"
          ? "शीतकालीन सिमुलेशन और प्रमुख बाधाएं"
          : lang === "mr"
          ? "हिवाळी सिमुलेशन आणि मुख्य मर्यादा"
          : "Winter Simulation & Plan Constraints",
      paragraphs: [
        `Active simulation runs **${plan.name}** against Winter #${winter.scenario_id} (closure **${winter.closure_start}**, **${winter.duration_days} days** → **${kpis.weeks_isolated} isolated weeks**).`,
      ],
      bullets: [
        ...entry.bullets,
        `Active constraints: **${demand.summary.storage_constrained_count} storage-capped centres**, **${dispatch.warnings.length} dispatch warning(s)**.`,
      ],
      metrics: [
        { label: "Delivered", value: `${fmt(kpis.delivered_mt)} MT` },
        { label: "Shortage Days", value: fmt(kpis.total_shortage_days, 1) },
        { label: pack.labels.scoreTotal, value: fmtInt(kpis.score_total) },
      ],
      table: null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.cost, FOLLOWUPS.compare, FOLLOWUPS.whatIfDemand]),
    };
  }

  if (intent === "simulation_cost_function") {
    const exp = explainScoreAndCost(snapshot);
    const bd = exp.breakdown;
    return {
      title:
        lang === "hi"
          ? "पॉलिसी स्कोर / लागत फ़ंक्शन (Cost Function)"
          : lang === "mr"
          ? "पॉलिसी स्कोअर / खर्च सूत्र (Cost Function)"
          : "How Policy Score & Cost Function Work",
      paragraphs: [
        `Sanchay evaluates every plan using a single comparable score in **cost units** (lower is better): \`Shortage Cost + Excess Cost + Transport Cost\`.`,
      ],
      bullets: [
        `**Shortage Cost (${exp.shortageSharePct}%):** \`25,000 × access_weight × criticality × shortage_days\` = **${fmtInt(bd.shortage_cost)} cost units**`,
        `**Excess Cost (${exp.excessSharePct}%):** \`1,500 × leftover_MT\` (${fmt(bd.excess_mt, 2)} MT) = **${fmtInt(bd.excess_cost)} cost units**`,
        `**Transport Cost (${exp.transportSharePct}%):** \`12/MT·km + 900/MT·hr walk-in\` = **${fmtInt(bd.transport_cost)} cost units**`,
      ],
      metrics: [
        { label: pack.labels.scoreTotal, value: `${fmtInt(bd.total)} units` },
        { label: "Shortage Share", value: `${exp.shortageSharePct}%` },
        { label: "Transport Share", value: `${exp.transportSharePct}%` },
      ],
      table: null,
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.compare, FOLLOWUPS.reduce]),
    };
  }

  if (intent === "simulation_compare_plans" && compareResult) {
    const a = compareResult.plan_a;
    const b = compareResult.plan_b;
    const scoreDiff = a.kpis.score_total - b.kpis.score_total;
    const betterName = scoreDiff <= 0 ? a.plan.name : b.plan.name;

    return {
      title:
        lang === "hi"
          ? "दो आपूर्ति योजनाओं की तुलना"
          : lang === "mr"
          ? "दोन पुरवठा योजनांची तुलना"
          : "Side-by-Side Plan Comparison",
      paragraphs: [
        `Comparing **${a.plan.name}** vs **${b.plan.name}** on Scenario #${compareResult.winter.scenario_id} (${compareResult.winter.closure_start}, ${compareResult.winter.duration_days} days). **${betterName}** achieves the lower policy cost.`,
      ],
      bullets: [
        `Score difference: **${sign(scoreDiff, 0, " cost units")}** (negative favors ${a.plan.name}).`,
      ],
      metrics: [
        { label: a.plan.name, value: `${fmtInt(a.kpis.score_total)} units` },
        { label: b.plan.name, value: `${fmtInt(b.kpis.score_total)} units` },
      ],
      table: {
        headers: [pack.labels.metric, a.plan.name, b.plan.name],
        rows: [
          [pack.labels.scoreTotal, fmtInt(a.kpis.score_total), fmtInt(b.kpis.score_total)],
          [pack.labels.delivered, `${fmt(a.kpis.delivered_mt)} MT`, `${fmt(b.kpis.delivered_mt)} MT`],
          [pack.labels.centresShort, String(a.kpis.centres_short), String(b.kpis.centres_short)],
          [pack.labels.shortageDays, fmt(a.kpis.total_shortage_days, 1), fmt(b.kpis.total_shortage_days, 1)],
          [pack.labels.transportCost, fmtInt(a.kpis.transport_cost), fmtInt(b.kpis.transport_cost)],
        ],
      },
      warning: null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.reduce, FOLLOWUPS.whatIfMed]),
    };
  }

  // 7. What-If Simulation Results
  if (intent === "what_if_simulation" && whatIfResult) {
    const b = whatIfResult.baseline;
    const h = whatIfResult.hypothetical;
    const d = whatIfResult.deltas;
    const improvedScore = d.score_total < 0;

    return {
      title:
        lang === "hi"
          ? "What-If सिमुलेशन परिणाम (मूल योजना अपरिवर्तित)"
          : lang === "mr"
          ? "What-If सिमुलेशन निकाल (मूळ योजना सुरक्षित)"
          : "What-If Simulation Result (Non-Destructive)",
      paragraphs: [
        lang === "hi"
          ? `परिवर्तन लागू: **${whatIfResult.applied_changes.join(", ")}**। मूल डैशबोर्ड डेटा बदला नहीं गया है। ${improvedScore ? "पॉलिसी स्कोर में सुधार (लागत में कमी) हुआ।" : "पॉलिसी लागत बढ़ी है।"}`
          : lang === "mr"
          ? `लागू बदल: **${whatIfResult.applied_changes.join(", ")}**. मूळ डॅशबोर्ड डेटा बदललेला नाही. ${improvedScore ? "पॉलिसी स्कोअरमध्ये सुधारणा (खर्च कमी) झाली." : "पॉलिसी खर्च वाढला आहे."}`
          : `Simulated temporary changes: **${whatIfResult.applied_changes.join(", ")}** against Scenario #${winter.scenario_id}. Original plan and dashboard state were not modified. Policy score ${improvedScore ? "**improved (dropped)**" : "**increased**"} by **${sign(d.score_total, 0, " cost units")}**.`,
      ],
      bullets: [
        `Delivered stock: ${fmt(b.kpis.delivered_mt)} MT → **${fmt(h.kpis.delivered_mt)} MT** (${sign(d.delivered_mt, 1, " MT")})`,
        `Shortage days: ${fmt(b.kpis.total_shortage_days, 1)} → **${fmt(h.kpis.total_shortage_days, 1)}** (${sign(d.total_shortage_days, 1, " days")})`,
        `Centres short: ${b.kpis.centres_short} → **${h.kpis.centres_short}** (${sign(d.centres_short, 0)})`,
        `Fleet tight weeks: ${b.fleet_tight_weeks} → **${h.fleet_tight_weeks}** · Trips: ${b.total_trips} → **${h.total_trips}**`,
      ],
      metrics: [
        { label: "Delivered Δ", value: sign(d.delivered_mt, 1, " MT") },
        { label: "Shortage Days Δ", value: sign(d.total_shortage_days, 1) },
        { label: "Score Δ", value: sign(d.score_total, 0) },
      ],
      table: {
        headers: [pack.labels.metric, pack.labels.baseline, pack.labels.hypothetical, pack.labels.delta],
        rows: [
          [pack.labels.delivered, `${fmt(b.kpis.delivered_mt)} MT`, `${fmt(h.kpis.delivered_mt)} MT`, sign(d.delivered_mt, 1)],
          [pack.labels.undelivered, `${fmt(b.kpis.undelivered_mt)} MT`, `${fmt(h.kpis.undelivered_mt)} MT`, sign(d.undelivered_mt, 1)],
          [pack.labels.centresShort, String(b.kpis.centres_short), String(h.kpis.centres_short), sign(d.centres_short, 0)],
          [pack.labels.shortageDays, fmt(b.kpis.total_shortage_days, 1), fmt(h.kpis.total_shortage_days, 1), sign(d.total_shortage_days, 1)],
          [pack.labels.scoreTotal, fmtInt(b.kpis.score_total), fmtInt(h.kpis.score_total), sign(d.score_total, 0)],
          [pack.labels.trips, fmtInt(b.total_trips), fmtInt(h.total_trips), sign(d.total_trips, 0)],
        ],
      },
      warning: whatIfResult.limitations?.length ? whatIfResult.limitations.join(" ") : null,
      followUps: pickFollowUps(lang, [FOLLOWUPS.whatIfMed, FOLLOWUPS.whatIfTrucks, FOLLOWUPS.reduce]),
    };
  }

  // 8. Dashboard Guidance (H)
  const entry = kb.dashboard_metrics;
  return {
    title: entry.title,
    paragraphs: [
      `On the **Dashboard**, you can inspect live KPIs, score breakdown, Leh–Kargil supply hubs map, alerts, and the sortable centre-wise risk table. Use **Demand Planning** for centre edits/entitlements, **Scenario** for closures, **Inventory** for Monte Carlo search, **Dispatch** for fleet/routes, and **Final Plan** for exports.`,
    ],
    bullets: entry.bullets,
    metrics: [
      { label: pack.labels.delivered, value: `${fmt(kpis.delivered_mt)} MT` },
      { label: pack.labels.shortageDays, value: fmt(kpis.total_shortage_days, 1) },
    ],
    table: null,
    warning: null,
    followUps: pickFollowUps(lang, [FOLLOWUPS.vulnerable, FOLLOWUPS.unallocated, FOLLOWUPS.cost]),
  };
}
