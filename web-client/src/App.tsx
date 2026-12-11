import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  Calendar,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clipboard,
  Download,
  ExternalLink,
  File as FileIcon,
  Folder,
  FolderUp,
  Image as ImageIcon,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  RefreshCw,
  Search,
  Send,
  Settings,
  Smartphone,
  SwitchCamera,
  Terminal,
  Upload,
  Users,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  CalendarEvent,
  CallLogEntry,
  ContactEntry,
  DeviceInfo,
  FileEntry,
  InstalledApp,
  MediaItem,
  ModuleHealthEntry,
  PhoneLocation,
  PhoneNotification,
  ServerMessage,
  SmsEntry,
} from './types';

type Tab =
  | 'terminal'
  | 'screen'
  | 'camera'
  | 'gallery'
  | 'storage'
  | 'notifications'
  | 'calls'
  | 'sms'
  | 'contacts'
  | 'location'
  | 'tools';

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

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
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

interface SessionCache {
  deviceInfo?: DeviceInfo | null;
  activityLogs?: ActivityLogEntry[];
  notifications?: PhoneNotification[];
  callLogs?: CallLogEntry[];
  smsList?: SmsEntry[];
  contacts?: ContactEntry[];
  location?: PhoneLocation | null;
  calendarEvents?: CalendarEvent[];
  installedApps?: InstalledApp[];
  files?: FileEntry[];
  currentPath?: string;
  moduleHealth?: Record<string, ModuleHealthEntry>;
}

function readCache(deviceId: string): SessionCache {
  try {
    const raw = localStorage.getItem(`mrc_cache_${deviceId}`);
    return raw ? (JSON.parse(raw) as SessionCache) : {};
  } catch {
    return {};
  }
}

function writeCache(deviceId: string, patch: Partial<SessionCache>): void {
  try {
    const prev = readCache(deviceId);
    localStorage.setItem(`mrc_cache_${deviceId}`, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const [relayUrl, setRelayUrl] = useState(
    () => localStorage.getItem('mrc_relay') || 'wss://phone-control-fn58.onrender.com'
  );
  const [deviceId, setDeviceId] = useState(
    () => localStorage.getItem('mrc_deviceId') || 'my-phone'
  );
  const [token, setToken] = useState(
    () => localStorage.getItem('mrc_token') || '24273114'
  );

  const initialId = localStorage.getItem('mrc_deviceId') || 'my-phone';
  const initialCache = useMemo(() => readCache(initialId), [initialId]);

  const [relayConnected, setRelayConnected] = useState(false);
  const [deviceOnline, setDeviceOnline] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(initialCache.deviceInfo ?? null);
  const [showSettings, setShowSettings] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('terminal');

  // Screen mirroring state
  const [screenFrame, setScreenFrame] = useState<string | null>(null);
  const [screenStreaming, setScreenStreaming] = useState(true);
  const [interactMode, setInteractMode] = useState(true);
  const [screenFps, setScreenFps] = useState(0);
  const [tapRipple, setTapRipple] = useState<{ xPct: number; yPct: number; id: number } | null>(
    null
  );
  const frameCountRef = useRef(0);
  const dragStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  // Camera & Mic state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'back' | 'front'>('back');
  const [cameraFrame, setCameraFrame] = useState<string | null>(null);
  const [micActive, setMicActive] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);

  // Activity Terminal state
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>(
    initialCache.activityLogs ?? []
  );
  const [activityFilter, setActivityFilter] = useState<string>('all');

  // Storage state
  const [currentPath, setCurrentPath] = useState(initialCache.currentPath ?? STORAGE_ROOT);
  const [files, setFiles] = useState<FileEntry[]>(initialCache.files ?? []);
  const [fileSearch, setFileSearch] = useState('');
  const [loadingFiles, setLoadingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Gallery state
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [galleryLimit, setGalleryLimit] = useState(200);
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
  const [notifications, setNotifications] = useState<PhoneNotification[]>(
    initialCache.notifications ?? []
  );
  const [notifSearch, setNotifSearch] = useState('');

  // Location state
  const [location, setLocation] = useState<PhoneLocation | null>(initialCache.location ?? null);
  const [loadingLocation, setLoadingLocation] = useState(false);
  const [liveLocation, setLiveLocation] = useState(true);

  // Call logs state
  const [callLogs, setCallLogs] = useState<CallLogEntry[]>(initialCache.callLogs ?? []);
  const [callSearch, setCallSearch] = useState('');
  const [loadingCalls, setLoadingCalls] = useState(false);

  // SMS state
  const [smsList, setSmsList] = useState<SmsEntry[]>(initialCache.smsList ?? []);
  const [smsSearch, setSmsSearch] = useState('');
  const [smsTo, setSmsTo] = useState('');
  const [smsBody, setSmsBody] = useState('');
  const [loadingSms, setLoadingSms] = useState(false);

  // Contacts state
  const [contacts, setContacts] = useState<ContactEntry[]>(initialCache.contacts ?? []);
  const [contactSearch, setContactSearch] = useState('');
  const [loadingContacts, setLoadingContacts] = useState(false);

  // Tools / Calendar / Apps state
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>(
    initialCache.calendarEvents ?? []
  );
  const [installedApps, setInstalledApps] = useState<InstalledApp[]>(
    initialCache.installedApps ?? []
  );
  const [clipText, setClipText] = useState('');
  const [openUrlInput, setOpenUrlInput] = useState('');
  const [isRinging, setIsRinging] = useState(false);
  const [moduleHealth, setModuleHealth] = useState<Record<string, ModuleHealthEntry>>(
    initialCache.moduleHealth ?? {}
  );

  const wsRef = useRef<WebSocket | null>(null);
  const wantConnectedRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const thumbQueueRef = useRef<string[]>([]);
  const thumbInFlightRef = useRef(0);
  const lastAutoFetchRef = useRef(0);

  const pumpThumbQueue = useCallback((ws: WebSocket | null) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    while (thumbInFlightRef.current < 3 && thumbQueueRef.current.length > 0) {
      const id = thumbQueueRef.current.shift();
      if (!id) break;
      thumbInFlightRef.current += 1;
      ws.send(
        JSON.stringify({
          type: 'get_media_thumb',
          id,
          requestId: crypto.randomUUID(),
        })
      );
    }
  }, []);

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

  const refreshGallery = useCallback(
    (customLimit?: number) => {
      setLoadingGallery(true);
      sendCmd({ type: 'list_gallery', limit: customLimit ?? galleryLimit });
    },
    [galleryLimit, sendCmd]
  );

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

  const refreshSms = useCallback(() => {
    setLoadingSms(true);
    sendCmd({ type: 'get_sms' });
  }, [sendCmd]);

  const refreshContacts = useCallback(() => {
    setLoadingContacts(true);
    sendCmd({ type: 'get_contacts' });
  }, [sendCmd]);

  const refreshTools = useCallback(() => {
    sendCmd({ type: 'get_device_info' });
    sendCmd({ type: 'get_calendar' });
    sendCmd({ type: 'get_apps' });
  }, [sendCmd]);

  const refreshActivityLogs = useCallback(() => {
    sendCmd({ type: 'get_activity_logs' });
  }, [sendCmd]);

  const playPcmChunk = useCallback((base64: string, sampleRate: number) => {
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContext({ sampleRate });
        nextPlayTimeRef.current = audioCtxRef.current.currentTime;
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const bin = atob(base64);
      const samples = Math.floor(bin.length / 2);
      if (samples === 0) return;

      const floatBuf = new Float32Array(samples);
      for (let i = 0; i < samples; i++) {
        const lo = bin.charCodeAt(i * 2);
        const hi = bin.charCodeAt(i * 2 + 1);
        let val = (hi << 8) | lo;
        if (val >= 0x8000) val -= 0x10000;
        floatBuf[i] = val / 32768;
      }

      const audioBuf = ctx.createBuffer(1, samples, sampleRate);
      audioBuf.copyToChannel(floatBuf, 0);
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);

      const now = ctx.currentTime;
      if (nextPlayTimeRef.current < now) {
        nextPlayTimeRef.current = now + 0.04;
      }
      src.start(nextPlayTimeRef.current);
      nextPlayTimeRef.current += audioBuf.duration;
    } catch {
      // Ignore audio decode glitches
    }
  }, []);

  const disconnect = useCallback(() => {
    wantConnectedRef.current = false;
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    wsRef.current?.close();
    wsRef.current = null;
    setRelayConnected(false);
    setDeviceOnline(false);
    setScreenFrame(null);
    setShowSettings(true);
  }, []);

  const connect = useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close();
      wantConnectedRef.current = true;
      setErrorMsg(null);

      const trimmedId = deviceId.trim();
      localStorage.setItem('mrc_relay', relayUrl);
      localStorage.setItem('mrc_deviceId', trimmedId);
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
            if (msg.deviceOnline) {
              setShowSettings(false);
              ws.send(JSON.stringify({ type: 'get_device_info', requestId: crypto.randomUUID() }));
            }
            break;
          case 'device_status':
            setDeviceOnline(msg.online);
            if (msg.online) {
              setShowSettings(false);
              ws.send(JSON.stringify({ type: 'get_device_info', requestId: crypto.randomUUID() }));
            } else {
              setDeviceInfo(null);
              setScreenFrame(null);
            }
            break;
          case 'device_info':
            setDeviceInfo(msg);
            setIsRinging(msg.isRinging);
            writeCache(deviceId.trim(), { deviceInfo: msg });
            break;
          case 'error':
            setErrorMsg(msg.message);
            setLoadingFiles(false);
            setLoadingGallery(false);
            setLoadingLocation(false);
            setLoadingCalls(false);
            setLoadingSms(false);
            setLoadingContacts(false);
            break;
          case 'files_list':
            setCurrentPath(msg.path);
            setFiles(msg.entries);
            setLoadingFiles(false);
            writeCache(deviceId.trim(), { currentPath: msg.path, files: msg.entries });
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
            thumbQueueRef.current = msg.items
              .filter((item) => !item.thumbBase64)
              .slice(0, 60)
              .map((item) => item.id);
            thumbInFlightRef.current = 0;
            pumpThumbQueue(ws);
            break;
          case 'media_data':
            if (msg.kind === 'thumb') {
              thumbInFlightRef.current = Math.max(0, thumbInFlightRef.current - 1);
              setMediaItems((prev) =>
                prev.map((m) =>
                  m.id === msg.id ? { ...m, thumbBase64: msg.dataBase64 } : m
                )
              );
              pumpThumbQueue(ws);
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
            writeCache(deviceId.trim(), { notifications: msg.items });
            break;
          case 'notification_event':
            setNotifications((prev) => {
              const next = [msg.item, ...prev].slice(0, 200);
              writeCache(deviceId.trim(), { notifications: next });
              return next;
            });
            break;
          case 'location_data': {
            const loc = {
              latitude: msg.latitude,
              longitude: msg.longitude,
              accuracy: msg.accuracy,
              provider: msg.provider,
              timestamp: msg.timestamp,
            };
            setLocation(loc);
            setLoadingLocation(false);
            writeCache(deviceId.trim(), { location: loc });
            break;
          }
          case 'call_logs_history':
            setCallLogs(msg.items);
            setLoadingCalls(false);
            writeCache(deviceId.trim(), { callLogs: msg.items });
            break;
          case 'call_log_event':
            setCallLogs((prev) => {
              const next = [msg.item, ...prev.filter((c) => c.id !== msg.item.id)].slice(0, 200);
              writeCache(deviceId.trim(), { callLogs: next });
              return next;
            });
            break;
          case 'sms_history':
            setSmsList(msg.items);
            setLoadingSms(false);
            writeCache(deviceId.trim(), { smsList: msg.items });
            break;
          case 'sms_event':
            setSmsList((prev) => {
              const next = [msg.item, ...prev].slice(0, 200);
              writeCache(deviceId.trim(), { smsList: next });
              return next;
            });
            break;
          case 'sms_sent_ack':
            if (msg.ok) {
              setInfoMsg(`SMS sent to ${msg.address}`);
              setSmsBody('');
              setSmsList((prev) => [
                {
                  id: `sent_${msg.date}`,
                  address: msg.address,
                  body: msg.body,
                  date: msg.date,
                  box: 'sent',
                },
                ...prev,
              ]);
            }
            break;
          case 'contacts_list':
            setContacts(msg.items);
            setLoadingContacts(false);
            writeCache(deviceId.trim(), { contacts: msg.items });
            break;
          case 'calendar_list':
            setCalendarEvents(msg.items);
            writeCache(deviceId.trim(), { calendarEvents: msg.items });
            break;
          case 'apps_list':
            setInstalledApps(msg.items);
            writeCache(deviceId.trim(), { installedApps: msg.items });
            break;
          case 'ring_ack':
            setIsRinging(msg.ringing);
            break;
          case 'clipboard_ack':
            setInfoMsg('Text copied to phone clipboard');
            setClipText('');
            break;
          case 'open_url_ack':
            setInfoMsg('URL opened on phone');
            setOpenUrlInput('');
            break;
          case 'screen_frame':
            setScreenFrame(msg.dataBase64);
            setScreenStreaming(true);
            frameCountRef.current += 1;
            break;
          case 'screen_state':
            setScreenStreaming(msg.active);
            break;
          case 'camera_frame':
            setCameraFrame(msg.dataBase64);
            setCameraActive(true);
            break;
          case 'mic_chunk':
            setMicActive(true);
            playPcmChunk(msg.dataBase64, msg.sampleRate);
            break;
          case 'camera_state':
            setCameraActive(msg.active);
            if (!msg.active) setCameraFrame(null);
            break;
          case 'mic_state':
            setMicActive(msg.active);
            break;
          case 'activity_logs_history':
            setActivityLogs(msg.items);
            writeCache(deviceId.trim(), { activityLogs: msg.items });
            break;
          case 'activity_event':
            setActivityLogs((prev) => {
              const next = [msg.item, ...prev].slice(0, 250);
              writeCache(deviceId.trim(), { activityLogs: next });
              return next;
            });
            break;
          case 'module_health':
            setModuleHealth(msg.modules);
            writeCache(deviceId.trim(), { moduleHealth: msg.modules });
            break;
        }
      };

      ws.onclose = () => {
        setRelayConnected(false);
        setDeviceOnline(false);
        if (wantConnectedRef.current && reconnectTimerRef.current === null) {
          reconnectTimerRef.current = window.setTimeout(() => {
            reconnectTimerRef.current = null;
            connect();
          }, 3000);
        }
      };

      ws.onerror = () => {
        setErrorMsg('WebSocket connection error. Retrying...');
      };
    },
    [currentPath, deviceId, playPcmChunk, pumpThumbQueue, refreshFiles, relayUrl, token]
  );

  // Staggered auto-fetch once phone comes online (30s cooldown prevents reconnect storms)
  useEffect(() => {
    if (!relayConnected || !deviceOnline) return;
    const now = Date.now();
    if (now - lastAutoFetchRef.current < 30_000) return;
    lastAutoFetchRef.current = now;

    sendCmd({ type: 'get_device_info' });
    refreshActivityLogs();
    refreshLocation();

    const t1 = window.setTimeout(() => {
      refreshNotifications();
      refreshCallLogs();
      refreshSms();
    }, 300);

    const t2 = window.setTimeout(() => {
      refreshFiles(currentPath);
      refreshContacts();
    }, 700);

    const t3 = window.setTimeout(() => {
      refreshGallery(60);
      sendCmd({ type: 'get_calendar' });
      sendCmd({ type: 'get_apps' });
    }, 1200);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relayConnected, deviceOnline]);

  useEffect(() => {
    const fpsTimer = setInterval(() => {
      setScreenFps(frameCountRef.current);
      frameCountRef.current = 0;
    }, 1000);
    return () => clearInterval(fpsTimer);
  }, []);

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

  const handleScreenMouseDown = (e: React.MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragStartRef.current = {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
      time: Date.now(),
    };
  };

  const handleScreenMouseUp = (e: React.MouseEvent<HTMLImageElement>) => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) return;
    if (!interactMode || deviceInfo?.shareLevel !== 'very_high') {
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const endX = (e.clientX - rect.left) / rect.width;
    const endY = (e.clientY - rect.top) / rect.height;
    const dist = Math.hypot(endX - start.x, endY - start.y);

    if (dist < 0.025) {
      setTapRipple({ xPct: endX * 100, yPct: endY * 100, id: Date.now() });
      setTimeout(() => setTapRipple(null), 350);
      sendCmd({ type: 'remote_tap', x: endX, y: endY });
    } else {
      sendCmd({
        type: 'remote_swipe',
        x1: start.x,
        y1: start.y,
        x2: endX,
        y2: endY,
        durationMs: Math.max(120, Math.min(800, Date.now() - start.time)),
      });
    }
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

  const filteredSms = useMemo(() => {
    const q = smsSearch.trim().toLowerCase();
    if (!q) return smsList;
    return smsList.filter(
      (s) => s.address.toLowerCase().includes(q) || s.body.toLowerCase().includes(q)
    );
  }, [smsList, smsSearch]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) => c.name.toLowerCase().includes(q) || c.number.toLowerCase().includes(q)
    );
  }, [contactSearch, contacts]);

  const filteredActivity = useMemo(() => {
    if (activityFilter === 'all') return activityLogs;
    return activityLogs.filter((a) => a.category === activityFilter);
  }, [activityFilter, activityLogs]);

  const brokenModules = useMemo(
    () => Object.entries(moduleHealth).filter(([, info]) => info.status === 'broken'),
    [moduleHealth]
  );

  const canCameraMic = deviceInfo ? deviceInfo.shareLevel !== 'basic' : false;
  const canScreen = deviceInfo?.shareLevel === 'high' || deviceInfo?.shareLevel === 'very_high';
  const canTouch = deviceInfo?.shareLevel === 'very_high';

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
          <div className="nav-section">Monitoring</div>
          <button
            className={`nav-item ${activeTab === 'terminal' ? 'active' : ''}`}
            onClick={() => setActiveTab('terminal')}
          >
            <span className="nav-item-left">
              <Terminal size={17} /> Activity Terminal
            </span>
            {activityLogs.length > 0 && <span className="nav-count">{activityLogs.length}</span>}
          </button>

          <button
            className={`nav-item ${activeTab === 'location' ? 'active' : ''}`}
            onClick={() => setActiveTab('location')}
          >
            <span className="nav-item-left">
              <MapPin size={17} /> Live Map
            </span>
          </button>

          <button
            className={`nav-item ${activeTab === 'tools' ? 'active' : ''}`}
            onClick={() => setActiveTab('tools')}
          >
            <span className="nav-item-left">
              <BatteryCharging size={17} /> Device &amp; Tools
            </span>
          </button>

          <div className="nav-section">Remote Control</div>
          <button
            className={`nav-item ${activeTab === 'screen' ? 'active' : ''}`}
            onClick={() => setActiveTab('screen')}
          >
            <span className="nav-item-left">
              <Monitor size={17} /> Screen &amp; Touch
            </span>
          </button>

          <button
            className={`nav-item ${activeTab === 'camera' ? 'active' : ''}`}
            onClick={() => setActiveTab('camera')}
          >
            <span className="nav-item-left">
              <Camera size={17} /> Camera &amp; Mic
            </span>
          </button>

          <div className="nav-section">Data &amp; Messages</div>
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
            className={`nav-item ${activeTab === 'sms' ? 'active' : ''}`}
            onClick={() => setActiveTab('sms')}
          >
            <span className="nav-item-left">
              <MessageSquare size={17} /> SMS
            </span>
            {smsList.length > 0 && <span className="nav-count">{smsList.length}</span>}
          </button>

          <button
            className={`nav-item ${activeTab === 'contacts' ? 'active' : ''}`}
            onClick={() => setActiveTab('contacts')}
          >
            <span className="nav-item-left">
              <Users size={17} /> Contacts
            </span>
          </button>
        </nav>

        {deviceInfo && (
          <div className="sidebar-footer">
            <strong style={{ color: 'var(--text)' }}>{deviceInfo.model}</strong>
            <span>
              Battery: {deviceInfo.batteryPct}% {deviceInfo.isCharging ? '(Charging)' : ''}
            </span>
            <span>Network: {deviceInfo.networkType}</span>
            <span>Mode: {deviceInfo.shareLevel.toUpperCase()}</span>
          </div>
        )}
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
              {deviceInfo && (
                <span className="pill ok">
                  Share: {deviceInfo.shareLevel.toUpperCase()}
                </span>
              )}
              {brokenModules.length > 0 && (
                <button
                  type="button"
                  className="pill err"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setActiveTab('tools')}
                >
                  <span className="dot" />
                  Broken ({brokenModules.length}): {brokenModules.map(([k]) => k).join(', ')}
                </button>
              )}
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

          {infoMsg && (
            <div className="pill ok" style={{ justifyContent: 'space-between', padding: '10px 14px', borderRadius: 10 }}>
              <span>{infoMsg}</span>
              <button className="secondary" onClick={() => setInfoMsg(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          {!deviceOnline && (
            <div className="pill warn" style={{ justifyContent: 'space-between', padding: '10px 14px', borderRadius: 10 }}>
              <span>
                {relayConnected
                  ? 'Phone is offline — showing cached session data. Waiting for phone to reconnect...'
                  : 'Not connected to relay — showing cached session data. Click Connect above.'}
              </span>
            </div>
          )}

          {!deviceOnline &&
          activityLogs.length === 0 &&
          notifications.length === 0 &&
          callLogs.length === 0 &&
          smsList.length === 0 &&
          files.length === 0 ? (
            <div className="empty-card">
              <Smartphone size={36} />
              <strong style={{ color: 'var(--text)', fontSize: '1.05rem' }}>
                {relayConnected
                  ? 'Waiting for your Android phone...'
                  : 'Connect to your Relay Server'}
              </strong>
              <span>
                {relayConnected
                  ? 'Open Companion on your phone, tap Start Service, and pick Basic, Mid, High, or Very High.'
                  : 'Verify your Relay URL, Device ID, and Token above, then click Connect.'}
              </span>
            </div>
          ) : activeTab === 'terminal' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">Live Activity Terminal ({filteredActivity.length})</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="secondary" onClick={() => setActivityLogs([])}>
                    Clear
                  </button>
                  <button className="secondary" onClick={refreshActivityLogs}>
                    <RefreshCw size={15} /> Sync Logs
                  </button>
                </div>
              </div>

              <div className="chip-group">
                {['all', 'screen', 'app', 'motion', 'call', 'power', 'camera', 'mic', 'system'].map((cat) => (
                  <button
                    key={cat}
                    className={`chip ${activityFilter === cat ? 'active' : ''}`}
                    onClick={() => setActivityFilter(cat)}
                  >
                    {cat.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className="terminal-box">
                {filteredActivity.length === 0 ? (
                  <span style={{ color: '#6b7690' }}>
                    Waiting for device events (screen on/off, unlock, app opens, calls, motion, charger, shutdown)...
                  </span>
                ) : (
                  filteredActivity.map((ev) => (
                    <div key={ev.id} className="terminal-line">
                      <span className="terminal-time">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        className="terminal-tag"
                        style={{
                          color:
                            ev.category === 'motion'
                              ? '#2ecc71'
                              : ev.category === 'screen'
                              ? '#f39c12'
                              : ev.category === 'call'
                              ? '#ff7b72'
                              : '#4f8cff',
                        }}
                      >
                        [{ev.category}]
                      </span>
                      <span>{ev.message}</span>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : activeTab === 'camera' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">
                  Live Camera &amp; Microphone ({deviceInfo?.shareLevel.toUpperCase() || 'BASIC'})
                </h2>
                <div className="status-group">
                  <span className={`pill ${cameraActive ? 'ok' : ''}`}>
                    <span className="dot" />
                    Camera: {cameraActive ? 'LIVE' : 'OFF'}
                  </span>
                  <span className={`pill ${micActive ? 'ok' : ''}`}>
                    <span className="dot" />
                    Mic: {micActive ? 'LIVE' : 'OFF'}
                  </span>
                </div>
              </div>

              <div className="toolbar-row">
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {cameraActive ? (
                    <button onClick={() => sendCmd({ type: 'stop_camera' })}>
                      <Camera size={15} /> Stop Camera
                    </button>
                  ) : (
                    <button onClick={() => sendCmd({ type: 'start_camera', facing: cameraFacing })}>
                      <Camera size={15} /> Start Camera
                    </button>
                  )}
                  <button
                    className="secondary"
                    onClick={() => {
                      const next = cameraFacing === 'back' ? 'front' : 'back';
                      setCameraFacing(next);
                      if (cameraActive) sendCmd({ type: 'start_camera', facing: next });
                    }}
                  >
                    <SwitchCamera size={15} /> Lens: {cameraFacing === 'back' ? 'Back' : 'Front'}
                  </button>
                  {micActive ? (
                    <button onClick={() => sendCmd({ type: 'stop_mic' })}>
                      <MicOff size={15} /> Stop Mic
                    </button>
                  ) : (
                    <button className="secondary" onClick={() => sendCmd({ type: 'start_mic' })}>
                      <Mic size={15} /> Start Mic
                    </button>
                  )}
                </div>
              </div>

              {!canCameraMic ? (
                <div className="empty-card">
                  <Camera size={36} />
                  <strong style={{ color: 'var(--text)' }}>Mid, High, or Very High Mode Required</strong>
                  <span>
                    On your phone, tap Start Service and choose <strong>Mid</strong> (or higher) to
                    enable on-demand Camera and Microphone streaming.
                  </span>
                </div>
              ) : !cameraFrame ? (
                <div className="empty-card">
                  <Camera size={36} />
                  <span>
                    Click <strong>Start Camera</strong> to view live video or{' '}
                    <strong>Listen Mic</strong> to stream live audio from your phone.
                  </span>
                </div>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'center' }}>
                  <img
                    src={`data:image/jpeg;base64,${cameraFrame}`}
                    alt="Live Phone Camera"
                    style={{
                      maxHeight: '68vh',
                      maxWidth: '100%',
                      borderRadius: 12,
                      border: '2px solid var(--border)',
                    }}
                  />
                </div>
              )}
            </>
          ) : activeTab === 'screen' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">
                  Screen &amp; Remote Control ({deviceInfo?.shareLevel.toUpperCase() || 'BASIC'})
                </h2>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {screenFrame && (
                    <span className="pill ok">
                      <span className="dot" /> {screenFps} FPS
                    </span>
                  )}
                  {canScreen && (
                    screenStreaming ? (
                      <button
                        className="secondary"
                        onClick={() => sendCmd({ type: 'stop_screen' })}
                      >
                        Pause Stream
                      </button>
                    ) : (
                      <button onClick={() => sendCmd({ type: 'start_screen' })}>
                        Resume Stream
                      </button>
                    )
                  )}
                  {canTouch && (
                    <div className="chip-group">
                      <button
                        className={`chip ${!interactMode ? 'active' : ''}`}
                        onClick={() => setInteractMode(false)}
                      >
                        Just View
                      </button>
                      <button
                        className={`chip ${interactMode ? 'active' : ''}`}
                        onClick={() => setInteractMode(true)}
                      >
                        Interact
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {canTouch && interactMode && (
                <div className="toolbar-row">
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'back' })}
                    >
                      Back
                    </button>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'home' })}
                    >
                      Home
                    </button>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'recents' })}
                    >
                      Recents
                    </button>
                    <button
                      className="secondary"
                      onClick={() => sendCmd({ type: 'remote_nav', action: 'notifications' })}
                    >
                      Shade
                    </button>
                  </div>
                </div>
              )}

              {!screenFrame ? (
                <div className="empty-card">
                  <Monitor size={36} />
                  <strong style={{ color: 'var(--text)' }}>
                    {!canScreen
                      ? 'Screen Mirroring requires High or Very High Mode'
                      : 'Waiting for screen frames...'}
                  </strong>
                  <span>
                    On your phone, tap Start Service and choose <strong>High</strong> (Screen
                    Mirroring) or <strong>Very High</strong> (Screen Mirroring + Remote Touch).
                  </span>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <div style={{ position: 'relative', display: 'inline-block' }}>
                    <img
                      src={`data:image/jpeg;base64,${screenFrame}`}
                      alt="Live Phone Screen"
                      draggable={false}
                      onMouseDown={handleScreenMouseDown}
                      onMouseUp={handleScreenMouseUp}
                      style={{
                        maxHeight: '70vh',
                        maxWidth: '100%',
                        borderRadius: 16,
                        border: '2px solid var(--border)',
                        cursor: canTouch && interactMode ? 'crosshair' : 'default',
                        userSelect: 'none',
                        display: 'block',
                      }}
                    />
                    {tapRipple && (
                      <span
                        key={tapRipple.id}
                        style={{
                          position: 'absolute',
                          left: `${tapRipple.xPct}%`,
                          top: `${tapRipple.yPct}%`,
                          width: 22,
                          height: 22,
                          marginLeft: -11,
                          marginTop: -11,
                          borderRadius: '50%',
                          border: '2px solid #4f8cff',
                          background: 'rgba(79, 140, 255, 0.35)',
                          pointerEvents: 'none',
                        }}
                      />
                    )}
                  </div>
                  <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                    {canTouch && interactMode
                      ? 'Interact Mode: Click to tap or drag to swipe directly on the screen.'
                      : 'View-Only Mode: Watching live screen without sending touches.'}
                  </span>
                </div>
              )}
            </>
          ) : activeTab === 'gallery' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">Gallery ({filteredMedia.length})</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="secondary"
                    onClick={() => {
                      const next = galleryLimit + 300;
                      setGalleryLimit(next);
                      refreshGallery(next);
                    }}
                    disabled={loadingGallery}
                  >
                    Load More
                  </button>
                  <button className="secondary" onClick={() => refreshGallery()} disabled={loadingGallery}>
                    <RefreshCw size={15} /> Refresh
                  </button>
                </div>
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
          ) : activeTab === 'sms' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">SMS Messages ({filteredSms.length})</h2>
                <button className="secondary" onClick={refreshSms} disabled={loadingSms}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>

              <form
                className="notif-card"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendCmd({ type: 'send_sms', address: smsTo.trim(), body: smsBody.trim() });
                }}
                style={{ gap: 10 }}
              >
                <strong style={{ fontSize: '0.92rem' }}>Send SMS</strong>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    placeholder="Phone number (e.g. +1234567890)"
                    value={smsTo}
                    onChange={(e) => setSmsTo(e.target.value)}
                    style={{ flex: '1 1 200px' }}
                  />
                  <input
                    type="text"
                    placeholder="Message text..."
                    value={smsBody}
                    onChange={(e) => setSmsBody(e.target.value)}
                    style={{ flex: '2 1 320px' }}
                  />
                  <button type="submit">
                    <Send size={15} /> Send
                  </button>
                </div>
              </form>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    placeholder="Search number or text..."
                    value={smsSearch}
                    onChange={(e) => setSmsSearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingSms && smsList.length === 0 ? (
                <div className="empty-card">Loading SMS messages...</div>
              ) : filteredSms.length === 0 ? (
                <div className="empty-card">No SMS messages found or SMS permission not granted.</div>
              ) : (
                <div className="notif-list">
                  {filteredSms.map((s) => (
                    <div key={s.id} className="notif-card">
                      <div className="notif-header">
                        <span className="app-tag">
                          {s.box === 'sent' ? 'Sent to ' : 'From '}
                          {s.address}
                        </span>
                        <span>{new Date(s.date).toLocaleString()}</span>
                      </div>
                      <div className="notif-text">{s.body}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeTab === 'contacts' ? (
            <>
              <div className="section-header">
                <h2 className="section-title">Contacts ({filteredContacts.length})</h2>
                <button className="secondary" onClick={refreshContacts} disabled={loadingContacts}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>

              <div className="toolbar-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    placeholder="Search contact name or number..."
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                  />
                </div>
              </div>

              {loadingContacts && contacts.length === 0 ? (
                <div className="empty-card">Loading contacts...</div>
              ) : filteredContacts.length === 0 ? (
                <div className="empty-card">No contacts found or Contacts permission not granted.</div>
              ) : (
                <div className="file-list">
                  {filteredContacts.map((c) => (
                    <div key={c.id} className="file-row">
                      <div className="file-main" style={{ cursor: 'default' }}>
                        <Users size={18} color="#4f8cff" />
                        <div>
                          <div className="file-name">{c.name}</div>
                          <div className="file-meta">{c.number}</div>
                        </div>
                      </div>
                      <button
                        className="secondary"
                        onClick={() => {
                          setSmsTo(c.number);
                          setActiveTab('sms');
                        }}
                      >
                        <MessageSquare size={14} /> SMS
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeTab === 'location' ? (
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
          ) : (
            <>
              <div className="section-header">
                <h2 className="section-title">Device Health &amp; Tools</h2>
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
                    <div className="stat-label">Storage Free</div>
                    <div className="stat-value">
                      {formatBytes(deviceInfo.storageFreeBytes)} /{' '}
                      {formatBytes(deviceInfo.storageTotalBytes)}
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">Find My Phone Ring</div>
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
                    </div>
                  </div>
                </div>
              )}

              {Object.keys(moduleHealth).length > 0 && (
                <div className="notif-card" style={{ gap: 10 }}>
                  <strong>Module Health (Isolated Self-Healing)</strong>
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
                    placeholder="Text to copy to phone clipboard..."
                    value={clipText}
                    onChange={(e) => setClipText(e.target.value)}
                    style={{ flex: '2 1 260px' }}
                  />
                  <button
                    className="secondary"
                    onClick={() => clipText.trim() && sendCmd({ type: 'set_clipboard', text: clipText })}
                  >
                    <Clipboard size={15} /> Copy to Phone
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    type="text"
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
                    <ExternalLink size={15} /> Open on Phone
                  </button>
                </div>
              </div>

              <div className="notif-card" style={{ gap: 8 }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Calendar size={16} /> Upcoming Calendar Events ({calendarEvents.length})
                </strong>
                {calendarEvents.length === 0 ? (
                  <span style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>
                    No upcoming events or Calendar permission not granted.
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
                <strong>Installed User Apps ({installedApps.filter((a) => !a.isSystem).length})</strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {installedApps
                    .filter((a) => !a.isSystem)
                    .slice(0, 50)
                    .map((app) => (
                      <span key={app.packageName} className="app-tag">
                        {app.name}
                      </span>
                    ))}
                </div>
              </div>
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
