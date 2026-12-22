import type { ActivityLogEntry, CallLogEntry, ContactEntry, FileEntry, MediaItem, SmsEntry } from './types';

export interface PersistedDeviceData {
  mediaItems?: MediaItem[];
  contacts?: ContactEntry[];
  callLogs?: CallLogEntry[];
  smsList?: SmsEntry[];
  activityLogs?: ActivityLogEntry[];
  currentPath?: string;
  filesByPath?: Record<string, FileEntry[]>;
}

const DB_NAME = 'mrc_device_store_db';
const STORE_NAME = 'devices';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function loadDeviceData(deviceId: string): Promise<PersistedDeviceData> {
  if (!deviceId) return {};
  try {
    const db = await openDb();
    return await new Promise<PersistedDeviceData>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(deviceId);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val && typeof val === 'object' ? (val as PersistedDeviceData) : {});
      };
      req.onerror = () => resolve({});
    });
  } catch {
    return {};
  }
}

export async function saveDeviceDataPatch(
  deviceId: string,
  patch: Partial<PersistedDeviceData>
): Promise<void> {
  if (!deviceId) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(deviceId);
      getReq.onsuccess = () => {
        const prev =
          getReq.result && typeof getReq.result === 'object'
            ? (getReq.result as PersistedDeviceData)
            : {};
        const next: PersistedDeviceData = {
          ...prev,
          ...patch,
          ...(patch.mediaItems ? { mediaItems: patch.mediaItems.slice(0, 1500) } : {}),
          ...(patch.callLogs ? { callLogs: patch.callLogs.slice(0, 500) } : {}),
          ...(patch.activityLogs ? { activityLogs: patch.activityLogs.slice(0, 300) } : {}),
          ...(patch.filesByPath
            ? { filesByPath: { ...(prev.filesByPath ?? {}), ...patch.filesByPath } }
            : {}),
        };
        store.put(next, deviceId);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage errors
  }
}
