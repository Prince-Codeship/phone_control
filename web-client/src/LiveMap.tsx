import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair } from 'lucide-react';
import type { PhoneLocation } from './types';

interface LiveMapProps {
  location: PhoneLocation;
}

const phonePinIcon = L.divIcon({
  className: 'phone-pin-icon',
  html: `<div style="
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #4f8cff;
    border: 3px solid #ffffff;
    box-shadow: 0 0 12px rgba(79, 140, 255, 0.85);
  "></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

export default function LiveMap({ location }: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);
  const [autoFollow, setAutoFollow] = useState(false);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [location.latitude, location.longitude],
      zoom: 16,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const circle = L.circle([location.latitude, location.longitude], {
      radius: Math.max(5, location.accuracy || 15),
      color: '#4f8cff',
      fillColor: '#4f8cff',
      fillOpacity: 0.14,
      weight: 1.5,
    }).addTo(map);

    const marker = L.marker([location.latitude, location.longitude], {
      icon: phonePinIcon,
    }).addTo(map);

    mapRef.current = map;
    markerRef.current = marker;
    circleRef.current = circle;

    // Ensure tiles size correctly after tab mount
    setTimeout(() => map.invalidateSize(), 100);

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update ONLY the pin and accuracy circle when location changes (never reset zoom)
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const circle = circleRef.current;
    if (!map || !marker || !circle) return;

    const latLng: L.LatLngExpression = [location.latitude, location.longitude];
    marker.setLatLng(latLng);
    circle.setLatLng(latLng);
    circle.setRadius(Math.max(5, location.accuracy || 15));

    if (autoFollow) {
      map.panTo(latLng, { animate: true });
    }
  }, [autoFollow, location.latitude, location.longitude, location.accuracy]);

  const centerOnPhone = () => {
    const map = mapRef.current;
    if (!map) return;
    map.panTo([location.latitude, location.longitude], { animate: true });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className={autoFollow ? '' : 'secondary'}
          onClick={() => setAutoFollow((v) => !v)}
        >
          Auto-Follow Pin: {autoFollow ? 'ON' : 'OFF'}
        </button>
        <button type="button" className="secondary" onClick={centerOnPhone}>
          <Crosshair size={15} /> Center on Phone
        </button>
        <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
          Use +/- or mouse wheel to zoom. Your zoom level stays locked while the pin updates.
        </span>
      </div>

      <div
        ref={containerRef}
        style={{
          borderRadius: 12,
          overflow: 'hidden',
          border: '1px solid var(--border)',
          height: 430,
          width: '100%',
          background: '#0b0e14',
        }}
      />
    </div>
  );
}
