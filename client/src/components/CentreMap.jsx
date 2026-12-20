import L from "leaflet";
import { MarkerClusterGroup } from "leaflet.markercluster";
import { useEffect, useMemo, useRef, useState } from "react";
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
        radius: v.access_class === "walk_in" ? 7.5 : v.access_class === "track" ? 6.5 : 5.5,
        color: palette.stroke,
        fillColor: palette.fill,
        fillOpacity: 0.9,
        weight: 1.5,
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

    const cluster = new MarkerClusterGroup({
      maxClusterRadius: 34,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      iconCreateFunction(c) {
        return L.divIcon({
          html: `<div style="width:28px;height:28px;border-radius:50%;background:#0C2230;color:#fff;border:2px solid #B89560;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,0.28);">${c.getChildCount()}</div>`,
          className: "sanchay-cluster-icon",
          iconSize: L.point(28, 28),
        });
      },
    });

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
      cluster.addLayer(marker);
    }

    map.addLayer(cluster);
    hubClusterRef.current = cluster;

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
            <option value="all">Region: All Ladakh</option>
            <option value="Leh">Leh District</option>
            <option value="Kargil">Kargil District</option>
          </select>

          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            aria-label="Filter map by risk"
            className="h-8 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5 text-xs font-medium text-[#0C2230]"
          >
            <option value="all">Risk: All statuses</option>
            <option value="ok">No projected shortage</option>
            <option value="warning">Constrained allocation / storage</option>
            <option value="critical">Critical risk</option>
          </select>

          <select
            value={commodityFilter}
            onChange={(e) => setCommodityFilter(e.target.value)}
            aria-label="Filter map by commodity"
            className="h-8 rounded-[8px] border border-[#0C2230]/18 bg-white px-2.5 text-xs font-medium text-[#0C2230]"
          >
            <option value="all">Commodity: All</option>
            <option value="medicine">Medicine</option>
            <option value="rice">Rice</option>
            <option value="atta">Atta</option>
            <option value="kerosene">Kerosene</option>
            <option value="fodder">Fodder</option>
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
            <span>Supply Hubs ({filteredHubs.length})</span>
          </label>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border border-[#0C2230]/15 bg-[#F4F1E9]/60 cursor-pointer">
            <input
              type="checkbox"
              checked={showRoutes}
              onChange={(e) => setShowRoutes(e.target.checked)}
              className="accent-[#0C2230]"
            />
            <span>Corridors</span>
          </label>
          <button
            type="button"
            onClick={() => setFitTrigger((v) => v + 1)}
            className="px-2.5 py-1 rounded-[6px] border border-[#0C2230]/18 bg-white text-[#0C2230] font-medium hover:bg-[#F4F1E9] cursor-pointer"
          >
            Fit Ladakh
          </button>
        </div>
      </div>

      {/* Map */}
      <div className="relative z-0 h-[400px] w-full rounded-[10px] overflow-hidden border border-[#0C2230]/15">
        <MapContainer center={[34.0, 77.3]} zoom={7} preferCanvas={true} scrollWheelZoom={true} className="h-full w-full">
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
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
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-[#648A75]" />
            No projected shortage
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-[#C49A5A]" />
            Constrained allocation / storage
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-[#B76D59]" />
            Critical risk
          </span>
          {showHubs ? (
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="w-2.5 h-2.5 rotate-45 bg-[#EAB308] border border-[#0C2230]/40" />
              Leh–Kargil hubs &amp; depots
            </span>
          ) : null}
        </div>
        <span>Showing {filteredVillages.length} of {centres.length} centres · Click any marker for details</span>
      </div>
    </div>
  );
}
