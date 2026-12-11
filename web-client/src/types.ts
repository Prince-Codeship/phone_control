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

export interface CallLogEntry {
  id: string;
  number: string;
  name: string;
  callType: 'incoming' | 'outgoing' | 'missed' | 'rejected' | 'other';
  date: number;
  duration: number;
}

export type ServerMessage =
  | { type: 'auth_ok'; role: string; deviceId: string; deviceOnline?: boolean }
  | { type: 'device_status'; online: boolean }
  | { type: 'error'; message: string; requestId?: string | null }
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
  | { type: 'call_log_event'; item: CallLogEntry };
