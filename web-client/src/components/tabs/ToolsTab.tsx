import React, { useState } from 'react';
import { Calendar, Clipboard, ExternalLink, Flashlight, Lock, Megaphone, RefreshCw, Volume2 } from 'lucide-react';
import type { CalendarEvent, DeviceInfo, InstalledApp, ModuleHealthEntry } from '../../types';

interface Props {
  refreshTools: () => void;
  deviceInfo: DeviceInfo | null;
  isRinging: boolean;
  isTorchBlinking: boolean;
  phoneLocked: boolean;
  warningSpoken: boolean;
  sendCmd: (payload: Record<string, unknown>) => void;
  moduleHealth: Record<string, ModuleHealthEntry>;
  clipText: string;
  setClipText: React.Dispatch<React.SetStateAction<string>>;
  openUrlInput: string;
  setOpenUrlInput: React.Dispatch<React.SetStateAction<string>>;
  calendarEvents: CalendarEvent[];
  installedApps: InstalledApp[];
  intruderPhoto: { dataBase64: string; timestamp: number } | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

export default function ToolsTab(props: Props) {
  const { refreshTools, deviceInfo, isRinging, isTorchBlinking, phoneLocked, warningSpoken, sendCmd, moduleHealth, clipText, setClipText, openUrlInput, setOpenUrlInput, calendarEvents, installedApps, intruderPhoto } = props;
  const [warningText, setWarningText] = useState('This phone is lost or stolen. Please return it immediately.');

  return (
            <>
              <div className="section-header">
                <h2 className="section-title">Phone status &amp; tools</h2>
                <button className="secondary" onClick={refreshTools}>
                  <RefreshCw size={15} /> Refresh All
                </button>
              </div>

              {deviceInfo && (
                <div className="location-grid">
                  <div className="stat-card">
                    <div className="stat-label">Model &amp; OS</div>
                    <div className="stat-value">
                      {deviceInfo.model} (Android {deviceInfo.androidVersion})
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">Battery</div>
                    <div className="stat-value">
                      {deviceInfo.batteryPct}% {deviceInfo.isCharging ? '⚡ Charging' : ''}
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">Available storage</div>
                    <div className="stat-value">
                      {formatBytes(deviceInfo.storageFreeBytes)} /{' '}
                      {formatBytes(deviceInfo.storageTotalBytes)}
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">Find my phone &amp; Anti-Theft</div>
                    <div className="status-group" style={{ marginTop: 6, marginBottom: 6 }}>
                      <span className={`pill ${isRinging ? 'ok' : ''}`}>
                        <span className="dot" /> Ring: {isRinging ? 'ACTIVE' : 'OFF'}
                      </span>
                      <span className={`pill ${isTorchBlinking ? 'ok' : ''}`}>
                        <span className="dot" /> Flash: {isTorchBlinking ? 'BLINKING' : 'OFF'}
                      </span>
                      {phoneLocked && (
                        <span className="pill ok">
                          <span className="dot" /> Lock: CONFIRMED
                        </span>
                      )}
                      {warningSpoken && (
                        <span className="pill ok">
                          <span className="dot" /> Warning: PLAYED
                        </span>
                      )}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      {isRinging ? (
                        <button onClick={() => sendCmd({ type: 'stop_ring' })}>
                          <Volume2 size={15} /> Stop Ringing
                        </button>
                      ) : (
                        <button onClick={() => sendCmd({ type: 'start_ring' })}>
                          <Volume2 size={15} /> Ring Phone
                        </button>
                      )}
                      <button
                        className="secondary"
                        style={{ marginLeft: 8 }}
                        onClick={() => sendCmd({ type: 'lock_phone' })}
                      >
                        <Lock size={15} /> Lock Phone Now
                      </button>
                      {isTorchBlinking ? (
                        <button
                          style={{ marginLeft: 8 }}
                          onClick={() => sendCmd({ type: 'stop_torch_blink' })}
                        >
                          <Flashlight size={15} /> Stop Flash
                        </button>
                      ) : (
                        <button
                          className="secondary"
                          style={{ marginLeft: 8 }}
                          onClick={() => sendCmd({ type: 'start_torch_blink' })}
                        >
                          <Flashlight size={15} /> Blink Flash
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {intruderPhoto && (
                <div className="notif-card" style={{ gap: 10 }}>
                  <strong>Intruder Alert Photo ({new Date(intruderPhoto.timestamp).toLocaleString()})</strong>
                  <img
                    src={`data:image/jpeg;base64,${intruderPhoto.dataBase64}`}
                    alt="Intruder failed unlock capture"
                    style={{ maxWidth: 320, borderRadius: 10, border: '1px solid var(--border)' }}
                  />
                </div>
              )}

              {Object.keys(moduleHealth).length > 0 && (
                <div className="notif-card" style={{ gap: 10 }}>
                  <strong>Module status</strong>
                  <div className="location-grid">
                    {Object.entries(moduleHealth).map(([mod, info]) => (
                      <div key={mod} className="stat-card">
                        <div className="stat-label" style={{ textTransform: 'uppercase' }}>
                          {mod}
                        </div>
                        <div
                          className="stat-value"
                          style={{ color: info.status === 'broken' ? '#ffb3ab' : '#8df0b4' }}
                        >
                          {info.status === 'broken' ? 'BROKEN' : 'OK'}
                        </div>
                        {info.error && (
                          <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: 4 }}>
                            {info.error}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="notif-card" style={{ gap: 10 }}>
                <strong>Quick Actions</strong>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    aria-label="Spoken warning message"
                    placeholder="Spoken warning (max alarm volume)..."
                    value={warningText}
                    onChange={(e) => setWarningText(e.target.value)}
                    style={{ flex: '2 1 260px' }}
                  />
                  <button
                    onClick={() => sendCmd({ type: 'speak_warning', text: warningText })}
                  >
                    <Megaphone size={15} /> Speak Warning
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    aria-label="Text to copy to phone"
                    placeholder="Text to copy to phone clipboard..."
                    value={clipText}
                    onChange={(e) => setClipText(e.target.value)}
                    style={{ flex: '2 1 260px' }}
                  />
                  <button
                    className="secondary"
                    onClick={() => clipText.trim() && sendCmd({ type: 'set_clipboard', text: clipText })}
                  >
                    <Clipboard size={15} /> Copy to phone
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    aria-label="Website to open on phone"
                    placeholder="URL to open on phone (https://...)..."
                    value={openUrlInput}
                    onChange={(e) => setOpenUrlInput(e.target.value)}
                    style={{ flex: '2 1 260px' }}
                  />
                  <button
                    className="secondary"
                    onClick={() =>
                      openUrlInput.trim() && sendCmd({ type: 'open_url', url: openUrlInput.trim() })
                    }
                  >
                    <ExternalLink size={15} /> Open on phone
                  </button>
                </div>
              </div>

              <div className="notif-card" style={{ gap: 8 }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Calendar size={16} /> Upcoming events ({calendarEvents.length})
                </strong>
                {calendarEvents.length === 0 ? (
                  <span style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>
                    No upcoming events. Check that Calendar access is allowed on your phone.
                  </span>
                ) : (
                  calendarEvents.slice(0, 10).map((ev) => (
                    <div key={ev.id} className="file-row">
                      <span>{ev.title}</span>
                      <span className="file-meta">{new Date(ev.start).toLocaleString()}</span>
                    </div>
                  ))
                )}
              </div>

              <div className="notif-card" style={{ gap: 8 }}>
                <strong>Installed apps ({installedApps.filter((a) => !a.isSystem).length})</strong>
                {installedApps.filter((a) => !a.isSystem).length === 0 ? (
                  <span className="empty-note">No user apps found on this phone.</span>
                ) : (
                  <div className="installed-app-list">
                    {installedApps
                      .filter((a) => !a.isSystem)
                      .slice(0, 50)
                      .map((app) => (
                        <span key={app.packageName} className="app-tag">
                          {app.name}
                        </span>
                      ))}
                  </div>
                )}
              </div>
            </>
  );
}
