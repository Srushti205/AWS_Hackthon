import L from "leaflet";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MapContainer, TileLayer, useMap } from "react-leaflet";
import { LEH_KARGIL_SUPPLY_HUBS, SUPPLY_CATEGORIES } from "../data/supplyHubs";

const CIRCLE_REGION = {
  Zanskar: "Kargil",
  Khaltsi: "Leh",
  Nubra: "Leh",
  Changthang: "Leh",
  Nyoma: "Leh",
  Durbuk: "Leh",
};

const CIRCLE_ANCHORS = {
  Zanskar: [33.49, 76.84],
  Changthang: [33.58, 78.42],
  Nyoma: [33.21, 78.65],
  Khaltsi: [34.32, 76.88],
  Nubra: [34.62, 77.56],
  Durbuk: [34.11, 78.14],
};

const REGIONAL_DEPOT_ANCHORS = {
  Leh: [34.1526, 77.5771],
  Kargil: [34.5539, 76.1349],
};

const RISK_COLORS = {
  ok: { fill: "#648A75", stroke: "#3E5F4C" },
  warning: { fill: "#C49A5A", stroke: "#8A662E" },
  critical: { fill: "#B76D59", stroke: "#7E3C2B" },
};

function resolveVillagePositions(centres) {
  if (!centres.length) return [];
  const coordSet = new Set(centres.map((c) => `${c.lat},${c.lon}`));
  const allIdentical = coordSet.size === 1;
  const counters = {};

  return centres.map((c) => {
    let lat = Number(c.lat || 34.0);
    let lon = Number(c.lon || 77.0);
    if (allIdentical) {
      const anchor = CIRCLE_ANCHORS[c.circle] || [lat, lon];
      const count = counters[c.circle] || 0;
      counters[c.circle] = count + 1;
      const angle = count * 2.39996;
      const radius = 0.045 + 0.028 * Math.sqrt(count);
      lat = anchor[0] + radius * Math.sin(angle) * 0.72;
      lon = anchor[1] + radius * Math.cos(angle);
    }
    return {
      ...c,
      region:
        c.district === "Leh" || c.district === "Kargil"
          ? c.district
          : CIRCLE_REGION[c.circle] || "Leh",
      displayLat: lat,
      displayLon: lon,
    };
  });
}

function getEffectiveRiskForCommodity(village, commodityFilter) {
  if (commodityFilter === "all" || !village.commodities?.[commodityFilter]) {
    return village.status;
  }
  const cData = village.commodities[commodityFilter];
  if (cData.shortage_days > 0) {
    return village.access_weight > 1 || cData.shortage_days >= 10 ? "critical" : "warning";
  }
  return village.storage_constrained ? "warning" : "ok";
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildHubPopupHtml(hub) {
  const catStyle = SUPPLY_CATEGORIES[hub.category] || SUPPLY_CATEGORIES.commercial;
  return `
    <div style="min-width:220px;max-width:280px;font-family:Inter,sans-serif;font-size:12px;color:#0C2230;line-height:1.45;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
        <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${catStyle.color};border:1.5px solid ${catStyle.stroke};"></span>
        <span style="font-size:11px;font-weight:600;color:#173C48;">${escapeHtml(catStyle.defaultLabel)}</span>
      </div>
      <div style="font-weight:700;font-size:13px;color:#0C2230;margin-bottom:4px;">${escapeHtml(hub.name)}</div>
      <div style="font-size:11px;color:#173C48;margin-bottom:4px;">${escapeHtml(hub.precisionLabel)}</div>
      <div style="border-top:1px solid #0C223020;padding-top:5px;">
        <div><strong>Town:</strong> ${escapeHtml(hub.town)}</div>
        <div><strong>Role:</strong> ${escapeHtml(hub.role)}</div>
        <div><strong>Contact:</strong> ${escapeHtml(hub.contact)}</div>
      </div>
    </div>
  `;
}

// Balanced key Ladakh place labels (prevents crowding while giving clear geography)
const LADAKH_PLACE_LABELS = [
  { name: "LEH", lat: 34.1526, lon: 77.5771, major: true },
  { name: "KARGIL", lat: 34.5539, lon: 76.1349, major: true },
  { name: "Dras", lat: 34.4267, lon: 75.7606, major: false },
  { name: "Sankoo", lat: 34.2877, lon: 75.9598, major: false },
  { name: "Padum (Zanskar)", lat: 33.4675, lon: 76.8789, major: false },
  { name: "Khaltsi", lat: 34.3193, lon: 76.8768, major: false },
  { name: "Diskit (Nubra)", lat: 34.5446, lon: 77.5567, major: false },
  { name: "Turtuk", lat: 34.8469, lon: 76.8276, major: false },
  { name: "Tangtse (Durbuk)", lat: 34.0419, lon: 78.1889, major: false },
  { name: "Pangong / Chushul", lat: 33.5979, lon: 78.6512, major: false },
  { name: "Nyoma", lat: 33.2044, lon: 78.6515, major: false },
  { name: "Korzok", lat: 32.9693, lon: 78.2636, major: false },
  { name: "Hanle", lat: 32.7794, lon: 78.9642, major: false },
];

// Continuous rainbow color LUT matching classic spatial heatmap (blue -> cyan -> green -> yellow -> orange -> red)
function buildRainbowLut() {
  const lut = new Uint8ClampedArray(256 * 4);
  const stops = [
    { pos: 0.0, r: 65, g: 55, b: 190, a: 0 },
    { pos: 0.14, r: 68, g: 82, b: 220, a: 105 },
    { pos: 0.30, r: 45, g: 185, b: 220, a: 145 },
    { pos: 0.48, r: 48, g: 200, b: 85, a: 175 },
    { pos: 0.66, r: 235, g: 220, b: 48, a: 200 },
    { pos: 0.82, r: 245, g: 135, b: 38, a: 215 },
    { pos: 1.0, r: 225, g: 45, b: 45, a: 230 },
  ];
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let j = 0; j < stops.length - 1; j++) {
      if (t >= stops[j].pos && t <= stops[j + 1].pos) {
        s0 = stops[j];
        s1 = stops[j + 1];
        break;
      }
    }
    const local = s1.pos === s0.pos ? 0 : (t - s0.pos) / (s1.pos - s0.pos);
    lut[i * 4] = Math.round(s0.r + (s1.r - s0.r) * local);
    lut[i * 4 + 1] = Math.round(s0.g + (s1.g - s0.g) * local);
    lut[i * 4 + 2] = Math.round(s0.b + (s1.b - s0.b) * local);
    lut[i * 4 + 3] = Math.round(s0.a + (s1.a - s0.a) * local);
  }
  return lut;
}

const RAINBOW_LUT = buildRainbowLut();

function SmoothHeatmapLayer({ villages, commodityFilter }) {
  const map = useMap();
  const canvasRef = useRef(null);

  useEffect(() => {
    const pane = map.getPane("overlayPane");
    let canvas = canvasRef.current;
    if (!canvas) {
      canvas = L.DomUtil.create("canvas", "leaflet-zoom-animated sanchay-kde-heatmap");
      canvas.style.pointerEvents = "none";
      canvas.style.zIndex = "320";
      pane.appendChild(canvas);
      canvasRef.current = canvas;
    }

    function draw() {
      const size = map.getSize();
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topLeft);
      canvas.width = size.x;
      canvas.height = size.y;
      const ctx = canvas.getContext("2d");
      if (!ctx || size.x <= 0 || size.y <= 0) return;
      ctx.clearRect(0, 0, size.x, size.y);
      if (!villages.length) return;

      // Render smooth grayscale Gaussian intensity onto an offscreen canvas (scaled down for crisp speed)
      const scale = 0.5;
      const w = Math.max(1, Math.floor(size.x * scale));
      const h = Math.max(1, Math.floor(size.y * scale));
      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      const octx = off.getContext("2d", { willReadFrequently: true });

      const radius = Math.max(18, Math.min(46, Math.round((map.getZoom() - 4) * 8) * scale));
      for (const v of villages) {
        const pt = map.latLngToContainerPoint([v.displayLat, v.displayLon]);
        const x = pt.x * scale;
        const y = pt.y * scale;
        if (x < -radius || y < -radius || x > w + radius || y > h + radius) continue;

        const risk = getEffectiveRiskForCommodity(v, commodityFilter);
        const weight = risk === "critical" ? 0.52 : risk === "warning" ? 0.30 : 0.14;
        const grad = octx.createRadialGradient(x, y, 0, x, y, radius);
        grad.addColorStop(0, `rgba(0,0,0,${weight})`);
        grad.addColorStop(0.5, `rgba(0,0,0,${weight * 0.48})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        octx.fillStyle = grad;
        octx.beginPath();
        octx.arc(x, y, radius, 0, Math.PI * 2);
        octx.fill();
      }

      const img = octx.getImageData(0, 0, w, h);
      const data = img.data;
      let maxA = 1;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > maxA) maxA = data[i];
      }
      // Normalize so both sparse and dense regions display clear full-spectrum contours
      const normDiv = Math.max(115, Math.min(255, maxA));
      for (let i = 0; i < data.length; i += 4) {
        const raw = data[i + 3];
        if (raw <= 2) {
          data[i + 3] = 0;
          continue;
        }
        const idx = Math.min(255, Math.floor(Math.pow(raw / normDiv, 0.85) * 255));
        data[i] = RAINBOW_LUT[idx * 4];
        data[i + 1] = RAINBOW_LUT[idx * 4 + 1];
        data[i + 2] = RAINBOW_LUT[idx * 4 + 2];
        data[i + 3] = RAINBOW_LUT[idx * 4 + 3];
      }
      octx.putImageData(img, 0, 0);

      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.84;
      ctx.drawImage(off, 0, 0, size.x, size.y);
      ctx.globalAlpha = 1;
    }

    draw();
    map.on("moveend zoomend resize", draw);
    return () => {
      map.off("moveend zoomend resize", draw);
    };
  }, [map, villages, commodityFilter]);

  useEffect(() => {
    return () => {
      if (canvasRef.current && canvasRef.current.parentNode) {
        canvasRef.current.parentNode.removeChild(canvasRef.current);
        canvasRef.current = null;
      }
    };
  }, []);

  return null;
}

function MapLayers({
  villages,
  hubs,
  showHubs,
  showRoutes,
  commodityFilter,
  onSelectVillage,
  fitTrigger,
}) {
  const map = useMap();
  const villageLayerRef = useRef(null);
  const hubClusterRef = useRef(null);
  const routeLayerRef = useRef(null);
  const labelLayerRef = useRef(null);

  // Clean non-crowded geographic place labels
  useEffect(() => {
    if (labelLayerRef.current) {
      map.removeLayer(labelLayerRef.current);
      labelLayerRef.current = null;
    }
    const group = L.layerGroup();
    for (const p of LADAKH_PLACE_LABELS) {
      const icon = L.divIcon({
        className: "sanchay-place-label",
        html: `<div style="display:flex;align-items:center;gap:4px;white-space:nowrap;transform:translate(-4px,-50%);pointer-events:none;">
          <span style="width:${p.major ? 6 : 4}px;height:${p.major ? 6 : 4}px;border-radius:50%;background:#111827;border:1px solid #ffffff;box-shadow:0 1px 2px rgba(0,0,0,0.35);display:inline-block;"></span>
          <span style="font-family:Inter,sans-serif;font-size:${p.major ? 12 : 10.5}px;font-weight:${p.major ? 800 : 600};color:#111827;letter-spacing:${p.major ? "0.04em" : "0.01em"};text-shadow:-1px -1px 0 #fff,1px -1px 0 #fff,-1px 1px 0 #fff,1px 1px 0 #fff,0 0 4px rgba(255,255,255,0.95);">${escapeHtml(p.name)}</span>
        </div>`,
        iconSize: [0, 0],
      });
      group.addLayer(L.marker([p.lat, p.lon], { icon, interactive: false, keyboard: false, zIndexOffset: 600 }));
    }
    map.addLayer(group);
    labelLayerRef.current = group;

    return () => {
      if (labelLayerRef.current) {
        map.removeLayer(labelLayerRef.current);
        labelLayerRef.current = null;
      }
    };
  }, [map]);

  // Access routes (corridors from Leh/Kargil regional hubs to circle anchors)
  useEffect(() => {
    if (routeLayerRef.current) {
      map.removeLayer(routeLayerRef.current);
      routeLayerRef.current = null;
    }
    if (!showRoutes || !villages.length) return;

    const group = L.layerGroup();
    const seenCircles = new Set();
    for (const v of villages) {
      if (seenCircles.has(v.circle)) continue;
      seenCircles.add(v.circle);
      const hubCoord = REGIONAL_DEPOT_ANCHORS[v.region] || REGIONAL_DEPOT_ANCHORS.Leh;
      const circleAnchor = CIRCLE_ANCHORS[v.circle];
      if (circleAnchor) {
        const line = L.polyline([hubCoord, circleAnchor], {
          color: "#173C48",
          weight: 2,
          opacity: 0.45,
          dashArray: "5 6",
        });
        line.bindTooltip(`${v.region} supply corridor → ${v.circle}`);
        group.addLayer(line);
      }
    }
    map.addLayer(group);
    routeLayerRef.current = group;

    return () => {
      if (routeLayerRef.current) {
        map.removeLayer(routeLayerRef.current);
        routeLayerRef.current = null;
      }
    };
  }, [map, villages, showRoutes]);

  // Village markers (interactive click opens RightDetailDrawer)
  useEffect(() => {
    if (villageLayerRef.current) {
      map.removeLayer(villageLayerRef.current);
      villageLayerRef.current = null;
    }
    const group = L.layerGroup();
    for (const v of villages) {
      const risk = getEffectiveRiskForCommodity(v, commodityFilter);
      const palette = RISK_COLORS[risk] || RISK_COLORS.ok;
      const marker = L.circleMarker([v.displayLat, v.displayLon], {
        radius: 3.5,
        color: "rgba(255,255,255,0.7)",
        fillColor: palette.fill,
        fillOpacity: 0.45,
        weight: 0.6,
      });

      const cMetric = commodityFilter !== "all" ? v.commodities?.[commodityFilter] : null;
      const tooltipHtml = cMetric
        ? `<strong>${escapeHtml(v.name)}</strong> (${escapeHtml(v.circle)})<br/>${escapeHtml(commodityFilter)}: ${cMetric.delivered_mt} / ${cMetric.target_mt} MT · ${cMetric.shortage_days} short days`
        : `<strong>${escapeHtml(v.name)}</strong> (${escapeHtml(v.circle)})<br/>Target: ${v.planned_target_mt} MT · Delivered: ${v.delivered_mt} MT · Short: ${v.shortage_days} d`;

      marker.bindTooltip(tooltipHtml, { direction: "top", offset: [0, -6] });
      marker.on("click", () => onSelectVillage?.(v));
      group.addLayer(marker);
    }
    map.addLayer(group);
    villageLayerRef.current = group;

    return () => {
      if (villageLayerRef.current) {
        map.removeLayer(villageLayerRef.current);
        villageLayerRef.current = null;
      }
    };
  }, [map, villages, commodityFilter, onSelectVillage]);

  // Supply hubs & depots (clustered so Leh/Kargil pins don't overlap)
  useEffect(() => {
    if (hubClusterRef.current) {
      map.removeLayer(hubClusterRef.current);
      hubClusterRef.current = null;
    }
    if (!showHubs) return;

    const hubLayer = L.layerGroup();

    for (const hub of hubs) {
      const style = SUPPLY_CATEGORIES[hub.category] || SUPPLY_CATEGORIES.commercial;
      const icon = L.divIcon({
        html: `<div style="width:15px;height:15px;border-radius:3px;transform:rotate(45deg);background:${style.color};border:2px solid #fff;box-shadow:0 0 0 1px ${style.stroke}, 0 2px 4px rgba(0,0,0,0.28);"></div>`,
        className: "sanchay-hub-pin",
        iconSize: L.point(15, 15),
        iconAnchor: L.point(7, 7),
      });
      const marker = L.marker([hub.lat, hub.lon], { icon });
      marker.bindTooltip(`${hub.name} (${hub.town})`, { direction: "top" });
      marker.bindPopup(buildHubPopupHtml(hub), { maxWidth: 300 });
      hubLayer.addLayer(marker);
    }

    map.addLayer(hubLayer);
    hubClusterRef.current = hubLayer;

    return () => {
      if (hubClusterRef.current) {
        map.removeLayer(hubClusterRef.current);
        hubClusterRef.current = null;
      }
    };
  }, [map, hubs, showHubs]);

  // Fit bounds to visible Ladakh points
  useEffect(() => {
    const pts = [
      ...villages.map((v) => [v.displayLat, v.displayLon]),
      ...(showHubs ? hubs.map((h) => [h.lat, h.lon]) : []),
    ];
    if (!pts.length) return;
    map.fitBounds(L.latLngBounds(pts), { padding: [32, 32], maxZoom: 10 });
  }, [map, villages, hubs, showHubs, fitTrigger]);

  return null;
}

export function CentreMap({ centres = [], onSelectVillage }) {
  const { t } = useTranslation();
  const [regionFilter, setRegionFilter] = useState("all");
  const [riskFilter, setRiskFilter] = useState("all");
  const [commodityFilter, setCommodityFilter] = useState("all");
  const [showHubs, setShowHubs] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);

  const positioned = useMemo(() => resolveVillagePositions(centres), [centres]);

  const filteredVillages = useMemo(() => {
    return positioned.filter((v) => {
      if (regionFilter !== "all" && v.region !== regionFilter) return false;
      const risk = getEffectiveRiskForCommodity(v, commodityFilter);
      if (riskFilter !== "all" && risk !== riskFilter) return false;
      return true;
    });
  }, [positioned, regionFilter, riskFilter, commodityFilter]);

  const filteredHubs = useMemo(() => {
    if (regionFilter === "all") return LEH_KARGIL_SUPPLY_HUBS;
    return LEH_KARGIL_SUPPLY_HUBS.filter((h) => h.town === regionFilter);
  }, [regionFilter]);

  return (
    <div className="space-y-3">
      {/* Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value)}
            aria-label="Filter map by region"
            className="h-8 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5 text-xs font-medium text-[#0C2230]"
          >
            <option value="all">{t("map.allRegions")}</option>
            <option value="Leh">Leh</option>
            <option value="Kargil">Kargil</option>
          </select>

          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            aria-label="Filter map by risk"
            className="h-8 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5 text-xs font-medium text-[#0C2230]"
          >
            <option value="all">{t("map.allRisk")}</option>
            <option value="ok">{t("map.riskOk")}</option>
            <option value="warning">{t("map.riskWarning")}</option>
            <option value="critical">{t("map.riskCritical")}</option>
          </select>

          <select
            value={commodityFilter}
            onChange={(e) => setCommodityFilter(e.target.value)}
            aria-label="Filter map by commodity"
            className="h-8 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5 text-xs font-medium text-[#0C2230]"
          >
            <option value="all">{t("common.allCommodities")}</option>
            <option value="medicine">{t("common.comm.medicine")}</option>
            <option value="rice">{t("common.comm.rice")}</option>
            <option value="atta">{t("common.comm.atta")}</option>
            <option value="kerosene">{t("common.comm.kerosene")}</option>
            <option value="fodder">{t("common.comm.fodder")}</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border border-[#0C2230]/15 bg-[#F4F1E9]/60 cursor-pointer">
            <input
              type="checkbox"
              checked={showHubs}
              onChange={(e) => setShowHubs(e.target.checked)}
              className="accent-[#0C2230]"
            />
            <span>{t("map.supplyHubs")} ({filteredHubs.length})</span>
          </label>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border border-[#0C2230]/15 bg-[#F4F1E9]/60 cursor-pointer">
            <input
              type="checkbox"
              checked={showRoutes}
              onChange={(e) => setShowRoutes(e.target.checked)}
              className="accent-[#0C2230]"
            />
            <span>{t("map.routes")}</span>
          </label>
          <button
            type="button"
            onClick={() => setFitTrigger((v) => v + 1)}
            className="px-2.5 py-1 rounded-[6px] border border-[#0C2230]/18 bg-white text-[#0C2230] font-medium hover:bg-[#F4F1E9] cursor-pointer"
          >
            {t("map.fitRegion")}
          </button>
        </div>
      </div>

      {/* Map */}
      <div className="relative z-0 h-[400px] w-full rounded-[10px] overflow-hidden border border-[#0C2230]/15">
        <MapContainer center={[34.0, 77.3]} zoom={7} preferCanvas={true} scrollWheelZoom={true} attributionControl={false} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <SmoothHeatmapLayer villages={filteredVillages} commodityFilter={commodityFilter} />
          <MapLayers
            villages={filteredVillages}
            hubs={filteredHubs}
            showHubs={showHubs}
            showRoutes={showRoutes}
            commodityFilter={commodityFilter}
            onSelectVillage={onSelectVillage}
            fitTrigger={fitTrigger}
          />
        </MapContainer>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#173C48]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-2 font-medium">
            <span>{t("map.heatScale", { defaultValue: "Risk heatmap:" })}</span>
            <span
              className="inline-block w-32 h-2.5 rounded-full border border-[#0C2230]/15"
              style={{
                background: "linear-gradient(90deg, #4452dc 0%, #2db9dc 24%, #30c855 48%, #ebdc30 68%, #f58726 84%, #e12d2d 100%)",
              }}
            />
            <span>Low → Moderate → High</span>
          </span>
          {showHubs ? (
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="w-2.5 h-2.5 rotate-45 bg-[#EAB308] border border-[#0C2230]/40" />
              {t("map.legend.hubs")}
            </span>
          ) : null}
        </div>
        <span>{t("common.showing")} {filteredVillages.length} {t("common.of")} {centres.length}</span>
      </div>
    </div>
  );
}
