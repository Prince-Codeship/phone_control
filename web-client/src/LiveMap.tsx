import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Maximize2, Minimize2 } from 'lucide-react';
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
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const updateFullscreen = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
      window.setTimeout(() => mapRef.current?.invalidateSize(), 100);
    };
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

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

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => mapRef.current?.invalidateSize({ pan: false }));
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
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

  const toggleFullscreen = async () => {
    const container = containerRef.current;
    if (!container) return;
    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen();
      } else if (!document.fullscreenElement) {
        await container.requestFullscreen();
      }
    } catch {
      // Fullscreen can be unavailable in embedded or restricted browser contexts.
    }
  };

  return (
    <div className="live-map-panel">
      <div className="map-controls">
        <button
          type="button"
          className={autoFollow ? '' : 'secondary'}
          aria-pressed={autoFollow}
          onClick={() => setAutoFollow((value) => !value)}
        >
          <span className="map-follow-desktop">Auto-Follow Pin: {autoFollow ? 'ON' : 'OFF'}</span>
          <span className="map-follow-phone">Follow location: {autoFollow ? 'On' : 'Off'}</span>
        </button>
        <button type="button" className="secondary" onClick={centerOnPhone}>
          <Crosshair size={15} /> Center on Phone
        </button>
        <button type="button" className="secondary map-fullscreen-desktop" onClick={() => void toggleFullscreen()}>
          {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          {isFullscreen ? 'Exit full screen' : 'Full screen'}
        </button>
        <span className="map-help">
          Use +/- or mouse wheel to zoom. Your zoom level stays locked while the pin updates.
        </span>
      </div>
      <div ref={containerRef} className="live-map-canvas">
        <button
          type="button"
          className="map-fullscreen-toggle"
          onClick={(event) => {
            event.stopPropagation();
            void toggleFullscreen();
          }}
          aria-label={isFullscreen ? 'Exit full screen map' : 'Show map full screen'}
          aria-pressed={isFullscreen}
          title={isFullscreen ? 'Exit full screen' : 'Full screen map'}
        >
          {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      </div>
    </div>
  );
}
