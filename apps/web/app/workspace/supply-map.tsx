"use client";
import { useEffect, useRef, useState } from "react";
import type { Topology, GeometryCollection } from "topojson-specification";
import "leaflet/dist/leaflet.css";
import type { Site } from "./supply";

export function SupplyMap({
  sites,
  destination,
  pick,
  selected,
}: {
  sites: Site[];
  destination: string;
  pick: (id: string) => void;
  selected: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [error, fail] = useState(false);
  const [revision, reset] = useState(0);
  const highlight = useRef<(id: string) => void>(() => {});
  const current = useRef(selected);
  useEffect(() => {
    current.current = selected;
    highlight.current(selected);
  }, [selected]);
  useEffect(() => {
    let active = true;
    const element = root.current;
    if (!element) return;
    const container = element;
    let map: import("leaflet").Map | undefined;
    let observer: ResizeObserver | undefined;
    async function draw() {
      const [L, topo, atlas] = await Promise.all([
        import("leaflet"),
        import("topojson-client"),
        import("world-atlas/countries-110m.json"),
      ]);
      if (!active) return;
      const world = atlas.default as unknown as Topology<{
        countries: GeometryCollection;
      }>;
      const m = L.map(container, {
        scrollWheelZoom: false,
        attributionControl: false,
        minZoom: 1,
        maxZoom: 16,
      });
      map = m;
      L.geoJSON(topo.feature(world, world.objects.countries), {
        interactive: false,
        style: {
          color: "#99b7aa",
          fillColor: "#f7f6e9",
          fillOpacity: 1,
          weight: 1,
        },
      }).addTo(m);
      const points = new Map<string, [number, number]>();
      for (const s of sites)
        if (s.lat !== null && s.lng !== null) points.set(s.id, [s.lat, s.lng]);
      const target = points.get(destination);
      const bounds = L.latLngBounds([...points.values()]);
      const fit = () =>
        m.fitBounds(bounds, { padding: [35, 35], maxZoom: 10, animate: false });
      fit();
      observer = new ResizeObserver(() => {
        m.invalidateSize({ pan: false });
        fit();
      });
      observer.observe(container);
      const updates: ((id: string) => void)[] = [];
      sites.forEach((s, index) => {
        const pos = points.get(s.id);
        if (!pos) return;
        const line =
          target && s.hours
            ? L.polyline([pos, target], {
                color: "#237c78",
                weight: 2,
                dashArray: "6 5",
                interactive: false,
              }).addTo(m)
            : undefined;
        const label = document.createElement("span");
        label.textContent = s.name + " · " + s.region;
        const icon = L.divIcon({
          className:
            "supplyPin " +
            (s.id === destination ? "target" : s.surplus ? "ready" : "idle"),
          html: String(index + 1),
          iconSize: [32, 32],
        });
        const marker = L.marker(pos, {
          icon,
          title: s.name,
          zIndexOffset: s.id === destination ? 1000 : 0,
        }).addTo(m);
        marker.getElement()?.setAttribute("aria-label", "Inspect " + s.name);
        marker.on("click", () => pick(s.id));
        marker.bindTooltip(label, {
          permanent: false,
          direction: "top",
          offset: [0, -15],
        });
        updates.push((id) => {
          const focused = id === s.id;
          marker
            .getElement()
            ?.classList.toggle("picked", focused && id !== destination);
          marker.setZIndexOffset(
            focused ? 2000 : s.id === destination ? 1000 : 0,
          );
          line?.setStyle({
            color: focused ? "#b1491a" : "#237c78",
            weight: focused ? 4 : 2,
          });
          if (focused) {
            if (!m.getBounds().contains(pos)) m.panTo(pos);
            marker.openTooltip();
          } else marker.closeTooltip();
        });
      });
      highlight.current = (id) => updates.forEach((update) => update(id));
      highlight.current(current.current);
    }
    draw().catch(() => {
      if (active) fail(true);
    });
    return () => {
      active = false;
      highlight.current = () => {};
      observer?.disconnect();
      map?.remove();
    };
  }, [sites, destination, pick, revision]);
  const missing = sites.filter((s) => s.lat === null || s.lng === null).length;
  if (missing === sites.length)
    return (
      <p>
        No coordinates yet. Add latitude and longitude in Manage network. You
        can still compare sites below.
      </p>
    );
  return (
    <div>
      <div
        ref={root}
        className="supplyCanvas"
        role="region"
        aria-label="Supply network map"
      />
      <div className="row">
        <small>Country outlines · Natural Earth / World Atlas</small>
        <button
          className="link"
          onClick={() => {
            fail(false);
            reset((n) => n + 1);
          }}
        >
          Reset map
        </button>
      </div>
      {error && (
        <p role="alert">
          Map unavailable. Use the location list or reset the map.
        </p>
      )}
      {missing > 0 && (
        <small>
          {missing} locations with missing coordinates appear only in the list.
        </small>
      )}
    </div>
  );
}
