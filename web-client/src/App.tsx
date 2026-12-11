import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  File as FileIcon,
  Folder,
  FolderUp,
  Image as ImageIcon,
  MapPin,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  RefreshCw,
  Search,
  Settings,
  Smartphone,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  CallLogEntry,
  FileEntry,
  MediaItem,
  PhoneLocation,
  PhoneNotification,
  ServerMessage,
} from './types';

type Tab = 'gallery' | 'storage' | 'notifications' | 'calls' | 'location';
type GalleryFilter = 'all' | 'photos' | 'videos';

const STORAGE_ROOT = '/storage/emulated/0';
const QUICK_FOLDERS = [
  { label: 'Internal Storage', path: STORAGE_ROOT },
  { label: 'DCIM (Camera)', path: `${STORAGE_ROOT}/DCIM` },
  { label: 'Downloads', path: `${STORAGE_ROOT}/Download` },
  { label: 'Pictures', path: `${STORAGE_ROOT}/Pictures` },
  { label: 'Documents', path: `${STORAGE_ROOT}/Documents` },
];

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

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export default function App() {
  const [relayUrl, setRelayUrl] = useState(
    () => localStorage.getItem('mrc_relay') || 'wss://phone-control-fn58.onrender.com'
  );
  const [deviceId, setDeviceId] = useState(
    () => localStorage.getItem('mrc_deviceId') || 'my-phone'
  );
  const [token, setToken] = useState(
    () => localStorage.getItem('mrc_token') || 'changeme-secret-token'
  );

  const [relayConnected, setRelayConnected] = useState(false);
  const [deviceOnline, setDeviceOnline] = useState(false);
  const [showSettings, setShowSettings] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('gallery');

  // Storage state
  const [currentPath, setCurrentPath] = useState(STORAGE_ROOT);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [fileSearch, setFileSearch] = useState('');
  const [loadingFiles, setLoadingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Gallery state
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>('all');
  const [gallerySearch, setGallerySearch] = useState('');
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<{
    id: string;
    name: string;
    mimeType: string;
    dataBase64: string;
  } | null>(null);

  // Notifications state
  const [notifications, setNotifications] = useState<PhoneNotification[]>([]);
  const [notifSearch, setNotifSearch] = useState('');

  // Location state
  const [location, setLocation] = useState<PhoneLocation | null>(null);
  const [loadingLocation, setLoadingLocation] = useState(false);
  const [liveLocation, setLiveLocation] = useState(true);

  // Call logs state
  const [callLogs, setCallLogs] = useState<CallLogEntry[]>([]);
  const [callSearch, setCallSearch] = useState('');
  const [loadingCalls, setLoadingCalls] = useState(false);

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
    sendCmd({ type: 'list_gallery', limit: 80 });
  }, [sendCmd]);

  const refreshNotifications = useCallback(() => {
    sendCmd({ type: 'get_notifications' });
  }, [sendCmd]);

  const refreshLocation = useCallback(() => {
    setLoadingLocation(true);
    sendCmd({ type: 'get_location' });
  }, [sendCmd]);

  const refreshCallLogs = useCallback(() => {
    setLoadingCalls(true);
    sendCmd({ type: 'get_call_logs' });
  }, [sendCmd]);

  const disconnect = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    setRelayConnected(false);
    setDeviceOnline(false);
    setShowSettings(true);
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
            if (msg.deviceOnline) setShowSettings(false);
            break;
          case 'device_status':
            setDeviceOnline(msg.online);
            if (msg.online) setShowSettings(false);
            break;
          case 'error':
            setErrorMsg(msg.message);
            setLoadingFiles(false);
            setLoadingGallery(false);
            setLoadingLocation(false);
            setLoadingCalls(false);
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
            if (msg.ok) refreshFiles(currentPath);
            break;
          case 'gallery_list':
            setMediaItems(msg.items);
            setLoadingGallery(false);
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
          case 'call_logs_history':
            setCallLogs(msg.items);
            setLoadingCalls(false);
            break;
          case 'call_log_event':
            setCallLogs((prev) => [msg.item, ...prev.filter((c) => c.id !== msg.item.id)].slice(0, 200));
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

  useEffect(() => {
    if (!relayConnected || !deviceOnline) return;
    if (activeTab === 'gallery') refreshGallery();
    else if (activeTab === 'storage') refreshFiles(currentPath);
    else if (activeTab === 'notifications') refreshNotifications();
    else if (activeTab === 'calls') refreshCallLogs();
    else if (activeTab === 'location' && !location) refreshLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relayConnected, deviceOnline, activeTab]);

  useEffect(() => {
    if (!relayConnected || !deviceOnline || activeTab !== 'location' || !liveLocation) {
      return;
    }
    const timer = setInterval(() => {
      refreshLocation();
    }, 3000);
    return () => clearInterval(timer);
  }, [activeTab, deviceOnline, liveLocation, refreshLocation, relayConnected]);

  const handleGoUp = () => {
    if (currentPath === '/' || currentPath === STORAGE_ROOT) return;
    const idx = currentPath.lastIndexOf('/');
    const parent = idx > 0 ? currentPath.slice(0, idx) : STORAGE_ROOT;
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
    sendCmd({
      type: 'upload_file',
      dirPath: currentPath,
      name: file.name,
      dataBase64: btoa(binary),
    });
    e.target.value = '';
  };

  const breadcrumbs = useMemo(() => {
    const relative = currentPath.startsWith(STORAGE_ROOT)
      ? currentPath.slice(STORAGE_ROOT.length).replace(/^\/+/, '')
      : currentPath.replace(/^\/+/, '');
    const parts = relative ? relative.split('/') : [];
    const crumbs = [{ label: 'Internal Storage', path: STORAGE_ROOT }];
    let acc = STORAGE_ROOT;
    for (const part of parts) {
      acc = `${acc}/${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }, [currentPath]);

  const filteredMedia = useMemo(() => {
    const q = gallerySearch.trim().toLowerCase();
    return mediaItems.filter((item) => {
      if (galleryFilter === 'photos' && item.isVideo) return false;
      if (galleryFilter === 'videos' && !item.isVideo) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [galleryFilter, gallerySearch, mediaItems]);

  const filteredFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.name.toLowerCase().includes(q));
  }, [fileSearch, files]);

  const filteredNotifications = useMemo(() => {
    const q = notifSearch.trim().toLowerCase();
    if (!q) return notifications;
    return notifications.filter(
      (n) =>
        n.appName.toLowerCase().includes(q) ||
        n.title.toLowerCase().includes(q) ||
        n.text.toLowerCase().includes(q)
    );
  }, [notifSearch, notifications]);

  const filteredCalls = useMemo(() => {
    const q = callSearch.trim().toLowerCase();
    if (!q) return callLogs;
    return callLogs.filter(
      (c) =>
        c.number.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.callType.toLowerCase().includes(q)
    );
  }, [callLogs, callSearch]);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Smartphone size={19} />
          </div>
          <span>Phone Companion</span>
        </div>

        <nav className="nav-list">
          <button
            className={`nav-item ${activeTab === 'gallery' ? 'active' : ''}`}
            onClick={() => setActiveTab('gallery')}
          >
            <span className="nav-item-left">
              <ImageIcon size={17} /> Gallery
            </span>
            {mediaItems.length > 0 && <span className="nav-count">{mediaItems.length}</span>}
          </button>

          <button
            className={`nav-item ${activeTab === 'storage' ? 'active' : ''}`}
            onClick={() => setActiveTab('storage')}
          >
            <span className="nav-item-left">
              <Folder size={17} /> Storage
            </span>
            {files.length > 0 && <span className="nav-count">{files.length}</span>}
          </button>

          <button
            className={`nav-item ${activeTab === 'notifications' ? 'active' : ''}`}
            onClick={() => setActiveTab('notifications')}
          >
            <span className="nav-item-left">
              <Bell size={17} /> Notifications
            </span>
            {notifications.length > 0 && (
              <span className="nav-count">{notifications.length}</span>
            )}
          </button>

          <button
            className={`nav-item ${activeTab === 'calls' ? 'active' : ''}`}
            onClick={() => setActiveTab('calls')}
          >
            <span className="nav-item-left">
              <Phone size={17} /> Call Logs
            </span>
            {callLogs.length > 0 && <span className="nav-count">{callLogs.length}</span>}
          </button>

          <button
            className={`nav-item ${activeTab === 'location' ? 'active' : ''}`}
            onClick={() => setActiveTab('location')}
          >
            <span className="nav-item-left">
              <MapPin size={17} /> Location
            </span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <strong style={{ color: 'var(--text)' }}>Quick Tips</strong>
          <span>• Click any photo or video to preview &amp; download.</span>
          <span>• Use Storage shortcuts to jump straight to Camera or Downloads.</span>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-row">
            <div className="status-group">
              <span className={`pill ${relayConnected ? 'ok' : 'err'}`}>
                <span className="dot" />
                Relay: {relayConnected ? 'Connected' : 'Disconnected'}
              </span>
              <span className={`pill ${deviceOnline ? 'ok' : 'warn'}`}>
                <span className="dot" />
                Phone ({deviceId}): {deviceOnline ? 'Online' : 'Offline'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="secondary"
                onClick={() => setShowSettings((s) => !s)}
              >
                <Settings size={15} />
                Connection
                {showSettings ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {relayConnected ? (
                <button type="button" className="secondary" onClick={disconnect}>
                  Disconnect
                </button>
              ) : (
                <button type="button" onClick={() => connect()}>
                  Connect
                </button>
              )}
            </div>
          </div>

          {showSettings && (
            <form className="connect-panel" onSubmit={connect}>
              <div className="field">
                <label>Relay WebSocket URL</label>
                <input
                  type="text"
                  placeholder="wss://phone-control-fn58.onrender.com"
                  value={relayUrl}
                  onChange={(e) => setRelayUrl(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Device ID</label>
                <input
                  type="text"
                  placeholder="my-phone"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Pairing Token</label>
                <input
                  type="password"
                  placeholder="Secret token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <button type="submit">Save &amp; Connect</button>
              </div>
            </form>
          )}
        </header>

        <main className="content">
          {errorMsg && (
            <div className="error-banner">
              <span>{errorMsg}</span>
              <button className="secondary" onClick={() => setErrorMsg(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          {!deviceOnline ? (
            <div className="empty-card">
              <Smartphone size={36} />
              <strong style={{ color: 'var(--text)', fontSize: '1.05rem' }}>
                {relayConnected
                  ? 'Waiting for your Android phone...'
                  : 'Connect to your Relay Server'}
              </strong>
              <span>
                {relayConnected
                  ? 'Open Remote Companion on your phone, check the Relay URL & Token, and tap Start Service.'
                  : 'Verify your Relay URL, Device ID, and Token above, then click Connect.'}
              </span>
            </div>
          ) : activeTab === 'gallery' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">Gallery ({filteredMedia.length})</h2>
                <button className="secondary" onClick={refreshGallery} disabled={loadingGallery}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>

              <div className="toolbar-row">
                <div className="chip-group">
                  <button
                    className={`chip ${galleryFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setGalleryFilter('all')}
                  >
                    All
                  </button>
                  <button
                    className={`chip ${galleryFilter === 'photos' ? 'active' : ''}`}
                    onClick={() => setGalleryFilter('photos')}
                  >
                    Photos
                  </button>
                  <button
                    className={`chip ${galleryFilter === 'videos' ? 'active' : ''}`}
                    onClick={() => setGalleryFilter('videos')}
                  >
                    Videos
                  </button>
                </div>

                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    placeholder="Search photos or videos..."
                    value={gallerySearch}
                    onChange={(e) => setGallerySearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingGallery && mediaItems.length === 0 ? (
                <div className="empty-card">Loading gallery from your phone...</div>
              ) : filteredMedia.length === 0 ? (
                <div className="empty-card">
                  No matching media found. Make sure Gallery permission is granted on your phone.
                </div>
              ) : (
                <div className="gallery-grid">
                  {filteredMedia.map((item) => (
                    <div
                      key={item.id}
                      className="media-card"
                      onClick={() => sendCmd({ type: 'get_media_full', id: item.id })}
                    >
                      <div className="media-thumb-wrap">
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
                        {item.isVideo && (
                          <span className="media-badge">
                            <Video size={11} /> Video
                          </span>
                        )}
                      </div>
                      <div className="media-info">
                        <div className="media-caption">{item.name}</div>
                        <div className="media-sub">{formatBytes(item.size)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeTab === 'storage' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">Storage Explorer</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    style={{ display: 'none' }}
                    onChange={handleUploadChange}
                  />
                  <button onClick={() => fileInputRef.current?.click()}>
                    <Upload size={15} /> Upload File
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

              <div className="toolbar-row">
                <div className="chip-group">
                  {QUICK_FOLDERS.map((q) => (
                    <button
                      key={q.path}
                      className={`chip ${currentPath === q.path ? 'active' : ''}`}
                      onClick={() => refreshFiles(q.path)}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>

                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    placeholder="Filter this folder..."
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                  />
                </div>
              </div>

              <div className="breadcrumbs">
                <button className="secondary" style={{ padding: '4px 9px' }} onClick={handleGoUp}>
                  <FolderUp size={14} /> Up
                </button>
                {breadcrumbs.map((crumb, idx) => (
                  <React.Fragment key={crumb.path}>
                    <ChevronRight size={14} color="var(--muted)" />
                    <button
                      className={`crumb-btn ${
                        idx === breadcrumbs.length - 1 ? 'current' : ''
                      }`}
                      onClick={() => refreshFiles(crumb.path)}
                    >
                      {crumb.label}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              {loadingFiles && files.length === 0 ? (
                <div className="empty-card">Loading folder contents...</div>
              ) : filteredFiles.length === 0 ? (
                <div className="empty-card">
                  This folder is empty or All Files Access is not granted on your phone.
                </div>
              ) : (
                <div className="file-list">
                  {filteredFiles.map((entry) => (
                    <div key={entry.path} className="file-row">
                      <div
                        className="file-main"
                        onClick={() => {
                          if (entry.isDirectory) refreshFiles(entry.path);
                          else sendCmd({ type: 'download_file', path: entry.path });
                        }}
                      >
                        {entry.isDirectory ? (
                          <Folder size={20} color="#4f8cff" />
                        ) : (
                          <FileIcon size={20} color="#8e98b0" />
                        )}
                        <span className="file-name">{entry.name}</span>
                      </div>
                      {!entry.isDirectory ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span className="file-meta">{formatBytes(entry.size)}</span>
                          <button
                            className="secondary"
                            onClick={() => sendCmd({ type: 'download_file', path: entry.path })}
                          >
                            <Download size={14} /> Download
                          </button>
                        </div>
                      ) : (
                        <button
                          className="secondary"
                          onClick={() => refreshFiles(entry.path)}
                        >
                          Open <ChevronRight size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeTab === 'notifications' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">Notifications ({filteredNotifications.length})</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="secondary" onClick={() => setNotifications([])}>
                    Clear
                  </button>
                  <button className="secondary" onClick={refreshNotifications}>
                    <RefreshCw size={15} /> Sync History
                  </button>
                </div>
              </div>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    placeholder="Search app, title, or text..."
                    value={notifSearch}
                    onChange={(e) => setNotifSearch(e.target.value)}
                  />
                </div>
              </div>

              {filteredNotifications.length === 0 ? (
                <div className="empty-card">
                  No notifications yet. Enable Notification Sync in your phone&apos;s settings to
                  stream incoming notifications here.
                </div>
              ) : (
                <div className="notif-list">
                  {filteredNotifications.map((n) => (
                    <div key={n.id} className="notif-card">
                      <div className="notif-header">
                        <span className="app-tag">{n.appName || n.packageName}</span>
                        <span>{new Date(n.timestamp).toLocaleString()}</span>
                      </div>
                      {n.title && <div className="notif-title">{n.title}</div>}
                      <div className="notif-text">{n.text}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeTab === 'calls' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">Call Logs ({filteredCalls.length})</h2>
                <button className="secondary" onClick={refreshCallLogs} disabled={loadingCalls}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    placeholder="Search name, number, or type..."
                    value={callSearch}
                    onChange={(e) => setCallSearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingCalls && callLogs.length === 0 ? (
                <div className="empty-card">Loading call logs from your phone...</div>
              ) : filteredCalls.length === 0 ? (
                <div className="empty-card">
                  No call logs found. Grant Call Log permission on your phone to view &amp; stream
                  calls.
                </div>
              ) : (
                <div className="file-list">
                  {filteredCalls.map((c) => (
                    <div key={c.id} className="file-row">
                      <div className="file-main" style={{ cursor: 'default' }}>
                        {c.callType === 'incoming' ? (
                          <PhoneIncoming size={18} color="#2ecc71" />
                        ) : c.callType === 'outgoing' ? (
                          <PhoneOutgoing size={18} color="#4f8cff" />
                        ) : (
                          <PhoneMissed size={18} color="#e74c3c" />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div className="file-name">{c.name ? `${c.name} (${c.number})` : c.number}</div>
                          <div className="file-meta">
                            {c.callType.toUpperCase()} &bull; {formatDuration(c.duration)}
                          </div>
                        </div>
                      </div>
                      <span className="file-meta">{new Date(c.date).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="section-header">
                <h2 className="section-title">Live Device Location</h2>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    className={liveLocation ? '' : 'secondary'}
                    onClick={() => setLiveLocation((v) => !v)}
                  >
                    {liveLocation ? 'Live 3s: ON' : 'Live 3s: OFF'}
                  </button>
                  <button className="secondary" onClick={refreshLocation} disabled={loadingLocation}>
                    <RefreshCw size={15} /> Refresh Now
                  </button>
                </div>
              </div>

              {!location ? (
                <div className="empty-card">
                  <MapPin size={34} />
                  <span>
                    {loadingLocation
                      ? 'Requesting GPS/Network fix from your phone...'
                      : 'Click "Refresh Now" to fetch your phone coordinates.'}
                  </span>
                </div>
              ) : (
                <>
                  <div
                    style={{
                      borderRadius: 12,
                      overflow: 'hidden',
                      border: '1px solid var(--border)',
                      height: 360,
                      background: 'var(--panel)',
                    }}
                  >
                    <iframe
                      title="Live Phone Location Map"
                      width="100%"
                      height="100%"
                      style={{ border: 0 }}
                      src={`https://www.openstreetmap.org/export/embed.html?bbox=${location.longitude - 0.005}%2C${location.latitude - 0.005}%2C${location.longitude + 0.005}%2C${location.latitude + 0.005}&layer=mapnik&marker=${location.latitude}%2C${location.longitude}`}
                    />
                  </div>

                  <div className="location-grid">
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
                      <div className="stat-value">
                        {new Date(location.timestamp).toLocaleTimeString()}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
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
            </>
          )}
        </main>
      </div>

      {previewMedia && (
        <div className="modal-backdrop" onClick={() => setPreviewMedia(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="topbar-row">
              <strong>{previewMedia.name}</strong>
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
                  <X size={15} /> Close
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
