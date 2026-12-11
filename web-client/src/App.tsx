import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Download,
  File as FileIcon,
  Folder,
  FolderUp,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Smartphone,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  FileEntry,
  MediaItem,
  PhoneLocation,
  PhoneNotification,
  ServerMessage,
} from './types';

type Tab = 'gallery' | 'storage' | 'notifications' | 'location';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(1)} ${units[i]}`;
}

function triggerBase64Download(base64: string, filename: string, mimeType: string): void {
  const byteChars = atob(base64);
  const byteNums = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    byteNums[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([byteNums], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [relayUrl, setRelayUrl] = useState(
    () => localStorage.getItem('mrc_relay') || 'ws://localhost:8080'
  );
  const [deviceId, setDeviceId] = useState(
    () => localStorage.getItem('mrc_deviceId') || 'my-phone'
  );
  const [token, setToken] = useState(
    () => localStorage.getItem('mrc_token') || 'changeme-secret-token'
  );

  const [relayConnected, setRelayConnected] = useState(false);
  const [deviceOnline, setDeviceOnline] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('gallery');

  // Storage state
  const [currentPath, setCurrentPath] = useState('/storage/emulated/0');
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Gallery state
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<{
    id: string;
    name: string;
    mimeType: string;
    dataBase64: string;
  } | null>(null);

  // Notifications state
  const [notifications, setNotifications] = useState<PhoneNotification[]>([]);

  // Location state
  const [location, setLocation] = useState<PhoneLocation | null>(null);
  const [loadingLocation, setLoadingLocation] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);

  const sendCmd = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setErrorMsg('Not connected to relay server');
      return;
    }
    setErrorMsg(null);
    ws.send(JSON.stringify({ ...payload, requestId: crypto.randomUUID() }));
  }, []);

  const refreshFiles = useCallback(
    (path: string) => {
      setLoadingFiles(true);
      sendCmd({ type: 'list_files', path });
    },
    [sendCmd]
  );

  const refreshGallery = useCallback(() => {
    setLoadingGallery(true);
    sendCmd({ type: 'list_gallery', limit: 60 });
  }, [sendCmd]);

  const refreshNotifications = useCallback(() => {
    sendCmd({ type: 'get_notifications' });
  }, [sendCmd]);

  const refreshLocation = useCallback(() => {
    setLoadingLocation(true);
    sendCmd({ type: 'get_location' });
  }, [sendCmd]);

  const disconnect = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    setRelayConnected(false);
    setDeviceOnline(false);
  }, []);

  const connect = useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      disconnect();
      setErrorMsg(null);

      localStorage.setItem('mrc_relay', relayUrl);
      localStorage.setItem('mrc_deviceId', deviceId);
      localStorage.setItem('mrc_token', token);

      const ws = new WebSocket(relayUrl.trim());
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            role: 'client',
            deviceId: deviceId.trim(),
            token: token.trim(),
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(event.data as string) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'auth_ok':
            setRelayConnected(true);
            setDeviceOnline(Boolean(msg.deviceOnline));
            break;
          case 'device_status':
            setDeviceOnline(msg.online);
            break;
          case 'error':
            setErrorMsg(msg.message);
            setLoadingFiles(false);
            setLoadingGallery(false);
            setLoadingLocation(false);
            break;
          case 'files_list':
            setCurrentPath(msg.path);
            setFiles(msg.entries);
            setLoadingFiles(false);
            break;
          case 'file_data':
            triggerBase64Download(msg.dataBase64, msg.name, msg.mimeType);
            break;
          case 'upload_ack':
            if (msg.ok) {
              refreshFiles(currentPath);
            }
            break;
          case 'gallery_list':
            setMediaItems(msg.items);
            setLoadingGallery(false);
            // Request thumbnails for items that don't have one yet
            for (const item of msg.items) {
              if (!item.thumbBase64) {
                ws.send(
                  JSON.stringify({
                    type: 'get_media_thumb',
                    id: item.id,
                    requestId: crypto.randomUUID(),
                  })
                );
              }
            }
            break;
          case 'media_data':
            if (msg.kind === 'thumb') {
              setMediaItems((prev) =>
                prev.map((m) =>
                  m.id === msg.id ? { ...m, thumbBase64: msg.dataBase64 } : m
                )
              );
            } else {
              setPreviewMedia({
                id: msg.id,
                name: msg.name,
                mimeType: msg.mimeType,
                dataBase64: msg.dataBase64,
              });
            }
            break;
          case 'notifications_history':
            setNotifications(msg.items);
            break;
          case 'notification_event':
            setNotifications((prev) => [msg.item, ...prev].slice(0, 200));
            break;
          case 'location_data':
            setLocation({
              latitude: msg.latitude,
              longitude: msg.longitude,
              accuracy: msg.accuracy,
              provider: msg.provider,
              timestamp: msg.timestamp,
            });
            setLoadingLocation(false);
            break;
        }
      };

      ws.onclose = () => {
        setRelayConnected(false);
        setDeviceOnline(false);
      };

      ws.onerror = () => {
        setErrorMsg('WebSocket connection error. Check Relay URL.');
      };
    },
    [currentPath, deviceId, disconnect, refreshFiles, relayUrl, token]
  );

  // Auto-fetch active tab data when phone comes online
  useEffect(() => {
    if (!relayConnected || !deviceOnline) return;
    if (activeTab === 'gallery') refreshGallery();
    else if (activeTab === 'storage') refreshFiles(currentPath);
    else if (activeTab === 'notifications') refreshNotifications();
    else if (activeTab === 'location') refreshLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relayConnected, deviceOnline, activeTab]);

  const handleGoUp = () => {
    if (currentPath === '/' || currentPath === '/storage/emulated/0') return;
    const idx = currentPath.lastIndexOf('/');
    const parent = idx > 0 ? currentPath.slice(0, idx) : '/storage/emulated/0';
    refreshFiles(parent);
  };

  const handleUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const dataBase64 = btoa(binary);
    sendCmd({
      type: 'upload_file',
      dirPath: currentPath,
      name: file.name,
      dataBase64,
    });
    e.target.value = '';
  };

  return (
    <div className="app">
      <header className="header">
        <div className="header-top">
          <h1 className="title">
            <Smartphone size={22} /> Mobile Remote Companion
          </h1>
          <div className="badges">
            <span className="badge">
              <span className={`dot ${relayConnected ? 'ok' : 'err'}`} />
              Relay: {relayConnected ? 'Connected' : 'Disconnected'}
            </span>
            <span className="badge">
              <span className={`dot ${deviceOnline ? 'ok' : 'warn'}`} />
              Phone: {deviceOnline ? 'Online' : 'Offline'}
            </span>
          </div>
        </div>

        <form className="connect-form" onSubmit={connect}>
          <input
            type="text"
            placeholder="Relay WebSocket URL (ws://... or wss://...)"
            value={relayUrl}
            onChange={(e) => setRelayUrl(e.target.value)}
          />
          <input
            type="text"
            placeholder="Device ID"
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
          />
          <input
            type="password"
            placeholder="Pairing Token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          {relayConnected ? (
            <button type="button" className="secondary" onClick={disconnect}>
              Disconnect
            </button>
          ) : (
            <button type="submit">Connect</button>
          )}
        </form>
      </header>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      <nav className="tabs">
        <button
          className={`tab ${activeTab === 'gallery' ? 'active' : ''}`}
          onClick={() => setActiveTab('gallery')}
        >
          <ImageIcon size={16} /> Gallery
        </button>
        <button
          className={`tab ${activeTab === 'storage' ? 'active' : ''}`}
          onClick={() => setActiveTab('storage')}
        >
          <Folder size={16} /> Storage
        </button>
        <button
          className={`tab ${activeTab === 'notifications' ? 'active' : ''}`}
          onClick={() => setActiveTab('notifications')}
        >
          <Bell size={16} /> Notifications ({notifications.length})
        </button>
        <button
          className={`tab ${activeTab === 'location' ? 'active' : ''}`}
          onClick={() => setActiveTab('location')}
        >
          <MapPin size={16} /> Location
        </button>
      </nav>

      <main className="panel">
        {!deviceOnline ? (
          <div className="empty">
            {relayConnected
              ? 'Connected to relay. Waiting for your Android phone to start the Companion Service...'
              : 'Enter your Relay URL, Device ID, and Token above, then click Connect.'}
          </div>
        ) : activeTab === 'gallery' ? (
          <>
            <div className="toolbar">
              <span>Photos &amp; Videos ({mediaItems.length})</span>
              <button className="secondary" onClick={refreshGallery} disabled={loadingGallery}>
                <RefreshCw size={15} /> Refresh
              </button>
            </div>
            {loadingGallery && mediaItems.length === 0 ? (
              <div className="empty">Loading gallery...</div>
            ) : mediaItems.length === 0 ? (
              <div className="empty">No media found or gallery permission not granted on phone.</div>
            ) : (
              <div className="gallery-grid">
                {mediaItems.map((item) => (
                  <div
                    key={item.id}
                    className="media-card"
                    onClick={() => sendCmd({ type: 'get_media_full', id: item.id })}
                  >
                    {item.thumbBase64 ? (
                      <img
                        className="media-thumb"
                        src={`data:image/jpeg;base64,${item.thumbBase64}`}
                        alt={item.name}
                      />
                    ) : (
                      <div className="media-thumb">
                        {item.isVideo ? <Video size={28} /> : <ImageIcon size={28} />}
                      </div>
                    )}
                    <div className="media-caption">{item.name}</div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : activeTab === 'storage' ? (
          <>
            <div className="toolbar">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1, minWidth: 0 }}>
                <button className="secondary" onClick={handleGoUp}>
                  <FolderUp size={15} /> Up
                </button>
                <span className="path-bar">{currentPath}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  style={{ display: 'none' }}
                  onChange={handleUploadChange}
                />
                <button
                  className="secondary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={15} /> Upload Here
                </button>
                <button
                  className="secondary"
                  onClick={() => refreshFiles(currentPath)}
                  disabled={loadingFiles}
                >
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>
            </div>

            {loadingFiles && files.length === 0 ? (
              <div className="empty">Loading directory...</div>
            ) : files.length === 0 ? (
              <div className="empty">Empty folder or storage permission not granted on phone.</div>
            ) : (
              <div className="file-list">
                {files.map((entry) => (
                  <div key={entry.path} className="file-row">
                    <div
                      className="file-main"
                      onClick={() => {
                        if (entry.isDirectory) refreshFiles(entry.path);
                        else sendCmd({ type: 'download_file', path: entry.path });
                      }}
                    >
                      {entry.isDirectory ? (
                        <Folder size={18} color="#4f8cff" />
                      ) : (
                        <FileIcon size={18} color="#939bb0" />
                      )}
                      <span className="file-name">{entry.name}</span>
                    </div>
                    {!entry.isDirectory && (
                      <>
                        <span className="file-meta">{formatBytes(entry.size)}</span>
                        <button
                          className="secondary"
                          onClick={() => sendCmd({ type: 'download_file', path: entry.path })}
                        >
                          <Download size={14} />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
            ) : activeTab === 'notifications' ? (
          <>
            <div className="toolbar">
              <span>Live Phone Notifications</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="secondary" onClick={() => setNotifications([])}>
                  Clear
                </button>
                <button className="secondary" onClick={refreshNotifications}>
                  <RefreshCw size={15} /> Sync History
                </button>
              </div>
            </div>
            {notifications.length === 0 ? (
              <div className="empty">
                No notifications received yet. Make sure Notification Access is enabled on your phone.
              </div>
            ) : (
              <div className="notif-list">
                {notifications.map((n) => (
                  <div key={n.id} className="notif-card">
                    <div className="notif-header">
                      <span>{n.appName || n.packageName}</span>
                      <span>{new Date(n.timestamp).toLocaleTimeString()}</span>
                    </div>
                    {n.title && <div className="notif-title">{n.title}</div>}
                    <div className="notif-text">{n.text}</div>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="toolbar">
              <span>Device Location (Find My Phone)</span>
              <button className="secondary" onClick={refreshLocation} disabled={loadingLocation}>
                <RefreshCw size={15} /> {loadingLocation ? 'Locating...' : 'Get Current Location'}
              </button>
            </div>
            {!location ? (
              <div className="empty">
                {loadingLocation
                  ? 'Requesting GPS/Network location from phone...'
                  : 'Click "Get Current Location" to fetch your phone coordinates.'}
              </div>
            ) : (
              <div className="notif-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="notif-title">
                  {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
                </div>
                <div className="notif-text">
                  Accuracy: ±{Math.round(location.accuracy)} m &bull; Provider: {location.provider}
                  <br />
                  Updated: {new Date(location.timestamp).toLocaleString()}
                </div>
                <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                  <a
                    href={`https://maps.google.com/?q=${location.latitude},${location.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#4f8cff' }}
                  >
                    Open in Google Maps
                  </a>
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=16/${location.latitude}/${location.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#4f8cff' }}
                  >
                    Open in OpenStreetMap
                  </a>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {previewMedia && (
        <div className="modal-backdrop" onClick={() => setPreviewMedia(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <span>{previewMedia.name}</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={() =>
                    triggerBase64Download(
                      previewMedia.dataBase64,
                      previewMedia.name,
                      previewMedia.mimeType
                    )
                  }
                >
                  <Download size={15} /> Download
                </button>
                <button className="secondary" onClick={() => setPreviewMedia(null)}>
                  <X size={15} />
                </button>
              </div>
            </div>
            {previewMedia.mimeType.startsWith('video/') ? (
              <video
                className="modal-media"
                controls
                src={`data:${previewMedia.mimeType};base64,${previewMedia.dataBase64}`}
              />
            ) : (
              <img
                className="modal-media"
                src={`data:${previewMedia.mimeType};base64,${previewMedia.dataBase64}`}
                alt={previewMedia.name}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
