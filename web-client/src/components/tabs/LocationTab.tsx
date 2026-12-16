import React from 'react';
import { ExternalLink, MapPin, Play, RefreshCw, Square } from 'lucide-react';
import LiveMap from '../../LiveMap';
import type { PhoneLocation } from '../../types';

interface Props {
  liveLocation: boolean;
  setLiveLocation: React.Dispatch<React.SetStateAction<boolean>>;
  refreshLocation: () => void;
  loadingLocation: boolean;
  location: PhoneLocation | null;
}

export default function LocationTab({
  liveLocation,
  setLiveLocation,
  refreshLocation,
  loadingLocation,
  location,
}: Props) {
  return (
    <section className="map-workspace" aria-label="Phone location map">
      <div className="section-header map-workspace-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 className="section-title">
            <span className="map-copy-desktop">Live Device Location</span>
            <span className="map-copy-phone">Phone location</span>
          </h2>
          <span className={`pill ${liveLocation ? 'ok' : 'warn'}`}>
            <span className="dot" />
            {liveLocation ? 'Live Mode (3s)' : 'Manual Mode'}
          </span>
        </div>

        <div className="map-page-actions">
          <button
            type="button"
            className={liveLocation ? '' : 'secondary'}
            disabled={liveLocation}
            onClick={() => {
              setLiveLocation(true);
              refreshLocation();
            }}
          >
            <Play size={14} /> Live Mode
          </button>
          <button
            type="button"
            className={!liveLocation ? '' : 'secondary'}
            disabled={!liveLocation}
            onClick={() => setLiveLocation(false)}
          >
            <Square size={14} /> Stop Live
          </button>
          <button type="button" className="secondary" onClick={refreshLocation} disabled={loadingLocation}>
            <RefreshCw size={15} /> {loadingLocation ? 'Updating…' : 'Update Current Location'}
          </button>
        </div>
      </div>

      {!location ? (
        <div className="empty-card map-empty-state">
          <MapPin size={34} />
          <span>
            {loadingLocation
              ? 'Requesting GPS/Network fix from your phone...'
              : 'Click "Update Current Location" or "Live Mode" to place your phone on the map.'}
          </span>
        </div>
      ) : (
        <>
          <LiveMap location={location} />
          <div className="location-grid map-details-grid">
            <div className="stat-card">
              <div className="stat-label">Coordinates</div>
              <div className="stat-value">
                {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Accuracy</div>
              <div className="stat-value">±{Math.round(location.accuracy)} meters</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Provider</div>
              <div className="stat-value">{location.provider.toUpperCase()}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Last Updated</div>
              <div className="stat-value">{new Date(location.timestamp).toLocaleTimeString()}</div>
            </div>
          </div>
          <div className="map-links">
            <a
              className="btn-link"
              href={`https://maps.google.com/?q=${location.latitude},${location.longitude}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={15} /> Open in Google Maps
            </a>
            <a
              className="btn-link secondary"
              href={`https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=16/${location.latitude}/${location.longitude}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={15} /> Open in OpenStreetMap
            </a>
          </div>
        </>
      )}
    </section>
  );
}
