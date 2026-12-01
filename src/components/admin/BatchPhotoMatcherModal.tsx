import React, { useRef, useState } from 'react';
import {
  MeridianBootstrapData,
  PhotoMatchProposal,
  ProductItem
} from '../../types';
import { preMatchPhotoFilenameToSku } from '../../domain/currency-uom.js';
import { compressImageFileToWebp, isSupportedImageFile } from '../../lib/webp-media';
import { FolderImportResult } from '../../lib/folder-import';
import { FolderImportModal } from '../shared/FolderImportModal';
import { trackBatchPhotoMatch } from '../../lib/telemetry.js';
import { useModalBackHandler, useOnlineStatus } from '../../hooks/useConnectivityAndIme';

interface BatchPhotoMatcherModalProps {
  isOpen: boolean;
  products: ProductItem[];
  aiConfigured?: boolean;
  offlineMode?: boolean;
  onClose: () => void;
  onCommitted: (updatedData: MeridianBootstrapData, summary: string) => void;
  onError: (msg: string) => void;
}

interface InternalPhotoCandidate extends PhotoMatchProposal {
  fullQualityWebpDataUrl: string;
}

export const BatchPhotoMatcherModal: React.FC<BatchPhotoMatcherModalProps> = ({
  isOpen,
  products,
  aiConfigured = true,
  offlineMode = false,
  onClose,
  onCommitted,
  onError
}) => {
  useModalBackHandler(isOpen, onClose);
  const isBrowserOnline = useOnlineStatus();
  const isOnline = isBrowserOnline && !offlineMode;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState<boolean>(false);
  const [candidates, setCandidates] = useState<InternalPhotoCandidate[]>([]);
  const [statusText, setStatusText] = useState<string>('');
  const [truncationWarning, setTruncationWarning] = useState<string | null>(null);
  const [processing, setProcessing] = useState<boolean>(false);
  const [committing, setCommitting] = useState<boolean>(false);

  if (!isOpen) return null;

  async function handleFilesSelected(
    fileList: FileList | File[] | null,
    folderMeta?: { folderName: string; totalMatchingFound: number }
  ) {
    if (!fileList || fileList.length === 0) return;
    const allFiles = Array.from(fileList).filter((f) => isSupportedImageFile(f));
    if (allFiles.length === 0) {
      onError('Select one or more product image files (.jpg, .png, .webp, .heic).');
      return;
    }

    const cappedFiles = allFiles.slice(0, 24);
    const effectiveTotal = folderMeta?.totalMatchingFound ?? allFiles.length;
    if (effectiveTotal > 24) {
      setTruncationWarning(
        folderMeta?.folderName
          ? `Folder "${folderMeta.folderName}" contains ${effectiveTotal} images. Processing the first 24 photos in this batch.`
          : `Selected ${effectiveTotal} photos. Processing the first 24 photos in this batch.`
      );
    } else if (folderMeta?.folderName) {
      setTruncationWarning(null);
      setStatusText(`Loaded ${cappedFiles.length} image(s) from folder "${folderMeta.folderName}".`);
    } else {
      setTruncationWarning(null);
    }

    setProcessing(true);
    try {
      const staged: InternalPhotoCandidate[] = [];
      const unmatchedForVision: Array<{
        idx: number;
        fileName: string;
        thumb384: string;
      }> = [];

      for (let i = 0; i < cappedFiles.length; i += 1) {
        const file = cappedFiles[i];
        setStatusText(`Optimizing photo ${i + 1} of ${cappedFiles.length}...`);

        const fullWebp = await compressImageFileToWebp(file, {
          maxDimension: 1024,
          quality: 0.82,
          maxBytes: 153600
        });

        const localMatch = preMatchPhotoFilenameToSku(file.name, products);
        if (localMatch?.sku) {
          staged.push({
            photoIndex: i,
            fileName: file.name,
            previewDataUrl: fullWebp.dataUrl,
            fullQualityWebpDataUrl: fullWebp.dataUrl,
            matchedSku: localMatch.sku,
            matchedBy: 'FILENAME_LOCAL',
            confidence: localMatch.confidence,
            approved: localMatch.confidence >= 0.75
          });
        } else {
          const thumbWebp = await compressImageFileToWebp(file, {
            maxDimension: 384,
            quality: 0.76,
            maxBytes: 61440,
            squarePad: true
          });
          unmatchedForVision.push({
            idx: i,
            fileName: file.name,
            thumb384: thumbWebp.dataUrl
          });
          staged.push({
            photoIndex: i,
            fileName: file.name,
            previewDataUrl: fullWebp.dataUrl,
            fullQualityWebpDataUrl: fullWebp.dataUrl,
            matchedSku: null,
            matchedBy: 'MANUAL',
            confidence: 0,
            approved: false
          });
        }
      }

      if (unmatchedForVision.length > 0 && isOnline && aiConfigured) {
        for (let offset = 0; offset < unmatchedForVision.length; offset += 8) {
          const chunk = unmatchedForVision.slice(offset, offset + 8);
          setStatusText(
            `Matching photos ${offset + 1}–${offset + chunk.length} with AI Vision...`
          );
          const res = await fetch('/api/v1/ai/photo-batch-match', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              photos: chunk.map((item) => ({
                fileName: item.fileName,
                dataUrl: item.thumb384
              }))
            })
          });
          const json = await res.json();
          if (res.ok && json.status === 'ok' && Array.isArray(json.matches)) {
            json.matches.forEach(
              (m: { photoIndex: number; matchedSku: string | null; confidence: number }) => {
                const sourceItem = chunk[m.photoIndex];
                if (!sourceItem) return;
                const target = staged.find((s) => s.photoIndex === sourceItem.idx);
                if (target && m.matchedSku) {
                  target.matchedSku = m.matchedSku;
                  target.matchedBy = 'GEMINI_VISION';
                  target.confidence = Number(m.confidence) || 0;
                  target.approved = target.confidence >= 0.75;
                }
              }
            );
          }
        }
      }

      setCandidates(staged);
      setStatusText('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Batch photo matching failed.');
    } finally {
      setProcessing(false);
    }
  }

  async function handleCommitApproved() {
    const approvedRows = candidates.filter((c) => c.approved && c.matchedSku);
    if (approvedRows.length === 0) {
      onError('Approve at least one photo with an assigned SKU first.');
      return;
    }

    setCommitting(true);
    try {
      const assignments: Array<{ sku: string; imageUrl: string }> = [];
      for (let i = 0; i < approvedRows.length; i += 1) {
        const row = approvedRows[i];
        setStatusText(`Uploading WebP ${i + 1} of ${approvedRows.length} (${row.matchedSku})...`);
        const upRes = await fetch('/api/v1/media/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sku: row.matchedSku,
            dataUrl: row.fullQualityWebpDataUrl
          })
        });
        const upJson = await upRes.json();
        if (!upRes.ok || upJson.status !== 'ok') {
          onError(upJson.message || `Failed uploading image for ${row.matchedSku}.`);
          return;
        }
        assignments.push({
          sku: row.matchedSku!,
          imageUrl: upJson.imageUrl
        });
      }

      const batchRes = await fetch('/api/v1/products/batch-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignments })
      });
      const batchJson = await batchRes.json();
      if (!batchRes.ok || batchJson.status !== 'ok' || !batchJson.data) {
        onError(batchJson.message || 'Unable to assign uploaded product images.');
        return;
      }

      trackBatchPhotoMatch({
        matchedBy: isOnline && aiConfigured ? 'HYBRID' : 'FILENAME_LOCAL',
        matchedPhotosCount: assignments.length,
        totalPhotosCount: candidates.length
      });

      onCommitted(
        batchJson.data,
        `Updated ${assignments.length} catalog product photo(s) as optimized WebP.`
      );
      setCandidates([]);
      onClose();
    } catch {
      onError('Network error while committing product photos.');
    } finally {
      setCommitting(false);
      setStatusText('');
    }
  }

  const approvedCount = candidates.filter((c) => c.approved && c.matchedSku).length;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      style={{
        paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
        paddingBottom: 'calc(var(--meridian-safe-bottom) + 1rem)'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bezel-outer w-full max-w-3xl max-h-[88dvh] overflow-y-auto"
      >
        <div className="bezel-inner p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <div>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                BATCH PRODUCT PHOTO MATCHER
              </span>
              <h3 className="font-display font-extrabold text-lg text-[#0F172A]">
                Multi-Photo Catalog Matcher &amp; Approval Tray
              </h3>
              <p className="text-xs text-[#475569] mt-0.5">
                Select up to 24 product photos. Filenames match locally first; remaining photos use AI Vision when online.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 rounded-xl bevel-slate font-mono text-sm font-bold cursor-pointer flex items-center justify-center shrink-0"
              aria-label="Close modal"
            >
              ✕
            </button>
          </div>

          {!isOnline && (
            <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/50 text-xs font-semibold text-[#92400E]">
              Device is offline. Local filename SKU matching and manual assignment remain active; AI Vision matching resumes when online.
            </div>
          )}

          {truncationWarning && (
            <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/50 text-xs font-bold text-[#92400E]">
              {truncationWarning}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0]">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={processing || committing}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-12 px-4 rounded-xl bevel-emerald text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {processing ? 'Matching Photos...' : 'Select Photos (Up to 24)'}
              </button>
              <button
                type="button"
                disabled={processing || committing}
                onClick={() => setIsFolderPickerOpen(true)}
                className="min-h-12 px-4 rounded-xl bevel-slate text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                Import Folder (Device / Drive)
              </button>
            </div>

            {statusText && (
              <span className="font-mono text-xs font-bold text-[#0F523E]">{statusText}</span>
            )}
          </div>

          {candidates.length > 0 && (
            <div className="space-y-2.5 max-h-[42dvh] overflow-y-auto pr-1">
              {candidates.map((item) => (
                <div
                  key={item.photoIndex}
                  className={`p-3 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                    item.approved && item.matchedSku
                      ? 'bg-[#ECFDF5]/60 border-[#10B981]/40'
                      : 'bg-[#F8FAFC] border-[#E2E8F0]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={item.approved}
                      onChange={(e) =>
                        setCandidates((prev) =>
                          prev.map((c) =>
                            c.photoIndex === item.photoIndex
                              ? { ...c, approved: e.target.checked }
                              : c
                          )
                        )
                      }
                      className="w-5 h-5 accent-[#0F523E] shrink-0 cursor-pointer"
                    />
                    <img
                      src={item.previewDataUrl}
                      alt={item.fileName}
                      className="w-14 h-14 rounded-xl bg-white border border-[#CBD5E1] object-contain p-1 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-[#0F172A] truncate">
                        {item.fileName}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="px-2 py-0.5 rounded-md bg-white border border-[#CBD5E1] font-mono text-[10px] font-bold text-[#475569]">
                          {item.matchedBy === 'FILENAME_LOCAL'
                            ? 'Filename Match'
                            : item.matchedBy === 'GEMINI_VISION'
                            ? 'AI Vision Match'
                            : 'Manual Selection'}
                        </span>
                        {item.confidence > 0 && (
                          <span className="font-mono text-[10px] font-bold text-[#0F523E]">
                            {Math.round(item.confidence * 100)}% confidence
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <select
                    value={item.matchedSku || ''}
                    onChange={(e) => {
                      const val = e.target.value || null;
                      setCandidates((prev) =>
                        prev.map((c) =>
                          c.photoIndex === item.photoIndex
                            ? {
                                ...c,
                                matchedSku: val,
                                matchedBy: val ? c.matchedBy : 'MANUAL',
                                approved: Boolean(val)
                              }
                            : c
                        )
                      );
                    }}
                    className="min-h-11 sm:w-64 rounded-xl bg-white border border-[#CBD5E1] px-3 text-xs font-bold text-[#0F172A]"
                  >
                    <option value="">Assign SKU...</option>
                    {products.map((p) => (
                      <option key={p.sku} value={p.sku}>
                        {p.sku} • {p.title}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-[#475569]">
              {approvedCount} of {candidates.length} photo(s) approved
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-12 px-4 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={committing || processing || approvedCount === 0}
                onClick={handleCommitApproved}
                className="min-h-12 px-5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer disabled:opacity-50"
              >
                {committing ? 'Applying Photos...' : `Apply ${approvedCount} Photo(s)`}
              </button>
            </div>
          </div>
        </div>
      </div>

      <FolderImportModal
        isOpen={isFolderPickerOpen}
        title="Import Product Photo Folder"
        subtitle="Select a device or Google Drive folder of product images to auto-match against your catalog SKUs."
        acceptKinds={['image']}
        maxFiles={24}
        offlineMode={offlineMode}
        onClose={() => setIsFolderPickerOpen(false)}
        onImported={(res: FolderImportResult) => {
          void handleFilesSelected(res.files, {
            folderName: res.folderName,
            totalMatchingFound: res.totalMatchingFound
          });
        }}
      />
    </div>
  );
};
