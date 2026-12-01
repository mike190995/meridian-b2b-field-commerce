import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Cloud,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Unplug,
  Volume2,
  WifiOff,
  X
} from 'lucide-react';
import {
  DriveConnectionStatus,
  DriveEntryItem,
  FolderImportFileKind
} from '../../types';
import {
  FolderImportResult,
  connectGoogleDriveWithOAuth,
  disconnectGoogleDrive,
  fetchGoogleDriveStatus,
  importGoogleDriveFolder,
  listGoogleDriveFolder,
  pickDeviceFolder
} from '../../lib/folder-import';
import { useModalBackHandler, useOnlineStatus } from '../../hooks/useConnectivityAndIme';

interface FolderImportModalProps {
  isOpen: boolean;
  title?: string;
  subtitle?: string;
  acceptKinds: FolderImportFileKind[];
  maxFiles: number;
  offlineMode?: boolean;
  onClose: () => void;
  onImported: (result: FolderImportResult) => void;
}

interface BreadcrumbItem {
  id: string;
  name: string;
}

export const FolderImportModal: React.FC<FolderImportModalProps> = ({
  isOpen,
  title = 'Import Entire Folder',
  subtitle = 'Pick a folder on your device or in Google Drive to import matching files cleanly.',
  acceptKinds,
  maxFiles,
  offlineMode = false,
  onClose,
  onImported
}) => {
  useModalBackHandler(isOpen, onClose);
  const browserOnline = useOnlineStatus();
  const isOffline = offlineMode || !browserOnline;

  const [activeTab, setActiveTab] = useState<'device' | 'drive'>('device');
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Google Drive state
  const [driveStatus, setDriveStatus] = useState<DriveConnectionStatus | null>(null);
  const [driveLoadingStatus, setDriveLoadingStatus] = useState<boolean>(false);
  const [driveLoadingFolder, setDriveLoadingFolder] = useState<boolean>(false);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'My Drive' }
  ]);
  const [driveEntries, setDriveEntries] = useState<DriveEntryItem[]>([]);
  const [driveSearch, setDriveSearch] = useState<string>('');
  const oauthAbortRef = useRef<AbortController | null>(null);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1] || { id: 'root', name: 'My Drive' };

  const acceptLabel = useMemo(() => {
    const names = acceptKinds.map((k) => {
      if (k === 'image') return 'Images (JPG, PNG, WebP, HEIC)';
      if (k === 'pdf') return 'PDFs';
      if (k === 'audio') return 'Voice / Audio';
      return 'Text / CSV';
    });
    return names.join(' • ');
  }, [acceptKinds]);

  const matchingDriveFilesCount = useMemo(
    () => driveEntries.filter((e) => !e.isFolder).length,
    [driveEntries]
  );

  useEffect(() => {
    if (!isOpen) {
      oauthAbortRef.current?.abort();
      oauthAbortRef.current = null;
      return;
    }
    setErrorMsg(null);
    if (activeTab === 'drive' && !isOffline) {
      void refreshDriveStatusAndRoot();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, activeTab, isOffline]);

  useEffect(() => {
    return () => {
      oauthAbortRef.current?.abort();
    };
  }, []);

  if (!isOpen) return null;

  async function refreshDriveStatusAndRoot() {
    setDriveLoadingStatus(true);
    setErrorMsg(null);
    try {
      const status = await fetchGoogleDriveStatus();
      setDriveStatus(status);
      if (status.configured && status.connected) {
        await loadDriveFolder('root', [{ id: 'root', name: 'My Drive' }], '');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to check Google Drive status.'
      );
    } finally {
      setDriveLoadingStatus(false);
    }
  }

  async function loadDriveFolder(
    folderId: string,
    nextCrumbs?: BreadcrumbItem[],
    searchOverride?: string
  ) {
    setDriveLoadingFolder(true);
    setErrorMsg(null);
    try {
      const res = await listGoogleDriveFolder({
        folderId,
        acceptKinds,
        searchQuery: searchOverride ?? driveSearch
      });
      setDriveEntries(res.entries);
      if (nextCrumbs) {
        setBreadcrumbs(nextCrumbs);
      }
    } catch (err) {
      const code = (err as Error & { code?: string }).code;
      if (code === 'DRIVE_NOT_CONNECTED' || code === 'DRIVE_REAUTH_REQUIRED') {
        setDriveStatus((prev) =>
          prev ? { ...prev, connected: false } : { configured: true, connected: false }
        );
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load Google Drive folder.'
      );
    } finally {
      setDriveLoadingFolder(false);
    }
  }

  async function handlePickDeviceFolder() {
    setErrorMsg(null);
    setBusyMessage('Scanning selected device folder...');
    try {
      const result = await pickDeviceFolder({
        acceptKinds,
        includeSubfolders,
        maxFiles
      });
      if (result.cancelled) {
        setBusyMessage(null);
        return;
      }
      if (result.files.length === 0) {
        setErrorMsg(
          `No matching files (${acceptLabel}) were found inside "${result.folderName}".`
        );
        setBusyMessage(null);
        return;
      }
      setBusyMessage(null);
      onImported(result);
      onClose();
    } catch (err) {
      setBusyMessage(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to read the selected device folder.'
      );
    }
  }

  async function handleConnectDrive() {
    oauthAbortRef.current?.abort();
    const controller = new AbortController();
    oauthAbortRef.current = controller;
    setErrorMsg(null);
    setBusyMessage('Waiting for Google Drive authorization in browser...');
    try {
      const res = await connectGoogleDriveWithOAuth(controller.signal);
      if (res.connected) {
        setDriveStatus({ configured: true, connected: true, email: res.email });
        setBusyMessage(null);
        await loadDriveFolder('root', [{ id: 'root', name: 'My Drive' }], '');
      }
    } catch (err) {
      setBusyMessage(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Drive sign-in did not complete.'
      );
    }
  }

  async function handleDisconnectDrive() {
    setErrorMsg(null);
    setBusyMessage('Disconnecting Google Drive...');
    try {
      await disconnectGoogleDrive();
      setDriveStatus((prev) =>
        prev ? { ...prev, connected: false, email: undefined } : { configured: true, connected: false }
      );
      setDriveEntries([]);
      setBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to disconnect Google Drive.'
      );
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleImportCurrentDriveFolder() {
    setErrorMsg(null);
    setBusyMessage(
      `Downloading up to ${maxFiles} matching files from "${currentFolder.name}"...`
    );
    try {
      const result = await importGoogleDriveFolder({
        folderId: currentFolder.id,
        acceptKinds,
        includeSubfolders,
        maxFiles
      });
      if (result.files.length === 0) {
        setErrorMsg(
          `No matching files (${acceptLabel}) were found inside "${currentFolder.name}".`
        );
        setBusyMessage(null);
        return;
      }
      setBusyMessage(null);
      onImported(result);
      onClose();
    } catch (err) {
      setBusyMessage(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to import Google Drive folder.'
      );
    }
  }

  function renderEntryIcon(entry: DriveEntryItem) {
    if (entry.isFolder) {
      return <Folder className="w-4 h-4 text-amber-600 shrink-0" />;
    }
    if (entry.kind === 'image') {
      return <ImageIcon className="w-4 h-4 text-emerald-700 shrink-0" />;
    }
    if (entry.kind === 'audio') {
      return <Volume2 className="w-4 h-4 text-indigo-600 shrink-0" />;
    }
    return <FileText className="w-4 h-4 text-slate-600 shrink-0" />;
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      style={{
        paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
        paddingBottom: 'calc(var(--meridian-safe-bottom) + 1rem)'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white shadow-xl max-h-[88dvh] flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="bg-[#0f1b24] text-white px-4 py-3.5 sm:px-5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">
              FOLDER IMPORT ENGINE • MAX {maxFiles} FILES
            </p>
            <h3 className="text-base sm:text-lg font-bold text-white truncate">{title}</h3>
            <p className="text-xs text-slate-300 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0"
            aria-label="Close folder import modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Switcher Tabs */}
        <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 border-b border-slate-200">
          <button
            type="button"
            onClick={() => setActiveTab('device')}
            className={`min-h-[44px] rounded-xl px-3 py-2 text-xs font-bold flex items-center justify-center gap-2 border transition-colors ${
              activeTab === 'device'
                ? 'bg-white border-emerald-700 text-emerald-900 shadow-xs'
                : 'bg-transparent border-transparent text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            <HardDrive className="w-4 h-4" />
            Device Folder
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('drive')}
            className={`min-h-[44px] rounded-xl px-3 py-2 text-xs font-bold flex items-center justify-center gap-2 border transition-colors ${
              activeTab === 'drive'
                ? 'bg-white border-emerald-700 text-emerald-900 shadow-xs'
                : 'bg-transparent border-transparent text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            <Cloud className="w-4 h-4" />
            Google Drive
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs">
            <span className="text-slate-600 font-medium truncate">
              Accepts: <span className="font-semibold text-slate-900">{acceptLabel}</span>
            </span>
            <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={includeSubfolders}
                onChange={(e) => setIncludeSubfolders(e.target.checked)}
                className="w-4 h-4 accent-emerald-700"
              />
              Include subfolders
            </label>
          </div>

          {errorMsg && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {busyMessage && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-900 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-700 shrink-0" />
              <span>{busyMessage}</span>
            </div>
          )}

          {activeTab === 'device' ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-5 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto">
                <FolderOpen className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900">
                  Pick Any Folder on This Device
                </h4>
                <p className="text-xs text-slate-600 max-w-md mx-auto">
                  Select an entire folder from your phone or computer. MERIDIAN automatically
                  imports up to {maxFiles} matching files without compressing your original files
                  on disk.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handlePickDeviceFolder()}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs sm:text-sm font-bold shadow-xs disabled:opacity-50"
              >
                <FolderOpen className="w-4 h-4" />
                Select Device Folder
              </button>
            </div>
          ) : isOffline ? (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start gap-2.5">
              <WifiOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Google Drive Requires Internet Access</p>
                <p className="mt-0.5">
                  Reconnect to browse and import folders from Google Drive, or switch to the{' '}
                  <strong>Device Folder</strong> tab for local folders.
                </p>
              </div>
            </div>
          ) : driveLoadingStatus ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
              <span>Checking Google Drive connection...</span>
            </div>
          ) : driveStatus && !driveStatus.configured ? (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-950 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Google Drive API Credentials Needed on Server</p>
                  <p className="mt-1 text-amber-900">
                    {driveStatus.reason ||
                      'Configure GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET in your server environment to enable 1-tap cloud folder imports.'}
                  </p>
                </div>
              </div>
              <p className="text-[11px] font-mono bg-white/80 border border-amber-200 rounded-lg px-2.5 py-1.5 text-amber-900">
                Android tip: You can still pick individual Drive files offline/online via Android&apos;s built-in file picker (Menu -&gt; Drive).
              </p>
            </div>
          ) : !driveStatus?.connected ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto">
                <Cloud className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900">Connect Your Google Drive</h4>
                <p className="text-xs text-slate-600 max-w-md mx-auto">
                  Read-only access lets you browse your Drive folders and import an entire product
                  or receipt folder cleanly inside {maxFiles}-file batches.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void handleConnectDrive()}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs sm:text-sm font-bold shadow-xs disabled:opacity-50"
              >
                <Cloud className="w-4 h-4" />
                Connect Google Drive
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Connected Account Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-emerald-900 font-semibold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  {driveStatus.email || 'Google Drive Connected'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadDriveFolder(currentFolder.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDisconnectDrive()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                    Disconnect
                  </button>
                </div>
              </div>

              {/* Breadcrumbs + Search */}
              <div className="flex flex-wrap items-center gap-1 text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                {breadcrumbs.map((crumb, idx) => (
                  <React.Fragment key={crumb.id}>
                    {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                    <button
                      type="button"
                      onClick={() =>
                        void loadDriveFolder(crumb.id, breadcrumbs.slice(0, idx + 1))
                      }
                      className={`font-semibold truncate max-w-[140px] ${
                        idx === breadcrumbs.length - 1
                          ? 'text-emerald-900'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={driveSearch}
                    onChange={(e) => setDriveSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void loadDriveFolder(currentFolder.id);
                      }
                    }}
                    placeholder="Filter folders or filenames..."
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-slate-200 text-xs text-slate-900"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadDriveFolder(currentFolder.id)}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Filter
                </button>
              </div>

              {/* Folder & Matching Files List */}
              <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {driveLoadingFolder ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                    <span>Loading Drive folder...</span>
                  </div>
                ) : driveEntries.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No folders or matching files in &ldquo;{currentFolder.name}&rdquo;.
                  </div>
                ) : (
                  driveEntries.map((entry) => (
                    <div
                      key={entry.id}
                      onClick={() => {
                        if (entry.isFolder) {
                          void loadDriveFolder(entry.id, [
                            ...breadcrumbs,
                            { id: entry.id, name: entry.name }
                          ]);
                        }
                      }}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                        entry.isFolder
                          ? 'hover:bg-emerald-50/60 cursor-pointer font-semibold text-slate-900'
                          : 'text-slate-700 bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {renderEntryIcon(entry)}
                        <span className="truncate">{entry.name}</span>
                      </div>
                      {entry.isFolder ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 shrink-0">
                          Open <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      ) : (
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {entry.sizeBytes
                            ? `${Math.max(1, Math.round(entry.sizeBytes / 1024))} KB`
                            : entry.kind?.toUpperCase()}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Import Action Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-600">
                  <strong>{matchingDriveFilesCount}</strong> matching file(s) visible in{' '}
                  <strong>{currentFolder.name}</strong>
                </span>
                <button
                  type="button"
                  disabled={Boolean(busyMessage) || driveLoadingFolder}
                  onClick={() => void handleImportCurrentDriveFolder()}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold shadow-xs disabled:opacity-45"
                >
                  <FolderOpen className="w-4 h-4" />
                  Import &ldquo;{currentFolder.name}&rdquo;
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
