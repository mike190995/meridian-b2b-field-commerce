import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  DriveConnectionStatus,
  DriveEntryItem,
  FolderImportFileKind
} from '../types';
import {
  inferMimeTypeFromFile,
  isSupportedAudioFile,
  isSupportedImageFile,
  isSupportedPdfFile,
  isSupportedTextFile
} from './webp-media';

export interface FolderImportResult {
  cancelled: boolean;
  folderName: string;
  totalMatchingFound: number;
  truncatedCount: number;
  source: 'DEVICE_NATIVE' | 'DEVICE_WEB' | 'GOOGLE_DRIVE';
  files: File[];
}

interface NativeFolderPickerFile {
  name: string;
  mimeType: string;
  sizeBytes: number;
  base64: string;
}

interface NativeFolderPickerPlugin {
  pickFolder(opts: {
    acceptKinds: FolderImportFileKind[];
    includeSubfolders?: boolean;
    maxFiles?: number;
  }): Promise<{
    cancelled?: boolean;
    folderName?: string;
    totalMatchingFound?: number;
    truncatedCount?: number;
    files?: NativeFolderPickerFile[];
  }>;
}

interface NativeDriveAuthBrowserPlugin {
  openAuthUrl(opts: { url: string }): Promise<{ launched: boolean }>;
}

const FolderPickerNative = registerPlugin<NativeFolderPickerPlugin>('FolderPicker');
const DriveAuthBrowserNative = registerPlugin<NativeDriveAuthBrowserPlugin>('DriveAuthBrowser');

function base64ToFile(base64: string, fileName: string, rawMimeType: string): File {
  const binaryStr = atob(base64);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  const mime = inferMimeTypeFromFile({ name: fileName, type: rawMimeType });
  return new File([bytes], fileName, { type: mime });
}

export function doesFileMatchKinds(
  file: Pick<File, 'name' | 'type'>,
  acceptKinds: FolderImportFileKind[]
): boolean {
  for (const kind of acceptKinds) {
    if (kind === 'image' && isSupportedImageFile(file)) return true;
    if (kind === 'pdf' && isSupportedPdfFile(file)) return true;
    if (kind === 'audio' && isSupportedAudioFile(file)) return true;
    if (kind === 'text' && isSupportedTextFile(file)) return true;
  }
  return false;
}

interface FileSystemHandleLike {
  kind: 'file' | 'directory';
  name: string;
}

interface FileSystemFileHandleLike extends FileSystemHandleLike {
  kind: 'file';
  getFile(): Promise<File>;
}

interface FileSystemDirectoryHandleLike extends FileSystemHandleLike {
  kind: 'directory';
  values(): AsyncIterable<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
}

async function pickViaWebkitDirectoryFallback(
  acceptKinds: FolderImportFileKind[],
  includeSubfolders: boolean,
  maxFiles: number
): Promise<FolderImportResult> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    (input as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory = true;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('focus', onFocusCheck);
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };

    const finishCancelled = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        cancelled: true,
        folderName: '',
        totalMatchingFound: 0,
        truncatedCount: 0,
        source: 'DEVICE_WEB',
        files: []
      });
    };

    const onFocusCheck = () => {
      window.setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          finishCancelled();
        }
      }, 450);
    };

    input.onchange = () => {
      if (settled) return;
      settled = true;
      const rawList = Array.from(input.files || []);
      cleanup();

      if (rawList.length === 0) {
        resolve({
          cancelled: true,
          folderName: '',
          totalMatchingFound: 0,
          truncatedCount: 0,
          source: 'DEVICE_WEB',
          files: []
        });
        return;
      }

      const firstRel = (rawList[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const folderName = firstRel.split('/')[0] || 'Selected Folder';

      const filtered = rawList.filter((f) => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const depth = rel ? rel.split('/').length - 1 : 1;
        if (!includeSubfolders && depth > 1) {
          return false;
        }
        return doesFileMatchKinds(f, acceptKinds);
      });

      const capped = filtered.slice(0, maxFiles);
      resolve({
        cancelled: false,
        folderName,
        totalMatchingFound: filtered.length,
        truncatedCount: Math.max(0, filtered.length - capped.length),
        source: 'DEVICE_WEB',
        files: capped
      });
    };

    document.body.appendChild(input);
    window.addEventListener('focus', onFocusCheck, { once: true });
    input.click();
  });
}

export async function pickDeviceFolder(options: {
  acceptKinds: FolderImportFileKind[];
  includeSubfolders?: boolean;
  maxFiles?: number;
}): Promise<FolderImportResult> {
  const acceptKinds: FolderImportFileKind[] = options.acceptKinds.length
    ? options.acceptKinds
    : ['image'];
  const includeSubfolders = Boolean(options.includeSubfolders);
  const maxFiles = Math.min(24, Math.max(1, options.maxFiles ?? 24));

  // 1. Capacitor Android native ACTION_OPEN_DOCUMENT_TREE plugin
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const res = await FolderPickerNative.pickFolder({
      acceptKinds,
      includeSubfolders,
      maxFiles
    });
    if (res.cancelled) {
      return {
        cancelled: true,
        folderName: '',
        totalMatchingFound: 0,
        truncatedCount: 0,
        source: 'DEVICE_NATIVE',
        files: []
      };
    }
    const files = (res.files || []).map((f) => base64ToFile(f.base64, f.name, f.mimeType));
    return {
      cancelled: false,
      folderName: res.folderName || 'Device Folder',
      totalMatchingFound: Number(res.totalMatchingFound ?? files.length),
      truncatedCount: Number(res.truncatedCount ?? 0),
      source: 'DEVICE_NATIVE',
      files
    };
  }

  // 2. Modern Desktop Chromium File System Access API
  const win = window as Window & {
    showDirectoryPicker?: (opts?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandleLike>;
  };
  if (typeof win.showDirectoryPicker === 'function') {
    try {
      const rootHandle = await win.showDirectoryPicker({ mode: 'read' });
      const matchingFiles: File[] = [];
      let totalMatchingFound = 0;

      const scanDirectory = async (dir: FileSystemDirectoryHandleLike, depth: number) => {
        for await (const entry of dir.values()) {
          if (entry.kind === 'directory') {
            if (includeSubfolders && depth < 3) {
              await scanDirectory(entry as FileSystemDirectoryHandleLike, depth + 1);
            }
            continue;
          }
          const f = await (entry as FileSystemFileHandleLike).getFile();
          if (!doesFileMatchKinds(f, acceptKinds)) continue;
          totalMatchingFound += 1;
          if (matchingFiles.length < maxFiles) {
            matchingFiles.push(f);
          }
        }
      };

      await scanDirectory(rootHandle, 0);
      return {
        cancelled: false,
        folderName: rootHandle.name || 'Selected Folder',
        totalMatchingFound,
        truncatedCount: Math.max(0, totalMatchingFound - matchingFiles.length),
        source: 'DEVICE_WEB',
        files: matchingFiles
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          cancelled: true,
          folderName: '',
          totalMatchingFound: 0,
          truncatedCount: 0,
          source: 'DEVICE_WEB',
          files: []
        };
      }
      // Fall through to <input webkitdirectory> on security/cross-origin restriction
    }
  }

  // 3. Universal Web fallback
  return pickViaWebkitDirectoryFallback(acceptKinds, includeSubfolders, maxFiles);
}

export async function fetchGoogleDriveStatus(): Promise<DriveConnectionStatus> {
  const res = await fetch('/api/v1/drive/status');
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.message || 'Unable to inspect Google Drive status.');
  }
  return {
    configured: Boolean(json.configured),
    connected: Boolean(json.connected),
    email: json.email || undefined,
    reason: json.reason || undefined
  };
}

export async function connectGoogleDriveWithOAuth(
  signal?: AbortSignal
): Promise<{ connected: boolean; email?: string }> {
  const platform =
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' ? 'android' : 'web';
  const authRes = await fetch('/api/v1/drive/auth-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ platform })
  });
  const authJson = await authRes.json();
  if (!authRes.ok || !authJson.authUrl || !authJson.sessionKey) {
    throw new Error(
      authJson.message || 'Google Drive OAuth is not available right now.'
    );
  }

  if (platform === 'android') {
    await DriveAuthBrowserNative.openAuthUrl({ url: authJson.authUrl });
  } else {
    const popup = window.open(
      authJson.authUrl,
      'meridian-drive-oauth',
      'width=520,height=680,menubar=no,toolbar=no'
    );
    if (!popup) {
      window.location.href = authJson.authUrl;
    }
  }

  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      throw new Error('Google Drive sign-in cancelled.');
    }
    await new Promise((r) => window.setTimeout(r, 1200));
    if (signal?.aborted) {
      throw new Error('Google Drive sign-in cancelled.');
    }
    const pollRes = await fetch(
      `/api/v1/drive/poll?sessionKey=${encodeURIComponent(authJson.sessionKey)}`
    );
    if (!pollRes.ok) continue;
    const pollJson = await pollRes.json();
    if (pollJson.status === 'CONNECTED') {
      return { connected: true, email: pollJson.email || undefined };
    }
    if (pollJson.status === 'DENIED') {
      throw new Error(pollJson.error || 'Google Drive authorization was declined.');
    }
  }

  throw new Error('Timed out waiting for Google Drive sign-in.');
}

export async function disconnectGoogleDrive(): Promise<void> {
  await fetch('/api/v1/drive/disconnect', { method: 'POST' });
}

export async function listGoogleDriveFolder(params: {
  folderId?: string;
  acceptKinds: FolderImportFileKind[];
  searchQuery?: string;
  pageToken?: string;
}): Promise<{
  folderId: string;
  folderName: string;
  nextPageToken: string | null;
  entries: DriveEntryItem[];
}> {
  const qs = new URLSearchParams({
    folderId: params.folderId || 'root',
    kinds: params.acceptKinds.join(',')
  });
  if (params.searchQuery) qs.set('q', params.searchQuery);
  if (params.pageToken) qs.set('pageToken', params.pageToken);

  const res = await fetch(`/api/v1/drive/files?${qs.toString()}`);
  const json = await res.json();
  if (!res.ok) {
    const err = new Error(json.message || 'Unable to list Google Drive folder.') as Error & {
      code?: string;
    };
    err.code = json.code;
    throw err;
  }

  return {
    folderId: json.folderId || params.folderId || 'root',
    folderName: json.folderName || 'My Drive',
    nextPageToken: json.nextPageToken || null,
    entries: Array.isArray(json.entries) ? json.entries : []
  };
}

export async function importGoogleDriveFolder(params: {
  folderId: string;
  acceptKinds: FolderImportFileKind[];
  includeSubfolders?: boolean;
  maxFiles?: number;
}): Promise<FolderImportResult> {
  const res = await fetch('/api/v1/drive/import-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      folderId: params.folderId,
      acceptKinds: params.acceptKinds,
      includeSubfolders: Boolean(params.includeSubfolders),
      maxFiles: params.maxFiles ?? 24
    })
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.message || 'Failed to import files from Google Drive folder.');
  }

  const rawFiles: NativeFolderPickerFile[] = Array.isArray(json.files) ? json.files : [];
  const files = rawFiles.map((f) => base64ToFile(f.base64, f.name, f.mimeType));

  return {
    cancelled: false,
    folderName: json.folderName || 'Google Drive Folder',
    totalMatchingFound: Number(json.totalMatchingFound ?? files.length),
    truncatedCount: Number(json.truncatedCount ?? 0),
    source: 'GOOGLE_DRIVE',
    files
  };
}
