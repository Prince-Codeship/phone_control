export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  lastModified: number;
}

export interface MediaItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dateAdded: number;
  isVideo: boolean;
  thumbBase64?: string;
}

export interface PhoneNotification {
  id: string;
  packageName: string;
  appName: string;
  title: string;
  text: string;
  timestamp: number;
}

export interface PhoneLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  provider: string;
  timestamp: number;
}

export interface BufferedCameraFrame {
  id: number;
  dataBase64: string;
  receivedAt: number;
  facing: string;
}

export interface CallLogEntry {
  id: string;
  number: string;
  name: string;
  callType: 'incoming' | 'outgoing' | 'missed' | 'rejected' | 'other';
  date: number;
  duration: number;
}

export interface SmsEntry {
  id: string;
  address: string;
  body: string;
  date: number;
  box: 'inbox' | 'sent';
}

export interface ContactEntry {
  id: string;
  name: string;
  number: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  location: string;
}

export interface InstalledApp {
  name: string;
  packageName: string;
  isSystem: boolean;
}

export interface ActivityLogEntry {
  id: string;
  category: string;
  message: string;
  timestamp: number;
}

export interface ModuleHealthEntry {
  status: 'ok' | 'broken';
  error: string;
  updatedAt: number;
}

export interface DeviceInfo {
  model: string;
  androidVersion: string;
  batteryPct: number;
  isCharging: boolean;
  networkType: string;
  storageTotalBytes: number;
  storageFreeBytes: number;
  shareLevel: 'basic' | 'mid' | 'high';
  accessibilityEnabled?: boolean;
  isRinging: boolean;
}

export type ServerMessage =
  | { type: 'auth_ok'; role: string; deviceId: string; deviceOnline?: boolean }
  | { type: 'device_status'; online: boolean }
  | { type: 'error'; message: string; requestId?: string | null }
  | ({ type: 'device_info'; requestId?: string } & DeviceInfo)
  | { type: 'files_list'; requestId?: string; path: string; entries: FileEntry[] }
  | {
      type: 'file_data';
      requestId?: string;
      path: string;
      name: string;
      mimeType: string;
      dataBase64: string;
    }
  | { type: 'upload_ack'; requestId?: string; path: string; ok: boolean }
  | { type: 'gallery_list'; requestId?: string; items: MediaItem[] }
  | { type: 'gallery_new_item'; item: MediaItem }
  | {
      type: 'media_data';
      requestId?: string;
      id: string;
      name: string;
      mimeType: string;
      kind: 'thumb' | 'full';
      dataBase64: string;
    }
  | { type: 'notifications_history'; requestId?: string; items: PhoneNotification[] }
  | { type: 'notification_event'; item: PhoneNotification }
  | ({ type: 'location_data'; requestId?: string } & PhoneLocation)
  | { type: 'call_logs_history'; requestId?: string; items: CallLogEntry[] }
  | { type: 'call_log_event'; item: CallLogEntry }
  | { type: 'sms_history'; requestId?: string; items: SmsEntry[] }
  | { type: 'sms_event'; item: SmsEntry }
  | { type: 'sms_sent_ack'; ok: boolean; address: string; body: string; date: number }
  | { type: 'contacts_list'; items: ContactEntry[] }
  | { type: 'calendar_list'; items: CalendarEvent[] }
  | { type: 'apps_list'; items: InstalledApp[] }
  | { type: 'ring_ack'; ringing: boolean }
  | { type: 'torch_ack'; blinking: boolean }
  | { type: 'speak_ack'; ok: boolean; text?: string }
  | { type: 'lock_state'; locked: boolean; method?: string }
  | { type: 'intruder_photo'; dataBase64: string; timestamp: number }
  | { type: 'clipboard_ack'; ok: boolean }
  | { type: 'open_url_ack'; ok: boolean }
  | { type: 'screen_frame'; dataBase64: string; width: number; height: number }
  | { type: 'screen_state'; active: boolean }
  | { type: 'camera_frame'; dataBase64: string; facing: string }
  | { type: 'mic_chunk'; dataBase64: string; sampleRate: number }
  | { type: 'camera_state'; active: boolean; facing?: string }
  | { type: 'mic_state'; active: boolean }
  | { type: 'speaker_state'; active: boolean }
  | { type: 'activity_logs_history'; items: ActivityLogEntry[] }
  | { type: 'activity_event'; item: ActivityLogEntry }
  | { type: 'module_health'; modules: Record<string, ModuleHealthEntry> }
  | { type: 'store_cleared'; ok: boolean };
