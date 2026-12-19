/**
 * Conceptual & domain knowledge base in English, Hindi, and Marathi
 * covering Sanchay architecture, statutory demand rules, scoring weights,
 * and dashboard metric definitions. Live numbers are always injected from dataRetriever.
 */

export const KNOWLEDGE_BASE = {
  en: {
    general_sanchay: {
      title: "What is Sanchay?",
      bullets: [
        "**Purpose:** Sanchay is a high-altitude winter supply preparedness and logistics console designed for government officers, district administrators, and supply managers.",
        "**Problem solved:** Mountain passes close during winter, isolating remote villages for weeks. Sanchay coordinates pre-winter stocking, depot storage limits, transport lead times, and multi-winter shortage risk before roads close.",
        "**Difference from traditional planning:** Instead of static spreadsheets or hindsight guesses, Sanchay separates pre-closure dispatch decisions from realised winter duration, models in-transit storage reservations, and evaluates plans across multiple winter scenarios.",
      ],
    },
    general_resilience: {
      title: "How Sanchay & Winter Supply Resilience Work",
      bullets: [
        "**1. Demand & Targets:** Computes monthly needs for 5 commodities (rice, atta, kerosene, fodder, medicine) using statutory entitlements and editable circle multipliers, scaled by 3 planning months × safety multiplier (0.5–3.0).",
        "**2. Weekly Allocation (`allocate`):** Over planning weeks 0–15 (starting Sep 1), distributes weekly budgets proportionally using demand + access priority, capped by local storage headroom (reserving in-transit cargo) across up to 3 redistribution passes.",
        "**3. Isolation Simulation (`simulate`):** Tracks arrivals strictly before the road closure date, then simulates weekly isolation consumption over `max(1, round(duration_days / 7))` weeks to measure shortage days, leftover stock, and policy cost.",
      ],
    },
    demand_estimation: {
      title: "How Demand Estimation Works",
      bullets: [
        "**Statutory entitlements (fixed):** PHH 5 kg/soul/month, AAY 35 kg/card/month, NPNH 5 kg/soul/month (split 84% rice, 16% atta), and Kerosene 5 L/household/month.",
        "**Editable modelling assumptions:** Fodder 120 kg/household/month × circle multiplier (Changthang 3×, Nyoma 2.5×, Durbuk 2×, others 1×) and Medicine 15 kg per 1,000 people/month (`PHH + NPNH + 5 × AAY cards`).",
        "**Planning target formula:** `monthly_requirement_mt × 3 planning_months × safety_multiplier`. Realised winter duration is never leaked into pre-closure targets.",
      ],
    },
    allocation_how: {
      title: "How Stock Allocation & Priorities Work",
      bullets: [
        "**Proportional priority score:** For each active centre, priority blends `(1 - access_priority) × (outstanding_need / total_target)` and `access_priority × (access_weight / max_weight)`.",
        "**Access weights:** Road = `1.0`, Track = `3.0`, Walk-in = `1.0 + 0.25 × walk_hours`.",
        "**3-pass capped redistribution:** Each centre's weekly grant is capped by `min(outstanding_need, storage_headroom)` (where in-transit stock reserves storage). Freed budget is redistributed up to 3 passes; any remaining budget stays unspent.",
        "**Commodity fill order:** Each centre's MT grant is filled in the plan's `commodity_order`.",
      ],
    },
    dispatch_routes_modes: {
      title: "Transport Modes, Travel Lead Times & Route Ordering",
      bullets: [
        "**Travel lead times:** Road = `1 week`, Track = `1 week`, Walk-in = `2 weeks`. Shipments only land if `arrival_date < closure_start`.",
        "**Transport cost rates:** `12 cost units per MT·km` by road, plus `900 cost units per MT·hour` walking premium for walk-in centres.",
        "**Fleet & routing:** Centres are grouped by `(depot, circle)` and ordered by distance and walk hours. Vehicle trips convert MT loads (with kerosene kL counted 1:1 as MT) against truck, 4×4 van, and pack-animal capacities.",
      ],
    },
    dashboard_metrics: {
      title: "Dashboard Metrics & Terminology",
      bullets: [
        "**MT (Metric Tonnes):** Weight unit for grain, fodder, and medicine. Kerosene is in kilolitres (kL) but counts 1:1 as MT for storage and vehicle capacity.",
        "**Delivered vs Undelivered:** Delivered stock arrived strictly before closure; Undelivered = stranded in-transit stock + unsent target stock (`delivered + undelivered = total_target`).",
        "**Shortage days:** Sum of shortage days across every `(centre, commodity)` pair (`days_short = 7 × weekly_gap / weekly_need`), not distinct calendar days.",
        "**Status badges:** **OK** (no shortage/overflow), **Warning** (shortage > 0, stranded stock, or target > storage), **Critical** (shortage with access weight > 1 or >= 20 shortage days).",
      ],
    },
  },
  hi: {
    general_sanchay: {
      title: "संचय (Sanchay) क्या है?",
      bullets: [
        "**उद्देश्य:** संचय उच्च-ऊंचाई वाले क्षेत्रों के लिए एक शीतकालीन आपूर्ति तैयारी और लॉजिस्टिक्स प्लेटफॉर्म है, जिसे सरकारी अधिकारियों और आपूर्ति प्रबंधकों के लिए बनाया गया है।",
        "**समाधान:** सर्दियों में पहाड़ी दर्रे बंद होने से दूरदराज के गांव हफ्तों तक कट जाते हैं। संचय सड़क बंद होने से पहले स्टॉक वितरण, भंडारण सीमा, परिवहन समय और कमी के जोखिम का आकलन करता है।",
        "**पारंपरिक योजना से अंतर:** स्थिर स्प्रेडशीट के बजाय, संचय बंद होने से पहले के डिस्पैच को वास्तविक सर्दी की अवधि से अलग रखता है, ट्रांजिट भंडारण को आरक्षित करता है और कई शीतकालीन परिदृश्यों पर योजना की जांच करता है।",
      ],
    },
    general_resilience: {
      title: "संचय और शीतकालीन आपूर्ति लचीलापन कैसे काम करता है?",
      bullets: [
        "**1. मांग और लक्ष्य:** 5 वस्तुओं (चावल, आटा, केरोसीन, चारा, दवा) की मासिक मांग वैधानिक पात्रता और सर्कल गुणक से निकलती है, जिसे `3 माह × safety_multiplier (0.5–3.0)` से गुणा किया जाता है।",
        "**2. साप्ताहिक allocation (`allocate`):** सप्ताह 0–15 (1 सितंबर से) के दौरान मांग और access priority के अनुसार बजट बांटा जाता है, जो स्थानीय storage headroom से सीमित रहता है।",
        "**3. आइसोलेशन सिमुलेशन:** सड़क बंद होने की तारीख से पहले पहुंचे स्टॉक पर `max(1, round(duration_days / 7))` सप्ताह की खपत चलाकर shortage days और कुल लागत मापी जाती है।",
      ],
    },
    demand_estimation: {
      title: "मांग अनुमान (Demand Estimation) की गणना कैसे होती है?",
      bullets: [
        "**वैधानिक पात्रता (निश्चित):** PHH 5 किग्रा/व्यक्ति/माह, AAY 35 किग्रा/कार्ड/माह, NPNH 5 किग्रा/व्यक्ति/माह (84% चावल, 16% आटा), और केरोसीन 5 लीटर/परिवार/माह।",
        "**संशोधन योग्य मान्यताएं:** चारा 120 किग्रा/परिवार/माह × सर्कल गुणक (Changthang 3×, Nyoma 2.5×, Durbuk 2×, अन्य 1×) और दवा 15 किग्रा प्रति 1,000 जनसंख्या/माह।",
        "**योजना लक्ष्य:** `मासिक मांग (MT) × 3 माह × safety_multiplier`।",
      ],
    },
    allocation_how: {
      title: "स्टॉक आवंटन (Allocation) और प्राथमिकता कैसे तय होती है?",
      bullets: [
        "**प्राथमिकता स्कोर:** यह `(1 - access_priority) × बकाया मांग अनुपात` और `access_priority × access_weight अनुपात` का मिश्रण है।",
        "**Access weights:** Road = `1.0`, Track = `3.0`, Walk-in = `1.0 + 0.25 × walk_hours`।",
        "**3-पास पुनर्वितरण:** प्रत्येक केंद्र का साप्ताहिक आवंटन `min(बकाया मांग, storage headroom)` से सीमित होता है (जिसमें रास्ते का स्टॉक भी शामिल है)। अधिकतम 3 पास के बाद बचा बजट unspent रहता है।",
      ],
    },
    dispatch_routes_modes: {
      title: "परिवहन मोड, समय और मार्ग निर्धारण",
      bullets: [
        "**यात्रा समय:** Road = `1 सप्ताह`, Track = `1 सप्ताह`, Walk-in = `2 सप्ताह`। माल तभी पहुंचता है जब आगमन तिथि बंद होने की तिथि से पहले हो।",
        "**परिवहन लागत:** सड़क मार्ग से `12 cost units प्रति MT·km` और पैदल मार्ग पर `900 cost units प्रति MT·hour` अतिरिक्त शुल्क।",
        "**रूट क्रम:** केंद्रों को `(depot, circle)` के आधार पर समूहित कर दूरी और पैदल घंटों के क्रम में व्यवस्थित किया जाता है।",
      ],
    },
    dashboard_metrics: {
      title: "डैशबोर्ड मीट्रिक और शब्दावली",
      bullets: [
        "**MT (मीट्रिक टन):** अनाज, चारा और दवा का भार। केरोसीन kL में होता है लेकिन भंडारण और वाहन क्षमता के लिए 1:1 MT गिना जाता है।",
        "**Delivered बनाम Undelivered:** बंद होने से पहले पहुंचा स्टॉक Delivered है; Undelivered = रास्ते में फंसा (stranded) + बिना भेजा गया स्टॉक।",
        "**Shortage days:** सभी `(केंद्र, वस्तु)` जोड़ों के कमी दिनों का कुल योग।",
        "**स्थिति बैज:** **OK** (कोई कमी नहीं), **Warning** (कमी > 0 या भंडारण सीमा पार), **Critical** (दुर्गम केंद्र में कमी या ≥ 20 कमी दिन)।",
      ],
    },
  },
  mr: {
    translation_note: "Marathi",
    general_sanchay: {
      title: "संचय (Sanchay) म्हणजे काय?",
      bullets: [
        "**उद्देश:** संचय ही दुर्गम व उंच पर्वतीय भागांसाठी हिवाळी पुरवठा नियोजन आणि लॉजिस्टिक्स प्रणाली आहे, जी शासकीय अधिकारी व पुरवठा व्यवस्थापकांसाठी तयार केली आहे.",
        "**सोडवलेली समस्या:** हिवाळ्यात रस्ते व घाट बंद झाल्यानंतर अनेक गावांचा संपर्क तुटतो. संचय रस्ते बंद होण्यापूर्वी साठा वितरण, साठवणूक मर्यादा, वाहतूक वेळ आणि तुटवड्याचा धोका मोजतो.",
        "**पारंपरिक नियोजनापेक्षा वेगळेपण:** साध्या स्प्रेडशीटऐवजी संचय प्रवासातील साठ्यासाठी साठवणूक जागा राखून ठेवतो आणि अनेक हिवाळी परिस्थितींवर योजना तपासतो.",
      ],
    },
    general_resilience: {
      title: "संचय आणि हिवाळी पुरवठा सज्जता कशी काम करते?",
      bullets: [
        "**1. मागणी आणि उद्दिष्ट:** 5 वस्तूंची (तांदूळ, आटा, केरोसीन, वैरण, औषधे) मासिक मागणी शासकीय हक्क आणि सर्कल गुणकावरून काढून `3 महिने × safety_multiplier (0.5–3.0)` ने गुणली जाते.",
        "**2. साप्ताहिक allocation (`allocate`):** आठवडा 0–15 दरम्यान मागणी व access priority नुसार साप्ताहिक साठा वाटप केले जाते, ज्यावर स्थानिक storage headroom ची मर्यादा असते.",
        "**3. हिवाळी सिमुलेशन:** रस्ता बंद होण्यापूर्वी पोहोचलेल्या साठ्यावर `max(1, round(duration_days / 7))` आठवड्यांचा वापर मोजून shortage days आणि एकूण खर्च काढला जातो.",
      ],
    },
    demand_estimation: {
      title: "मागणी अंदाज (Demand Estimation) कसा मोजला जातो?",
      bullets: [
        "**शासकीय हक्क (निश्चित):** PHH 5 किग्रॅ/व्यक्ती/महिना, AAY 35 किग्रॅ/कार्ड/महिना, NPNH 5 किग्रॅ/व्यक्ती/महिना (84% तांदूळ, 16% आटा), आणि केरोसीन 5 लिटर/कुटुंब/महिना.",
        "**बदलता येणारे घटक:** वैरण 120 किग्रॅ/कुटुंब/महिना × सर्कल गुणक (Changthang 3×, Nyoma 2.5×, Durbuk 2×, इतर 1×) आणि औषधे 15 किग्रॅ प्रति 1,000 लोकसंख्या/महिना.",
        "**नियोजन उद्दिष्ट:** `मासिक मागणी (MT) × 3 महिने × safety_multiplier`.",
      ],
    },
    allocation_how: {
      title: "साठा वाटप (Allocation) आणि प्राधान्य कसे ठरते?",
      bullets: [
        "**प्राधान्य गुणांक:** `(1 - access_priority) × शिल्लक मागणी प्रमाण` आणि `access_priority × access_weight प्रमाण` यांचे मिश्रण.",
        "**Access weights:** Road = `1.0`, Track = `3.0`, Walk-in = `1.0 + 0.25 × walk_hours`.",
        "**3-फेरी वाटप:** प्रत्येक केंद्राचा साठा `min(शिल्लक मागणी, storage headroom)` इतका मर्यादित असतो (प्रवासातील साठा धरून). कमाल 3 फेऱ्यांनंतर राहिलेले बजेट unspent राहते.",
      ],
    },
    dispatch_routes_modes: {
      title: "वाहतूक माध्यमे, प्रवास वेळ आणि मार्ग क्रम",
      bullets: [
        "**प्रवास कालावधी:** Road = `1 आठवडा`, Track = `1 आठवडा`, Walk-in = `2 आठवडे`. पोहोचण्याची तारीख रस्ता बंद होण्याच्या तारखेपूर्वी असेल तरच माल पोहोचतो.",
        "**वाहतूक खर्च:** रस्ता वाहतूक `12 cost units प्रति MT·km` आणि पायी मार्ग `900 cost units प्रति MT·hour`.",
        "**मार्ग नियोजन:** केंद्रे `(depot, circle)` नुसार गटबद्ध करून अंतर व पायी तासांनुसार क्रमवारी लावली जाते.",
      ],
    },
    dashboard_metrics: {
      title: "डॅशबोर्ड घटक आणि व्याख्या",
      bullets: [
        "**MT (मेट्रिक टन):** धान्य, वैरण व औषधांचे वजन. केरोसीन kL मध्ये असले तरी साठवणूक व वाहन क्षमतेसाठी 1:1 MT धरले जाते.",
        "**Delivered विरुद्ध Undelivered:** रस्ता बंद होण्यापूर्वी पोहोचलेला साठा म्हणजे Delivered; Undelivered = मार्गात अडकलेला + न पाठवलेला साठा.",
        "**Shortage days:** प्रत्येक `(केंद्र, वस्तू)` जोडीतील तुटवड्याच्या दिवसांची एकूण बेरीज.",
        "**स्थिती दर्शक:** **OK** (तुटवडा नाही), **Warning** (तुटवडा > 0 किंवा साठवणूक मर्यादा ओलांडली), **Critical** (दुर्गम केंद्रात तुटवडा किंवा ≥ 20 तुटवडा दिवस).",
      ],
    },
  },
};
