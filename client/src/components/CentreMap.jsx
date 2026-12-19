import L from "leaflet";
import { MarkerClusterGroup } from "leaflet.markercluster";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MapContainer, TileLayer, useMap } from "react-leaflet";
import { LEH_KARGIL_SUPPLY_HUBS, SUPPLY_CATEGORIES } from "../data/supplyHubs";

const SIM_CIRCLE_ANCHORS = {
  Zanskar: [33.49, 76.84],
  Changthang: [33.58, 78.42],
  Nyoma: [33.21, 78.65],
  Khaltsi: [34.32, 76.88],
  Nubra: [34.62, 77.56],
  Durbuk: [34.11, 78.14],
};

function resolveSimulatedPositions(centres) {
  if (!centres.length) return [];
  const coordSet = new Set(centres.map((c) => `${c.lat},${c.lon}`));
  const allIdentical = coordSet.size === 1;
  const circleCounters = {};
  return centres.map((c) => {
    let lat = Number(c.lat || 34.0);
    let lon = Number(c.lon || 77.0);
    if (allIdentical) {
      const anchor = SIM_CIRCLE_ANCHORS[c.circle] || [lat, lon];
      const count = circleCounters[c.circle] || 0;
      circleCounters[c.circle] = count + 1;
      const angle = count * 2.39996;
      const radius = 0.035 + 0.025 * Math.sqrt(count);
      lat = anchor[0] + radius * Math.sin(angle) * 0.7;
      lon = anchor[1] + radius * Math.cos(angle);
    }
    return { ...c, displayLat: lat, displayLon: lon };
  });
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildHubPopupHtml(hub, catLabel) {
  const catStyle = SUPPLY_CATEGORIES[hub.category] || SUPPLY_CATEGORIES.commercial;
  const precisionColor =
    hub.precision === "verified_pin"
      ? "#287A58"
      : hub.precision === "verified_locality"
      ? "#2E6659"
      : "#C18B52";

  return `
    <div style="min-width:230px;max-width:290px;font-family:Inter,sans-serif;font-size:12px;color:#1F302C;line-height:1.45;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
        <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${catStyle.color};border:1.5px solid ${catStyle.stroke};flex-shrink:0;"></span>
        <span style="font-size:11px;font-weight:600;color:#5B6D68;">${escapeHtml(catLabel)}</span>
      </div>
      <div style="font-weight:700;font-size:13px;color:#1B433B;margin-bottom:4px;">${escapeHtml(hub.name)}</div>
      <div style="display:inline-block;padding:2px 6px;border-radius:4px;font-size:10px;font-weight:600;color:${precisionColor};background:${precisionColor}18;border:1px solid ${precisionColor}40;margin-bottom:6px;">
        ${escapeHtml(hub.precisionLabel)}
      </div>
      <div style="border-top:1px solid #DCE5E2;padding-top:6px;space-y:4px;">
        <div><strong>Town:</strong> ${escapeHtml(hub.town)} (${hub.lat.toFixed(4)}°N, ${hub.lon.toFixed(4)}°E)</div>
        <div style="margin-top:3px;"><strong>Address:</strong> ${escapeHtml(hub.address)}</div>
        <div style="margin-top:3px;"><strong>Role:</strong> ${escapeHtml(hub.role)}</div>
        <div style="margin-top:3px;"><strong>Contact:</strong> ${escapeHtml(hub.contact)}</div>
        ${hub.email ? `<div style="margin-top:2px;"><strong>Email:</strong> ${escapeHtml(hub.email)}</div>` : ""}
        ${
          hub.verificationNote
            ? `<div style="margin-top:5px;padding:4px 6px;border-radius:4px;background:#C18B5218;border-left:3px solid #C18B52;font-size:11px;color:#6E471E;">${escapeHtml(hub.verificationNote)}</div>`
            : ""
        }
      </div>
    </div>
  `;
}

function buildSimPopupHtml(c) {
  const statusColor = c.status === "critical" ? "#B54747" : c.status === "warning" ? "#C18B52" : "#287A58";
  return `
    <div style="min-width:200px;font-family:Inter,sans-serif;font-size:12px;color:#1F302C;line-height:1.45;">
      <div style="font-size:10px;font-weight:600;color:#5B6D68;text-transform:uppercase;">Simulated Distribution Centre</div>
      <div style="font-weight:700;font-size:13px;color:#1B433B;margin:2px 0 4px;">${escapeHtml(c.name)} (${escapeHtml(c.centre_id)})</div>
      <div style="color:#5B6D68;font-size:11px;margin-bottom:5px;">${escapeHtml(c.circle)} · ${escapeHtml(c.access_class.replace("_", "-"))} (wt ${c.access_weight})</div>
      <div style="border-top:1px solid #DCE5E2;padding-top:5px;">
        <div><strong>Delivered / Target:</strong> ${c.delivered_mt} / ${c.planned_target_mt} MT</div>
        <div><strong>Shortage days:</strong> <span style="color:${statusColor};font-weight:600;">${c.shortage_days}</span></div>
      </div>
    </div>
  `;
}

function ClusteredMarkersLayer({ hubs, simulatedCentres, showSimulated, categoryLabels, fitTrigger }) {
  const map = useMap();
  const hubClusterRef = useRef(null);
  const simLayerRef = useRef(null);

  useEffect(() => {
    if (hubClusterRef.current) {
      map.removeLayer(hubClusterRef.current);
      hubClusterRef.current = null;
    }

    const cluster = new MarkerClusterGroup({
      maxClusterRadius: 38,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      zoomToBoundsOnClick: true,
      iconCreateFunction(c) {
        const count = c.getChildCount();
        return L.divIcon({
          html: `<div style="width:32px;height:32px;border-radius:50%;background:#1B433B;color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,0.28);">${count}</div>`,
          className: "sanchay-cluster-icon",
          iconSize: L.point(32, 32),
        });
      },
    });

    for (const hub of hubs) {
      const style = SUPPLY_CATEGORIES[hub.category] || SUPPLY_CATEGORIES.commercial;
      const icon = L.divIcon({
        html: `<div style="width:18px;height:18px;border-radius:50%;background:${style.color};border:2.5px solid #FFFFFF;box-shadow:0 0 0 1.5px ${style.stroke}, 0 2px 5px rgba(0,0,0,0.28);"></div>`,
        className: "sanchay-hub-pin",
        iconSize: L.point(18, 18),
        iconAnchor: L.point(9, 9),
      });

      const marker = L.marker([hub.lat, hub.lon], { icon });
      marker.bindTooltip(`${hub.name} (${hub.town})`, { direction: "top", offset: [0, -8] });
      marker.bindPopup(buildHubPopupHtml(hub, categoryLabels[hub.category] || style.defaultLabel), {
        maxWidth: 310,
      });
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
  }, [map, hubs, categoryLabels]);

  useEffect(() => {
    if (simLayerRef.current) {
      map.removeLayer(simLayerRef.current);
      simLayerRef.current = null;
    }
    if (!showSimulated || !simulatedCentres.length) return;

    const simCluster = new MarkerClusterGroup({
      maxClusterRadius: 42,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      iconCreateFunction(c) {
        return L.divIcon({
          html: `<div style="width:26px;height:26px;border-radius:50%;background:#3E6F64;color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:11px;">${c.getChildCount()}</div>`,
          className: "sanchay-sim-cluster",
          iconSize: L.point(26, 26),
        });
      },
    });

    for (const c of simulatedCentres) {
      const fill = c.status === "critical" ? "#B54747" : c.status === "warning" ? "#C18B52" : "#287A58";
      const marker = L.circleMarker([c.displayLat, c.displayLon], {
        radius: 5.5,
        color: "#1B433B",
        fillColor: fill,
        fillOpacity: 0.75,
        weight: 1.2,
      });
      marker.bindTooltip(`${c.name} (Simulated · ${c.circle})`, { direction: "top" });
      marker.bindPopup(buildSimPopupHtml(c));
      simCluster.addLayer(marker);
    }

    map.addLayer(simCluster);
    simLayerRef.current = simCluster;

    return () => {
      if (simLayerRef.current) {
        map.removeLayer(simLayerRef.current);
        simLayerRef.current = null;
      }
    };
  }, [map, simulatedCentres, showSimulated]);

  // Fit bounds to Leh-Kargil supply hubs
  useEffect(() => {
    const targetPts = hubs.length ? hubs.map((h) => [h.lat, h.lon]) : LEH_KARGIL_SUPPLY_HUBS.map((h) => [h.lat, h.lon]);
    const bounds = L.latLngBounds(targetPts);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 11 });
  }, [map, hubs, fitTrigger]);

  return null;
}

export function CentreMap({ centres = [] }) {
  const { t } = useTranslation();
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [showSimulated, setShowSimulated] = useState(false);
  const [fitTrigger, setFitTrigger] = useState(0);

  const filteredHubs = useMemo(() => {
    if (categoryFilter === "all") return LEH_KARGIL_SUPPLY_HUBS;
    return LEH_KARGIL_SUPPLY_HUBS.filter((h) => h.category === categoryFilter);
  }, [categoryFilter]);

  const simulatedMapped = useMemo(() => resolveSimulatedPositions(centres), [centres]);

  const categoryLabels = useMemo(
    () => ({
      government: t("map.cat.government"),
      defence: t("map.cat.defence"),
      commercial: t("map.cat.commercial"),
    }),
    [t]
  );

  const counts = useMemo(() => {
    const c = { all: LEH_KARGIL_SUPPLY_HUBS.length, government: 0, defence: 0, commercial: 0 };
    for (const h of LEH_KARGIL_SUPPLY_HUBS) {
      c[h.category] = (c[h.category] || 0) + 1;
    }
    return c;
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {[
            ["all", `${t("map.filter.all")} (${counts.all})`],
            ["government", `${t("map.cat.govShort")} (${counts.government})`],
            ["defence", `${t("map.cat.defShort")} (${counts.defence})`],
            ["commercial", `${t("map.cat.comShort")} (${counts.commercial})`],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setCategoryFilter(id)}
              className={`px-2.5 py-1 rounded-[6px] font-medium transition-colors cursor-pointer ${
                categoryFilter === id
                  ? "bg-[#1B433B] text-white"
                  : "bg-[#F4F7F6] text-[#1F302C] hover:bg-[#DCE5E2]/60"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border border-[#DCE5E2] bg-[#F4F7F6] text-[#1F302C] cursor-pointer">
            <input
              type="checkbox"
              checked={showSimulated}
              onChange={(e) => setShowSimulated(e.target.checked)}
              className="accent-[#1B433B]"
            />
            <span>{t("map.toggleSimulated")} ({centres.length})</span>
          </label>
          <button
            type="button"
            onClick={() => setFitTrigger((v) => v + 1)}
            className="px-2.5 py-1 rounded-[6px] border border-[#DCE5E2] bg-white text-[#1B433B] font-medium hover:bg-[#F4F7F6] cursor-pointer"
          >
            {t("map.fitRegion")}
          </button>
        </div>
      </div>

      <div className="relative z-0 h-[380px] w-full rounded-[10px] overflow-hidden border border-[#DCE5E2]">
        <MapContainer
          center={[34.34, 76.86]}
          zoom={8}
          scrollWheelZoom={false}
          className="h-full w-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <ClusteredMarkersLayer
            hubs={filteredHubs}
            simulatedCentres={simulatedMapped}
            showSimulated={showSimulated}
            categoryLabels={categoryLabels}
            fitTrigger={fitTrigger}
          />
        </MapContainer>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[#1F302C]">
        <div className="flex flex-wrap items-center gap-4">
          {Object.values(SUPPLY_CATEGORIES).map((cat) => (
            <span key={cat.id} className="inline-flex items-center gap-2 font-medium">
              <span
                className="w-3 h-3 rounded-full inline-block border"
                style={{ backgroundColor: cat.color, borderColor: cat.stroke }}
              />
              {t(cat.labelKey)}
            </span>
          ))}
        </div>
        <span className="text-[11px] text-[#5B6D68]">
          {t("map.distinctNote")}
        </span>
      </div>
    </div>
  );
}
