/**
 * Extracts structured domain entities from user queries:
 * - centres (by centre_id like centre-0004, numeric shorthand like "centre 4", or name)
 * - circles (Zanskar, Changthang, Nyoma, Khaltsi, Nubra, Durbuk)
 * - commodities (rice, atta, kerosene, fodder, medicine)
 * - access classes (road, track, walk_in)
 * - weeks (W0..W15 / week 5)
 * - hypothetical parameter deltas (+20%, decrease by 25%, add 5 trucks, priority to medicine)
 */

const COMMODITIES = ["rice", "atta", "kerosene", "fodder", "medicine"];
const CIRCLES = ["zanskar", "changthang", "nyoma", "khaltsi", "nubra", "durbuk"];

export function extractEntities(rawText, normalizedText, liveContext = {}) {
  const lower = String(rawText || "").toLowerCase();
  const norm = String(normalizedText || "").toLowerCase();
  const combined = `${lower} ${norm}`;

  const centresList = liveContext.centres || [];
  let matchedCentre = null;

  // 1. Exact centre_id match e.g. centre-0012
  const idMatch = combined.match(/centre[-_\s]?(\d{1,4})/i);
  if (idMatch) {
    const padded = `centre-${String(Number(idMatch[1])).padStart(4, "0")}`;
    matchedCentre =
      centresList.find((c) => c.centre_id.toLowerCase() === padded) ||
      centresList.find((c) => c.name.toLowerCase().includes(String(Number(idMatch[1]))));
  }

  // 2. Lettered reference e.g. "Centre A" or "Invented centre 5"
  if (!matchedCentre) {
    for (const c of centresList) {
      if (
        combined.includes(c.centre_id.toLowerCase()) ||
        combined.includes(c.name.toLowerCase())
      ) {
        matchedCentre = c;
        break;
      }
    }
  }
  const genericCentreLetter = !matchedCentre ? combined.match(/\bcentre\s+([a-z])\b/i)?.[1] : null;

  // 3. Circle match
  const matchedCircle = CIRCLES.find((circ) => combined.includes(circ)) || null;

  // 4. Commodities
  const matchedCommodities = COMMODITIES.filter((comm) => combined.includes(comm));

  // 5. Access class
  let matchedAccess = null;
  if (combined.includes("walk_in") || combined.includes("walk in") || combined.includes("पैदल")) {
    matchedAccess = "walk_in";
  } else if (combined.includes("track") || combined.includes("ट्रैक")) {
    matchedAccess = "track";
  } else if (combined.includes("road") || combined.includes("सड़क") || combined.includes("रस्ता")) {
    matchedAccess = "road";
  }

  // 6. Week number (0-15)
  const weekMatch = combined.match(/\b(?:week|wk|w|सप्ताह|आठवडा)\s*[-:#]?\s*(\d{1,2})\b/i);
  const matchedWeek = weekMatch ? Number(weekMatch[1]) : null;

  // 7. Numeric percentages / counts for what-if
  const pctMatch = combined.match(/(\d+(?:\.\d+)?)\s*%/);
  const pctValue = pctMatch ? Number(pctMatch[1]) : null;

  const numMatch = combined.match(/(?:\b(?:by|to|with|add|plus|\+)\s*(\d+(?:\.\d+)?)\b|\b(\d+(?:\.\d+)?)\s*(?:truck|trucks|vehicle|vehicles|mt|ट्रक|वाहन))/i);
  const countDelta = numMatch ? Number(numMatch[1] || numMatch[2]) : null;

  const isIncrease =
    /\b(increase|more|add|higher|boost|raise|expand|double|grow|up|बढ़ा|अधिक|जास्त|वाढ)\b/i.test(combined);
  const isDecrease =
    /\b(decrease|reduce|less|lower|cut|drop|half|down|कम|घटा|कमी)\b/i.test(combined);

  return {
    centre: matchedCentre
      ? { centre_id: matchedCentre.centre_id, name: matchedCentre.name }
      : null,
    genericCentreLabel: genericCentreLetter ? `Centre ${genericCentreLetter.toUpperCase()}` : null,
    circle: matchedCircle ? matchedCircle.charAt(0).toUpperCase() + matchedCircle.slice(1) : null,
    commodities: matchedCommodities,
    accessClass: matchedAccess,
    week: matchedWeek !== null && matchedWeek >= 0 && matchedWeek <= 15 ? matchedWeek : null,
    pctValue,
    countDelta,
    direction: isIncrease ? "increase" : isDecrease ? "decrease" : null,
  };
}
