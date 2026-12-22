import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Download, Settings, Smartphone, X } from 'lucide-react';
import type {
  ActivityLogEntry,
  BufferedCameraFrame,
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
import type { GalleryFilter, Tab } from './components/tabs/Tab';
import ActivityTab from './components/tabs/ActivityTab';
import CameraTab from './components/tabs/CameraTab';
import SmoothVideoTab from './components/tabs/SmoothVideoTab';
import ScreenTab from './components/tabs/ScreenTab';
import GalleryTab from './components/tabs/GalleryTab';
import StorageTab from './components/tabs/StorageTab';
import NotificationsTab from './components/tabs/NotificationsTab';
import CallsTab from './components/tabs/CallsTab';
import MessagesTab from './components/tabs/MessagesTab';
import ContactsTab from './components/tabs/ContactsTab';
import LocationTab from './components/tabs/LocationTab';
import ToolsTab from './components/tabs/ToolsTab';
import Sidebar from './components/Sidebar';
import {
  decryptEnvelope,
  deriveAesKey,
  deriveRelayAuthToken,
  encryptEnvelope,
} from './e2ee';

const STORAGE_ROOT = '/storage/emulated/0';
interface BufferedMicChunk {
  id: number;
  dataBase64: string;
  receivedAt: number;
  sampleRate: number;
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
  mediaItems?: MediaItem[];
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

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

const DEFAULT_RELAY_URL = 'wss://phone-control-fn58.onrender.com';
const LOCAL_DEV_DEVICE_ID = import.meta.env.VITE_DEFAULT_DEVICE_ID || '';
const LOCAL_DEV_TOKEN = import.meta.env.VITE_DEFAULT_TOKEN || '';

function getInitialDeviceId(): string {
  return localStorage.getItem('mrc_deviceId') || LOCAL_DEV_DEVICE_ID;
}

function getInitialToken(): string {
  return localStorage.getItem('mrc_token') || LOCAL_DEV_TOKEN;
}

export default function App() {
  const [relayUrl, setRelayUrl] = useState(
    () => localStorage.getItem('mrc_relay') || DEFAULT_RELAY_URL
  );
  const [deviceId, setDeviceId] = useState(getInitialDeviceId);
  const [token, setToken] = useState(getInitialToken);

  const initialId = useMemo(getInitialDeviceId, []);
  const initialCache = useMemo(() => readCache(initialId), [initialId]);

  const [relayConnected, setRelayConnected] = useState(false);
  const [relayConnecting, setRelayConnecting] = useState(false);
  const [deviceOnline, setDeviceOnline] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(initialCache.deviceInfo ?? null);
  const [showSettings, setShowSettings] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>(
    () => (sessionStorage.getItem('mrc_active_tab') as Tab | null) || 'terminal'
  );
  const activeTabRef = useRef<Tab>(activeTab);

  useEffect(() => {
    try {
      sessionStorage.setItem('mrc_active_tab', activeTab);
    } catch {
      // Ignore storage restrictions
    }
  }, [activeTab]);

  // Camera & Mic state
  const [screenFrame, setScreenFrame] = useState<string | null>(null);
  const [screenStreaming, setScreenStreaming] = useState(false);
  const [interactMode, setInteractMode] = useState(true);
  const [screenFps, setScreenFps] = useState(0);
  const [tapRipple, setTapRipple] = useState<{ xPct: number; yPct: number; id: number } | null>(
    null
  );
  const frameCountRef = useRef(0);
  const dragStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'back' | 'front'>('back');
  const [cameraFrame, setCameraFrame] = useState<string | null>(null);
  const cameraFrameBufferRef = useRef<BufferedCameraFrame[]>([]);
  const cameraFrameSequenceRef = useRef(0);
  const [micActive, setMicActive] = useState(false);
  const [intruderPhoto, setIntruderPhoto] = useState<{ dataBase64: string; timestamp: number } | null>(null);
  const [talkingToPhone, setTalkingToPhone] = useState(false);
  const talkStreamRef = useRef<MediaStream | null>(null);
  const talkCtxRef = useRef<AudioContext | null>(null);
  const talkProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const talkSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const [smoothVideoDelaySeconds, setSmoothVideoDelaySeconds] = useState(10);
  const [smoothCameraBufferReady, setSmoothCameraBufferReady] = useState(false);
  const [smoothAudioSyncReady, setSmoothAudioSyncReady] = useState(false);
  const cameraActiveRef = useRef(false);
  const smoothCameraBufferReadyRef = useRef(false);
  const smoothVideoDelayRef = useRef(smoothVideoDelaySeconds);
  const micChunkBufferRef = useRef<BufferedMicChunk[]>([]);
  const micChunkSequenceRef = useRef(0);
  const micPlaybackCursorRef = useRef(0);
  const lastAudioDrainAtRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const delayedAudioSourcesRef = useRef(new Set<{ source: AudioBufferSourceNode; gain: GainNode }>());

  useEffect(() => {
    activeTabRef.current = activeTab;
    smoothVideoDelayRef.current = smoothVideoDelaySeconds;
    const frames = cameraFrameBufferRef.current;
    const spanSeconds = frames.length > 1
      ? (frames[frames.length - 1].receivedAt - frames[0].receivedAt) / 1000
      : 0;
    const ready = cameraActiveRef.current && spanSeconds >= smoothVideoDelaySeconds;
    smoothCameraBufferReadyRef.current = ready;
    setSmoothCameraBufferReady(ready);
  }, [activeTab, smoothVideoDelaySeconds]);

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
  const [mediaItems, setMediaItems] = useState<MediaItem[]>(initialCache.mediaItems ?? []);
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
  const [isTorchBlinking, setIsTorchBlinking] = useState(false);
  const [moduleHealth, setModuleHealth] = useState<Record<string, ModuleHealthEntry>>(
    initialCache.moduleHealth ?? {}
  );

  const wsRef = useRef<WebSocket | null>(null);
  const e2eeKeyRef = useRef<CryptoKey | null>(null);
  const wantConnectedRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const thumbQueueRef = useRef<string[]>([]);
  const thumbInFlightRef = useRef(0);
  const lastAutoFetchRef = useRef(0);

  const sendEncrypted = useCallback((ws: WebSocket | null, payload: Record<string, unknown>) => {
    const key = e2eeKeyRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !key) return;
    void encryptEnvelope(JSON.stringify(payload), key).then((envelope) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(envelope);
      }
    });
  }, []);

  const pumpThumbQueue = useCallback((ws: WebSocket | null) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    while (thumbInFlightRef.current < 3 && thumbQueueRef.current.length > 0) {
      const id = thumbQueueRef.current.shift();
      if (!id) break;
      thumbInFlightRef.current += 1;
      sendEncrypted(ws, {
        type: 'get_media_thumb',
        id,
        requestId: createRequestId(),
      });
    }
  }, [sendEncrypted]);

  const sendCmd = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setErrorMsg('Not connected to relay server');
      return;
    }
    setErrorMsg(null);
    if (payload.type === 'start_camera') cameraFrameBufferRef.current = [];
    sendEncrypted(ws, { ...payload, requestId: createRequestId() });
  }, [sendEncrypted]);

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

  const playPcmChunk = useCallback((base64: string, sampleRate: number, trackedForSync = false) => {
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
      const gain = ctx.createGain();
      src.connect(gain);
      gain.connect(ctx.destination);

      const now = ctx.currentTime;
      const earliestStart = now + 0.04;
      if (nextPlayTimeRef.current < earliestStart) {
        nextPlayTimeRef.current = earliestStart;
      }
      const trackedSource = { source: src, gain };
      if (trackedForSync) delayedAudioSourcesRef.current.add(trackedSource);
      src.onended = () => delayedAudioSourcesRef.current.delete(trackedSource);
      src.start(nextPlayTimeRef.current);
      nextPlayTimeRef.current += audioBuf.duration;
    } catch {
      // Ignore audio decode glitches
    }
  }, []);

  const cancelDelayedAudio = useCallback(() => {
    const ctx = audioCtxRef.current;
    const now = ctx?.currentTime ?? 0;
    delayedAudioSourcesRef.current.forEach(({ source, gain }) => {
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.02);
        source.stop(now + 0.025);
      } catch {
        // A source may have ended between the state change and cleanup.
      }
    });
    delayedAudioSourcesRef.current.clear();
    if (ctx) nextPlayTimeRef.current = ctx.currentTime + 0.04;
  }, []);

  useEffect(() => {
    const shouldDelayAudio = activeTab === 'smooth-video' && cameraActive && micActive && smoothCameraBufferReady;
    if (!shouldDelayAudio) {
      setSmoothAudioSyncReady(false);
      micPlaybackCursorRef.current = micChunkSequenceRef.current;
      cancelDelayedAudio();
      return;
    }

    cancelDelayedAudio();
    setSmoothAudioSyncReady(false);
    const chunks = micChunkBufferRef.current;
    const targetTime = performance.now() - smoothVideoDelaySeconds * 1000;
    let startIndex = -1;
    for (let index = chunks.length - 1; index >= 0; index -= 1) {
      if (chunks[index].receivedAt <= targetTime) {
        startIndex = index;
        break;
      }
    }
    micPlaybackCursorRef.current = startIndex >= 0
      ? chunks[startIndex].id - 1
      : chunks.length > 0
        ? chunks[0].id - 1
        : micChunkSequenceRef.current;
    lastAudioDrainAtRef.current = performance.now();
    const playbackTimer = window.setInterval(() => {
      const now = performance.now();
      const dueTime = now - smoothVideoDelayRef.current * 1000;
      const pending = micChunkBufferRef.current;
      if (now - lastAudioDrainAtRef.current > 500) {
        for (let index = pending.length - 1; index >= 0; index -= 1) {
          if (pending[index].receivedAt <= dueTime) {
            micPlaybackCursorRef.current = pending[index].id - 1;
            break;
          }
        }
      }
      lastAudioDrainAtRef.current = now;
      for (const chunk of pending) {
        if (chunk.id <= micPlaybackCursorRef.current) continue;
        if (chunk.receivedAt > dueTime) break;
        micPlaybackCursorRef.current = chunk.id;
        playPcmChunk(chunk.dataBase64, chunk.sampleRate, true);
        setSmoothAudioSyncReady(true);
      }
    }, 10);

    return () => window.clearInterval(playbackTimer);
  }, [activeTab, cameraActive, micActive, smoothCameraBufferReady, smoothVideoDelaySeconds, cancelDelayedAudio, playPcmChunk]);

  const stopTalking = useCallback(() => {
    try {
      talkProcessorRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    try {
      talkSourceRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    talkProcessorRef.current = null;
    talkSourceRef.current = null;
    if (talkStreamRef.current) {
      talkStreamRef.current.getTracks().forEach((t) => t.stop());
      talkStreamRef.current = null;
    }
    if (talkCtxRef.current) {
      talkCtxRef.current.close().catch(() => {});
      talkCtxRef.current = null;
    }
    setTalkingToPhone(false);
    sendCmd({ type: 'stop_speaker' });
  }, [sendCmd]);

  const startTalking = useCallback(async () => {
    if (talkStreamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const targetRate = 16000;
      const ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const inputRate = ctx.sampleRate;
      const ratio = inputRate / targetRate;
      const pcmAcc: number[] = [];
      const chunkSamples = 3200; // 200ms at 16kHz

      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        if (ratio === 1) {
          for (let i = 0; i < input.length; i++) {
            const s = Math.max(-1, Math.min(1, input[i]));
            pcmAcc.push(s < 0 ? s * 0x8000 : s * 0x7fff);
          }
        } else {
          const outLen = Math.floor(input.length / ratio);
          for (let i = 0; i < outLen; i++) {
            const idx = Math.min(input.length - 1, Math.floor(i * ratio));
            const s = Math.max(-1, Math.min(1, input[idx]));
            pcmAcc.push(s < 0 ? s * 0x8000 : s * 0x7fff);
          }
        }

        while (pcmAcc.length >= chunkSamples) {
          const slice = pcmAcc.splice(0, chunkSamples);
          const bytes = new Uint8Array(slice.length * 2);
          const view = new DataView(bytes.buffer);
          for (let i = 0; i < slice.length; i++) {
            view.setInt16(i * 2, slice[i], true);
          }
          let binary = '';
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          sendCmd({
            type: 'speaker_chunk',
            dataBase64: btoa(binary),
            sampleRate: targetRate,
          });
        }
      };

      // Connect through a zero-gain node so ScriptProcessorNode fires without local echo
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      talkStreamRef.current = stream;
      talkCtxRef.current = ctx;
      talkProcessorRef.current = processor;
      talkSourceRef.current = source;
      setTalkingToPhone(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(`Could not access PC microphone: ${msg}`);
      stopTalking();
    }
  }, [sendCmd, stopTalking]);

  useEffect(() => () => stopTalking(), [stopTalking]);

  const disconnect = useCallback(() => {
    stopTalking();
    wantConnectedRef.current = false;
    try {
      sessionStorage.removeItem('mrc_session_connected');
    } catch {
      // Ignore storage restrictions
    }
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    wsRef.current?.close();
    wsRef.current = null;
    setRelayConnected(false);
    setDeviceOnline(false);
    setShowSettings(true);
  }, [stopTalking]);

  const connect = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close();
      wantConnectedRef.current = true;
      try {
        sessionStorage.setItem('mrc_session_connected', 'true');
      } catch {
        // Ignore storage restrictions
      }
      setErrorMsg(null);

      const trimmedRelayUrl = relayUrl.trim();
      let parsedRelayUrl: URL;
      try {
        parsedRelayUrl = new URL(trimmedRelayUrl);
      } catch {
        setRelayConnecting(false);
        setShowSettings(true);
        setErrorMsg('Enter a valid relay URL beginning with ws:// or wss://.');
        return;
      }
      if (parsedRelayUrl.protocol !== 'ws:' && parsedRelayUrl.protocol !== 'wss:') {
        setRelayConnecting(false);
        setShowSettings(true);
        setErrorMsg('Relay URL must use ws:// or wss://.');
        return;
      }

      const trimmedId = deviceId.trim();
      const trimmedToken = token.trim();
      if (!trimmedId || !trimmedToken) {
        wantConnectedRef.current = false;
        setRelayConnecting(false);
        setShowSettings(true);
        setErrorMsg('Enter your Device ID and Pairing Token to connect.');
        return;
      }
      try {
        localStorage.setItem('mrc_relay', trimmedRelayUrl);
        localStorage.setItem('mrc_deviceId', trimmedId);
        localStorage.setItem('mrc_token', trimmedToken);
      } catch {
        // A storage restriction should not prevent a live connection attempt.
      }

      setRelayConnecting(true);
      let relayAuthToken = '';
      try {
        const [authTok, aesKey] = await Promise.all([
          deriveRelayAuthToken(trimmedToken),
          deriveAesKey(trimmedToken, trimmedId),
        ]);
        relayAuthToken = authTok;
        e2eeKeyRef.current = aesKey;
      } catch {
        setRelayConnecting(false);
        setShowSettings(true);
        setErrorMsg('Web Crypto E2EE initialization failed in this browser context.');
        return;
      }

      let ws: WebSocket;
      try {
        ws = new WebSocket(trimmedRelayUrl);
      } catch {
        setRelayConnecting(false);
        setShowSettings(true);
        setErrorMsg('Could not start the relay connection. Check the relay URL and try again.');
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            role: 'client',
            deviceId: trimmedId,
            token: relayAuthToken,
          })
        );
      };

      ws.onmessage = async (event) => {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(event.data as string) as Record<string, unknown>;
        } catch {
          return;
        }

        let msg: ServerMessage;
        if (parsed.type === 'e2ee') {
          const key = e2eeKeyRef.current;
          if (!key) return;
          const plain = await decryptEnvelope(
            String(parsed.iv ?? ''),
            String(parsed.ct ?? ''),
            key
          );
          if (!plain) {
            setErrorMsg('E2EE decryption failed — check that Phone & PC use the same secret token.');
            return;
          }
          try {
            msg = JSON.parse(plain) as ServerMessage;
          } catch {
            return;
          }
        } else {
          msg = parsed as unknown as ServerMessage;
        }

        switch (msg.type) {
          case 'auth_ok':
            setRelayConnecting(false);
            setRelayConnected(true);
            setDeviceOnline(Boolean(msg.deviceOnline));
            if (msg.deviceOnline) {
              sendEncrypted(ws, { type: 'get_device_info', requestId: createRequestId() });
            }
            break;
          case 'device_status':
            setDeviceOnline(msg.online);
            if (msg.online) {
              sendEncrypted(ws, { type: 'get_device_info', requestId: createRequestId() });
            } else {
              setDeviceInfo(null);
            }
            break;
          case 'device_info':
            setDeviceInfo(msg);
            setIsRinging(msg.isRinging);
            setShowSettings(false);
            writeCache(deviceId.trim(), { deviceInfo: msg });
            break;
          case 'error':
            setRelayConnecting(false);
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
          case 'gallery_list': {
            let mergedForQueue: MediaItem[] = msg.items;
            setMediaItems((prev) => {
              const thumbMap = new Map(
                prev.filter((m) => m.thumbBase64).map((m) => [m.id, m.thumbBase64])
              );
              const merged = msg.items.map((item) => ({
                ...item,
                thumbBase64: item.thumbBase64 ?? thumbMap.get(item.id),
              }));
              mergedForQueue = merged;
              writeCache(deviceId.trim(), { mediaItems: merged.slice(0, 40) });
              return merged;
            });
            setLoadingGallery(false);
            thumbQueueRef.current = mergedForQueue
              .filter((item) => !item.thumbBase64)
              .slice(0, 60)
              .map((item) => item.id);
            thumbInFlightRef.current = 0;
            pumpThumbQueue(ws);
            break;
          }
          case 'media_data':
            if (msg.kind === 'thumb') {
              thumbInFlightRef.current = Math.max(0, thumbInFlightRef.current - 1);
              setMediaItems((prev) => {
                const next = prev.map((m) =>
                  m.id === msg.id ? { ...m, thumbBase64: msg.dataBase64 } : m
                );
                writeCache(deviceId.trim(), { mediaItems: next.slice(0, 40) });
                return next;
              });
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
              setInfoMsg(`Text sent to ${msg.address}`);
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
          case 'torch_ack':
            setIsTorchBlinking(msg.blinking);
            break;
          case 'speak_ack':
            setInfoMsg('Spoken warning played at max alarm volume');
            break;
          case 'lock_state':
            setInfoMsg(`Phone locked remotely (${msg.method || 'device_admin'})`);
            break;
          case 'intruder_photo':
            setIntruderPhoto({ dataBase64: msg.dataBase64, timestamp: msg.timestamp });
            setInfoMsg('Intruder alert: failed unlock photo captured!');
            break;
          case 'clipboard_ack':
            setInfoMsg('Text copied to phone clipboard');
            setClipText('');
            break;
          case 'open_url_ack':
            setInfoMsg('URL opened on phone');
            setOpenUrlInput('');
            break;
          case 'camera_frame':
            {
              const receivedAt = performance.now();
              cameraActiveRef.current = true;
              const frames = cameraFrameBufferRef.current;
              frames.push({
                id: ++cameraFrameSequenceRef.current,
                dataBase64: msg.dataBase64,
                receivedAt,
                facing: msg.facing,
              });
              while (frames.length && receivedAt - frames[0].receivedAt > 25_000) frames.shift();
              if (frames.length > 180) frames.splice(0, frames.length - 180);
              const spanSeconds = frames.length > 1
                ? (frames[frames.length - 1].receivedAt - frames[0].receivedAt) / 1000
                : 0;
              const bufferReady = spanSeconds >= smoothVideoDelayRef.current;
              smoothCameraBufferReadyRef.current = bufferReady;
              setSmoothCameraBufferReady(bufferReady);
            }
            setCameraFrame(msg.dataBase64);
            setCameraActive(true);
            break;
          case 'mic_chunk':
            {
              const receivedAt = performance.now();
              const chunks = micChunkBufferRef.current;
              chunks.push({
                id: ++micChunkSequenceRef.current,
                dataBase64: msg.dataBase64,
                receivedAt,
                sampleRate: msg.sampleRate,
              });
              while (chunks.length && receivedAt - chunks[0].receivedAt > 25_000) chunks.shift();
              if (chunks.length > 1800) chunks.splice(0, chunks.length - 1800);
              if (activeTabRef.current !== 'smooth-video' || !cameraActiveRef.current) {
                playPcmChunk(msg.dataBase64, msg.sampleRate);
              }
            }
            setMicActive(true);
            break;
          case 'screen_frame':
            setScreenFrame(msg.dataBase64);
            setScreenStreaming(true);
            frameCountRef.current += 1;
            break;
          case 'screen_state':
            setScreenStreaming(msg.active);
            break;
          case 'camera_state':
            cameraActiveRef.current = msg.active;
            setCameraActive(msg.active);
            if (!msg.active) {
              smoothCameraBufferReadyRef.current = false;
              setSmoothCameraBufferReady(false);
              setCameraFrame(null);
              cameraFrameBufferRef.current = [];
            }
            break;
          case 'mic_state':
            setMicActive(msg.active);
            if (!msg.active) {
              micChunkBufferRef.current = [];
              micPlaybackCursorRef.current = micChunkSequenceRef.current;
            }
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
          case 'store_cleared':
            setInfoMsg('Encrypted server vault cleared.');
            break;
        }
      };

      ws.onclose = (ev) => {
        if (wsRef.current !== ws) return;
        setRelayConnecting(false);
        setRelayConnected(false);
        setDeviceOnline(false);
        if (ev.code === 4009 || ev.code === 4004) {
          wantConnectedRef.current = false;
          try {
            sessionStorage.removeItem('mrc_session_connected');
          } catch {
            // Ignore storage restrictions
          }
          return;
        }
        if (wantConnectedRef.current && reconnectTimerRef.current === null) {
          setErrorMsg('Relay connection closed. Retrying…');
          reconnectTimerRef.current = window.setTimeout(() => {
            reconnectTimerRef.current = null;
            connect();
          }, 3000);
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws) return;
        setRelayConnecting(false);
        setShowSettings(true);
        setErrorMsg('Could not reach the relay. Check the URL, network, and relay availability.');
      };
    },
    [currentPath, deviceId, playPcmChunk, pumpThumbQueue, refreshFiles, relayUrl, sendEncrypted, token]
  );

  // Restore active relay session automatically after browser refresh
  useEffect(() => {
    try {
      if (sessionStorage.getItem('mrc_session_connected') === 'true') {
        void connect();
      }
    } catch {
      // Ignore storage restrictions
    }
    return () => {
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const fpsTimer = setInterval(() => {
      setScreenFps(frameCountRef.current);
      frameCountRef.current = 0;
    }, 1000);
    return () => clearInterval(fpsTimer);
  }, []);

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
  const canScreen = deviceInfo?.shareLevel === 'high';
  const canTouch = deviceInfo?.shareLevel === 'high';
  const immersiveTab = activeTab === 'camera' || activeTab === 'smooth-video' || activeTab === 'location' || activeTab === 'screen';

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
    if (!start || !interactMode || !canTouch) return;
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

  const renderActiveTab = () => {
    switch (activeTab) {
      case 'terminal':
        return (
          <ActivityTab
            filteredActivity={filteredActivity}
            activityFilter={activityFilter}
            setActivityFilter={setActivityFilter}
            clearActivity={() => setActivityLogs([])}
            refreshActivityLogs={refreshActivityLogs}
          />
        );
      case 'screen':
        return (
          <ScreenTab
            deviceInfo={deviceInfo}
            screenFrame={screenFrame}
            screenStreaming={screenStreaming}
            canScreen={canCameraMic}
            sendCmd={sendCmd}
          />
        );
      case 'camera':
        return (
          <CameraTab
            deviceInfo={deviceInfo}
            cameraActive={cameraActive}
            micActive={micActive}
            cameraFacing={cameraFacing}
            setCameraFacing={setCameraFacing}
            sendCmd={sendCmd}
            canCameraMic={canCameraMic}
            cameraFrame={cameraFrame}
            talkingToPhone={talkingToPhone}
            onStartTalking={startTalking}
            onStopTalking={stopTalking}
          />
        );
      case 'smooth-video':
        return (
          <SmoothVideoTab
            cameraActive={cameraActive}
            micActive={micActive}
            cameraBufferReady={smoothCameraBufferReady}
            audioSyncReady={smoothAudioSyncReady}
            cameraFacing={cameraFacing}
            setCameraFacing={setCameraFacing}
            delaySeconds={smoothVideoDelaySeconds}
            setDelaySeconds={setSmoothVideoDelaySeconds}
            sendCmd={sendCmd}
            canCameraMic={canCameraMic}
            framesRef={cameraFrameBufferRef}
          />
        );
      case 'gallery':
        return (
          <GalleryTab
            filteredMedia={filteredMedia}
            mediaItems={mediaItems}
            galleryLimit={galleryLimit}
            setGalleryLimit={setGalleryLimit}
            refreshGallery={refreshGallery}
            loadingGallery={loadingGallery}
            galleryFilter={galleryFilter}
            setGalleryFilter={setGalleryFilter}
            gallerySearch={gallerySearch}
            setGallerySearch={setGallerySearch}
            sendCmd={sendCmd}
          />
        );
      case 'storage':
        return (
          <StorageTab
            currentPath={currentPath}
            breadcrumbs={breadcrumbs}
            files={files}
            filteredFiles={filteredFiles}
            fileSearch={fileSearch}
            setFileSearch={setFileSearch}
            loadingFiles={loadingFiles}
            fileInputRef={fileInputRef}
            handleUploadChange={handleUploadChange}
            handleGoUp={handleGoUp}
            refreshFiles={refreshFiles}
            sendCmd={sendCmd}
          />
        );
      case 'notifications':
        return (
          <NotificationsTab
            filteredNotifications={filteredNotifications}
            notifications={notifications}
            setNotifications={setNotifications}
            refreshNotifications={refreshNotifications}
            notifSearch={notifSearch}
            setNotifSearch={setNotifSearch}
          />
        );
      case 'calls':
        return (
          <CallsTab
            filteredCalls={filteredCalls}
            callLogs={callLogs}
            callSearch={callSearch}
            setCallSearch={setCallSearch}
            loadingCalls={loadingCalls}
            refreshCallLogs={refreshCallLogs}
          />
        );
      case 'sms':
        return (
          <MessagesTab
            filteredSms={filteredSms}
            smsList={smsList}
            smsSearch={smsSearch}
            setSmsSearch={setSmsSearch}
            loadingSms={loadingSms}
            refreshSms={refreshSms}
            smsTo={smsTo}
            setSmsTo={setSmsTo}
            smsBody={smsBody}
            setSmsBody={setSmsBody}
            sendCmd={sendCmd}
          />
        );
      case 'contacts':
        return (
          <ContactsTab
            filteredContacts={filteredContacts}
            contacts={contacts}
            contactSearch={contactSearch}
            setContactSearch={setContactSearch}
            loadingContacts={loadingContacts}
            refreshContacts={refreshContacts}
            onMessageContact={(number) => {
              setSmsTo(number);
              setActiveTab('sms');
            }}
          />
        );
      case 'location':
        return (
          <LocationTab
            liveLocation={liveLocation}
            setLiveLocation={setLiveLocation}
            refreshLocation={refreshLocation}
            loadingLocation={loadingLocation}
            location={location}
          />
        );
      case 'tools':
        return (
          <ToolsTab
            refreshTools={refreshTools}
            deviceInfo={deviceInfo}
            isRinging={isRinging}
            isTorchBlinking={isTorchBlinking}
            sendCmd={sendCmd}
            moduleHealth={moduleHealth}
            clipText={clipText}
            setClipText={setClipText}
            openUrlInput={openUrlInput}
            setOpenUrlInput={setOpenUrlInput}
            calendarEvents={calendarEvents}
            installedApps={installedApps}
            intruderPhoto={intruderPhoto}
          />
        );
    }
  };

  return (
    <div className={`layout ${immersiveTab ? 'layout--immersive' : ''}`}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Sidebar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        deviceInfo={deviceInfo}
        activityLogs={activityLogs}
        mediaItems={mediaItems}
        files={files}
        notifications={notifications}
        callLogs={callLogs}
        messages={smsList}
      />

      <div className={`main-area ${immersiveTab ? 'main-area--immersive' : ''}`}>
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
              {relayConnected && (
                <span className="pill ok">
                  <span className="dot" />
                  E2EE: AES-256-GCM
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

            <div className="topbar-actions">
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  const hash = await deriveRelayAuthToken(token.trim());
                  await navigator.clipboard.writeText(hash);
                  setInfoMsg('Copied RELAY_AUTH_HASH for Render environment variables.');
                }}
              >
                Copy Auth Hash
              </button>
              {relayConnected && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const ws = wsRef.current;
                    if (ws && ws.readyState === WebSocket.OPEN) {
                      ws.send(JSON.stringify({ type: 'clear_encrypted_store' }));
                    }
                  }}
                >
                  Clear Vault
                </button>
              )}
              <button
                type="button"
                className="secondary"
                onClick={() => setShowSettings((s) => !s)}
                aria-expanded={showSettings}
                aria-controls={showSettings ? 'connection-settings' : undefined}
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
            <form className="connect-panel" id="connection-settings" onSubmit={connect}>
              <div className="field">
                <label htmlFor="relay-url">Relay server URL</label>
                <input
                  id="relay-url"
                  type="text"
                  placeholder="wss://phone-control-fn58.onrender.com"
                  value={relayUrl}
                  onChange={(e) => setRelayUrl(e.target.value)}
                  autoComplete="url"
                />
              </div>
              <div className="field">
                <label htmlFor="device-id">Device ID</label>
                <input
                  id="device-id"
                  type="text"
                  placeholder="Enter Device ID"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="field">
                <label htmlFor="pairing-token">Pairing token</label>
                <input
                  id="pairing-token"
                  type="password"
                  placeholder="Secret token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  autoComplete="current-password"
                />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
              <button type="submit" disabled={relayConnecting}>
                {relayConnecting ? 'Connecting…' : 'Save and connect'}
              </button>
              </div>
            </form>
          )}
        </header>

        <main className={`content ${immersiveTab ? 'content--immersive' : ''}`} id="main-content">
          {errorMsg && (
            <div className="error-banner" role="alert">
              <span>{errorMsg}</span>
              <button className="secondary" aria-label="Dismiss error" onClick={() => setErrorMsg(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          {infoMsg && (
            <div className="message-banner success-banner" role="status">
              <span>{infoMsg}</span>
              <button className="secondary" aria-label="Dismiss message" onClick={() => setInfoMsg(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          {!deviceOnline && (
            <div className="message-banner connection-banner" role="status">
              <span>
                {relayConnected
                  ? 'Phone is offline. Cached information is shown while the phone reconnects.'
                  : 'Not connected to the relay. Cached information is shown; connect to your relay to go live.'}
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
                  ? 'Waiting for your phone'
                  : 'Connect to your relay'}
              </strong>
              <span>
                {relayConnected
                  ? 'Open the companion app on your phone and start its service. Choose a sharing mode to continue.'
                  : 'Check your relay URL, device ID, and pairing token, then select Connect.'}
              </span>
            </div>
          ) : renderActiveTab()}
        </main>
      </div>

      {previewMedia && (
        <div className="modal-backdrop" onClick={() => setPreviewMedia(null)}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="media-preview-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setPreviewMedia(null);
            }}
          >
            <div className="topbar-row">
              <strong id="media-preview-title">{previewMedia.name}</strong>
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
