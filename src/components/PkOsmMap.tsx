import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface PkOsmMapProps {
  lat: number;
  lng: number;
  zoom?: number;
  accuracyMeters?: number;
  label?: string;
  mode?: 'pin' | 'live' | 'sos';
  heightClass?: string;
  interactive?: boolean;
  className?: string;
}

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

export function buildGoogleMapsUrl(lat: number, lng: number): string {
  const safeLat = Number.isFinite(lat) ? lat.toFixed(6) : '0';
  const safeLng = Number.isFinite(lng) ? lng.toFixed(6) : '0';
  return `https://www.google.com/maps?q=${safeLat},${safeLng}`;
}

function createPinIcon(mode: 'pin' | 'live' | 'sos'): L.DivIcon {
  const isSos = mode === 'sos';
  const isLive = mode === 'live';
  const ringColor = isSos
    ? 'rgba(225, 29, 72, 0.32)'
    : isLive
      ? 'rgba(14, 165, 233, 0.34)'
      : 'rgba(2, 132, 199, 0.24)';
  const coreColor = isSos ? '#e11d48' : '#0284c7';
  const pulseAnim = isSos || isLive ? 'animation: ping 1.6s cubic-bezier(0,0,0.2,1) infinite;' : '';

  return L.divIcon({
    className: 'pk-osm-custom-marker',
    html: `<div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;">
      <span style="position:absolute;inset:0;border-radius:9999px;background:${ringColor};${pulseAnim}"></span>
      <span style="position:relative;width:14px;height:14px;border-radius:9999px;background:${coreColor};border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.38);"></span>
    </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

export function PkOsmMap({
  lat,
  lng,
  zoom = 15,
  accuracyMeters,
  label,
  mode = 'pin',
  heightClass = 'h-48',
  interactive = true,
  className = '',
}: PkOsmMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);

  const safeLat = Number.isFinite(lat) ? lat : 6.9271;
  const safeLng = Number.isFinite(lng) ? lng : 79.8612;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Guard against React StrictMode double mount
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const map = L.map(el, {
      center: [safeLat, safeLng],
      zoom,
      zoomControl: interactive,
      dragging: interactive,
      scrollWheelZoom: interactive,
      doubleClickZoom: interactive,
      boxZoom: interactive,
      keyboard: interactive,
      touchZoom: interactive,
      attributionControl: true,
    });

    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    const marker = L.marker([safeLat, safeLng], {
      icon: createPinIcon(mode),
    }).addTo(map);

    if (label) {
      marker.bindTooltip(label, { direction: 'top', offset: [0, -10] });
    }

    let circle: L.Circle | null = null;
    if (typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0) {
      circle = L.circle([safeLat, safeLng], {
        radius: Math.min(Math.max(accuracyMeters, 15), 2500),
        color: mode === 'sos' ? '#e11d48' : '#0284c7',
        fillColor: mode === 'sos' ? '#fb7185' : '#38bdf8',
        fillOpacity: 0.18,
        weight: 1.5,
      }).addTo(map);
    }

    mapRef.current = map;
    markerRef.current = marker;
    circleRef.current = circle;

    const resizeTimer = window.setTimeout(() => {
      try {
        map.invalidateSize({ animate: false });
      } catch {
        // ignore if unmounted
      }
    }, 120);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        try {
          map.invalidateSize({ animate: false });
        } catch {
          // ignore
        }
      });
      observer.observe(el);
    }

    return () => {
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      markerRef.current = null;
      circleRef.current = null;
      try {
        map.remove();
      } catch {
        // ignore cleanup error
      }
      mapRef.current = null;
    };
  }, [interactive, mode]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;

    const targetLatLng: L.LatLngExpression = [safeLat, safeLng];
    marker.setLatLng(targetLatLng);
    marker.setIcon(createPinIcon(mode));
    if (label) {
      marker.unbindTooltip();
      marker.bindTooltip(label, { direction: 'top', offset: [0, -10] });
    }

    if (typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 0) {
      const clampedRadius = Math.min(Math.max(accuracyMeters, 15), 2500);
      if (circleRef.current) {
        circleRef.current.setLatLng(targetLatLng);
        circleRef.current.setRadius(clampedRadius);
      } else {
        circleRef.current = L.circle(targetLatLng, {
          radius: clampedRadius,
          color: mode === 'sos' ? '#e11d48' : '#0284c7',
          fillColor: mode === 'sos' ? '#fb7185' : '#38bdf8',
          fillOpacity: 0.18,
          weight: 1.5,
        }).addTo(map);
      }
    } else if (circleRef.current) {
      circleRef.current.remove();
      circleRef.current = null;
    }

    map.setView(targetLatLng, zoom, { animate: true });
  }, [safeLat, safeLng, zoom, accuracyMeters, label, mode]);

  return (
    <div
      data-testid="pk-osm-map"
      className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-[#7dd3fc]/60 dark:border-slate-700 bg-[#dff1ff] dark:bg-slate-900 z-0 ${className}`}
    >
      <div ref={containerRef} className="w-full h-full z-0" />
    </div>
  );
}
