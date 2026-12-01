import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CurrencyCode,
  MeridianBootstrapData,
  StagedPurchaseLine,
  UomType
} from '../../types';
import { formatCurrency, generateUuidV7 } from '../../domain/currency-uom.js';
import {
  compressImageFileToWebp,
  isSupportedImageFile,
  isSupportedPdfFile
} from '../../lib/webp-media';
import { FolderImportResult } from '../../lib/folder-import';
import { FolderImportModal } from '../shared/FolderImportModal';
import { rasterizePdfToWebpPages } from '../../lib/pdf-rasterizer';
import { trackPurchaseIntakeParse } from '../../lib/telemetry.js';
import { useOnlineStatus } from '../../hooks/useConnectivityAndIme';

const INTAKE_DRAFT_STORAGE_KEY = 'meridian_purchase_intake_draft_v1';

interface AdminPurchaseIntakeTabProps {
  data: MeridianBootstrapData;
  currency: CurrencyCode;
  offlineMode: boolean;
  onDataUpdated: (updated: MeridianBootstrapData, toastMessage: string) => void;
  onError: (msg: string) => void;
  onOpenBatchPhotoMatcher: () => void;
}

interface StoredIntakeDraft {
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  lines: StagedPurchaseLine[];
  pdfTruncatedNotice: string | null;
}

function createBlankLine(defaultSku = '', defaultTitle = '', unitCost = 95, unitPrice = 155): StagedPurchaseLine {
  return {
    lineId: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    matchType: defaultSku ? 'EXISTING_SKU' : 'NEW_SKU',
    matchedSku: defaultSku || `NEW-${Math.floor(100 + Math.random() * 899)}`,
    title: defaultTitle,
    category: 'Cooling & HVAC',
    uom: 'UNIT',
    casePackQty: 6,
    billedQty: 12,
    goodReceivedQty: 12,
    damagedReceivedQty: 0,
    damageConditionNotes: '',
    unitCostBaseTtd: unitCost,
    suggestedUnitPriceTtd: unitPrice,
    confidence: 1,
    selected: true
  };
}

export const AdminPurchaseIntakeTab: React.FC<AdminPurchaseIntakeTabProps> = ({
  data,
  currency,
  offlineMode,
  onDataUpdated,
  onError,
  onOpenBatchPhotoMatcher
}) => {
  const isBrowserOnline = useOnlineStatus();
  const isOnline = isBrowserOnline && !offlineMode;
  const aiConfigured = data.aiConfigured !== false;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState<boolean>(false);

  const initialDraft = useMemo<StoredIntakeDraft | null>(() => {
    try {
      const raw = localStorage.getItem(INTAKE_DRAFT_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as StoredIntakeDraft) : null;
    } catch {
      return null;
    }
  }, []);

  const [supplierName, setSupplierName] = useState<string>(
    initialDraft?.supplierName || 'Tropical Electrical & HVAC Distributors'
  );
  const [invoiceNumber, setInvoiceNumber] = useState<string>(
    initialDraft?.invoiceNumber || `INV-${new Date().getFullYear()}-104`
  );
  const [invoiceDate, setInvoiceDate] = useState<string>(
    initialDraft?.invoiceDate || new Date().toISOString().slice(0, 10)
  );
  const [lines, setLines] = useState<StagedPurchaseLine[]>(() => {
    if (initialDraft?.lines && initialDraft.lines.length > 0) {
      return initialDraft.lines;
    }
    return [];
  });
  const [pdfTruncatedNotice, setPdfTruncatedNotice] = useState<string | null>(
    initialDraft?.pdfTruncatedNotice || null
  );
  const [parseStatus, setParseStatus] = useState<string>('');
  const [parsing, setParsing] = useState<boolean>(false);
  const [committing, setCommitting] = useState<boolean>(false);

  useEffect(() => {
    try {
      const payload: StoredIntakeDraft = {
        supplierName,
        invoiceNumber,
        invoiceDate,
        lines,
        pdfTruncatedNotice
      };
      localStorage.setItem(INTAKE_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [supplierName, invoiceNumber, invoiceDate, lines, pdfTruncatedNotice]);

  async function handleFilesSelected(
    fileList: FileList | File[] | null,
    folderMeta?: { folderName: string; totalMatchingFound: number }
  ) {
    if (!fileList || fileList.length === 0) return;
    if (!isOnline) {
      onError('Reconnect to the internet to run AI receipt extraction, or add lines manually.');
      return;
    }

    setParsing(true);
    setPdfTruncatedNotice(null);
    try {
      const pagesDataUrls: string[] = [];
      let truncatedMsg: string | null =
        folderMeta && folderMeta.totalMatchingFound > 8
          ? `Folder "${folderMeta.folderName}" contained ${folderMeta.totalMatchingFound} files. Processing up to 8 document pages in this batch.`
          : null;
      const files = Array.from(fileList);

      for (let fIdx = 0; fIdx < files.length; fIdx += 1) {
        if (pagesDataUrls.length >= 8) {
          truncatedMsg =
            'Parsed the first 8 document pages in this run. Upload remaining pages separately or add remaining items manually.';
          break;
        }
        const file = files[fIdx];
        const isPdf = isSupportedPdfFile(file);

        if (isPdf) {
          const remainingSlots = 8 - pagesDataUrls.length;
          const pdfResult = await rasterizePdfToWebpPages(file, {
            maxPages: remainingSlots,
            maxDimension: 1280,
            quality: 0.8,
            onPageProgress: (cur, tot) =>
              setParseStatus(`Rasterizing ${file.name} (page ${cur} of ${tot})...`)
          });
          pdfResult.pages.forEach((p) => pagesDataUrls.push(p.dataUrl));
          if (pdfResult.truncated) {
            truncatedMsg = `Parsed pages 1–${pdfResult.pages.length} of ${pdfResult.totalPages} in ${file.name}. Upload remaining pages separately or add remaining items manually so no stock is missed.`;
          }
        } else if (isSupportedImageFile(file)) {
          setParseStatus(`Optimizing receipt image ${file.name}...`);
          const imgRes = await compressImageFileToWebp(file, {
            maxDimension: 1280,
            quality: 0.82,
            maxBytes: 300000
          });
          pagesDataUrls.push(imgRes.dataUrl);
        }
      }

      if (truncatedMsg) {
        setPdfTruncatedNotice(truncatedMsg);
      }

      if (pagesDataUrls.length === 0) {
        onError('Select at least one PDF invoice or receipt image.');
        return;
      }

      setParseStatus(`Extracting line items across ${pagesDataUrls.length} page(s)...`);
      const res = await fetch('/api/v1/ai/purchase-intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pages: pagesDataUrls })
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok') {
        onError(json.message || 'AI receipt extraction is currently unavailable.');
        return;
      }

      if (json.supplierName) setSupplierName(json.supplierName);
      if (json.invoiceNumber) setInvoiceNumber(json.invoiceNumber);
      if (json.invoiceDate) setInvoiceDate(json.invoiceDate);
      if (Array.isArray(json.lines)) {
        setLines(json.lines);
        const totalDamaged = json.lines.reduce(
          (acc: number, l: StagedPurchaseLine) => acc + (Number(l.damagedReceivedQty) || 0),
          0
        );
        const estCost = json.lines.reduce(
          (acc: number, l: StagedPurchaseLine) =>
            acc +
            ((Number(l.goodReceivedQty) || 0) + (Number(l.damagedReceivedQty) || 0)) *
              (Number(l.unitCostBaseTtd) || 0),
          0
        );
        trackPurchaseIntakeParse({
          intakeSource: 'GEMINI_VISION',
          lineCount: json.lines.length,
          damagedUnits: totalDamaged,
          estimatedTotal: estCost
        });
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to parse supplier receipt.');
    } finally {
      setParsing(false);
      setParseStatus('');
    }
  }

  function handleAddManualLine() {
    const firstProd = data.products[0];
    setLines((prev) => [
      ...prev,
      createBlankLine(
        firstProd?.sku || '',
        firstProd?.title || '',
        firstProd?.costPriceTtd ?? 95,
        firstProd?.unitPriceTtd ?? 165
      )
    ]);
  }

  function updateLine(lineId: string, patch: Partial<StagedPurchaseLine>) {
    setLines((prev) =>
      prev.map((l) => (l.lineId === lineId ? { ...l, ...patch } : l))
    );
  }

  function handleSelectExistingSku(lineId: string, skuCode: string) {
    if (skuCode === '__NEW__') {
      updateLine(lineId, {
        matchType: 'NEW_SKU',
        matchedSku: `NEW-${Math.floor(100 + Math.random() * 899)}`,
        title: ''
      });
      return;
    }
    const found = data.products.find((p) => p.sku === skuCode);
    if (!found) return;
    updateLine(lineId, {
      matchType: 'EXISTING_SKU',
      matchedSku: found.sku,
      title: found.title,
      category: found.category,
      casePackQty: found.casePackQty,
      unitCostBaseTtd: found.costPriceTtd ?? Math.round(found.unitPriceTtd * 0.62 * 100) / 100,
      suggestedUnitPriceTtd: found.unitPriceTtd
    });
  }

  const summary = useMemo(() => {
    let selectedCount = 0;
    let totalGoodBaseUnits = 0;
    let totalDamagedBaseUnits = 0;
    let totalCostTtd = 0;

    for (const l of lines) {
      if (!l.selected) continue;
      selectedCount += 1;
      const mult = l.uom === 'CASE' ? Math.max(1, l.casePackQty) : 1;
      const goodBase = Math.max(0, Number(l.goodReceivedQty) || 0) * mult;
      const dmgBase = Math.max(0, Number(l.damagedReceivedQty) || 0) * mult;
      totalGoodBaseUnits += goodBase;
      totalDamagedBaseUnits += dmgBase;
      totalCostTtd += (goodBase + dmgBase) * Math.max(0, Number(l.unitCostBaseTtd) || 0);
    }

    return {
      selectedCount,
      totalGoodBaseUnits,
      totalDamagedBaseUnits,
      totalCostTtd
    };
  }, [lines]);

  async function handleCommitStock() {
    const selectedLines = lines.filter((l) => l.selected);
    if (selectedLines.length === 0) {
      onError('Select at least one receipt line to receive into inventory.');
      return;
    }

    for (const l of selectedLines) {
      if (!l.matchedSku.trim() || !l.title.trim()) {
        onError('Every selected line must have a SKU code and Product Title.');
        return;
      }
      if (l.damagedReceivedQty > 0 && !l.damageConditionNotes.trim()) {
        onError(`Enter damage condition notes for ${l.matchedSku} (${l.damagedReceivedQty} damaged).`);
        return;
      }
    }

    setCommitting(true);
    try {
      const idempotencyKey = generateUuidV7();
      const res = await fetch('/api/v1/inventory/intake-commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey,
          supplierName: supplierName.trim() || 'Supplier Delivery',
          invoiceNumber: invoiceNumber.trim() || `INV-${Date.now().toString().slice(-5)}`,
          invoiceDate,
          lines: selectedLines
        })
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok' || !json.data) {
        onError(json.message || 'Unable to commit supplier purchase receipt.');
        return;
      }

      setLines([]);
      setPdfTruncatedNotice(null);
      try {
        localStorage.removeItem(INTAKE_DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }

      onDataUpdated(
        json.data,
        `Received +${summary.totalGoodBaseUnits} sellable units${
          summary.totalDamagedBaseUnits > 0
            ? ` and logged ${summary.totalDamagedBaseUnits} damaged unit(s) in Quarantine`
            : ''
        }.`
      );
    } catch {
      onError('Network error while committing purchase intake. Draft saved locally.');
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header & Upload / Manual Controls */}
      <div className="bezel-outer">
        <div className="bezel-inner p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-[#ECFDF5] border border-[#0F523E]/20 font-mono text-[10px] font-extrabold text-[#0F523E]">
                  PURCHASE RECEIPT INTAKE
                </span>
                {data.aiQuota && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-[10px] font-bold text-[#475569]">
                    AI Parses: {data.aiQuota.used}/{data.aiQuota.limit} ({data.aiQuota.month})
                  </span>
                )}
              </div>
              <h2 className="font-display font-extrabold text-lg sm:text-xl text-[#0F172A] mt-1">
                Receive Supplier Invoices &amp; Inspect Damaged Goods
              </h2>
              <p className="text-xs text-[#475569]">
                Upload supplier PDFs or invoice photos to stage sellable warehouse stock and isolate damaged units into Quarantine before approval.
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenBatchPhotoMatcher}
              className="min-h-12 px-4 rounded-xl bevel-slate text-xs font-bold cursor-pointer shrink-0"
            >
              Batch Match Photos
            </button>
          </div>

          {!isOnline && (
            <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B] text-xs font-semibold text-[#92400E]">
              AI document extraction is offline and becomes available once internet connectivity returns. You can add manual stock receipt lines below at any time.
            </div>
          )}

          {isOnline && !aiConfigured && (
            <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#475569]">
              Cloud AI key is not configured on this server instance. Use <strong>+ Manual Stock Line</strong> below to log supplier deliveries and damaged quarantine counts directly.
            </div>
          )}

          {pdfTruncatedNotice && (
            <div className="p-3.5 rounded-xl bg-[#FFFBEB] border-2 border-[#D97706] text-xs font-bold text-[#92400E]">
              {pdfTruncatedNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf,image/*"
              multiple
              onChange={(e) => {
                handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              disabled={!isOnline || !aiConfigured || parsing}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-12 px-5 rounded-xl bevel-emerald text-xs font-extrabold cursor-pointer disabled:opacity-45"
            >
              {parsing ? 'Extracting Receipt...' : 'Upload Supplier PDF / Receipt Photos'}
            </button>

            <button
              type="button"
              disabled={!isOnline || !aiConfigured || parsing}
              onClick={() => setIsFolderPickerOpen(true)}
              className="min-h-12 px-4 rounded-xl bevel-slate text-xs font-extrabold cursor-pointer disabled:opacity-45"
            >
              Import Folder (Device / Drive)
            </button>

            <button
              type="button"
              onClick={handleAddManualLine}
              className="min-h-12 px-4 rounded-xl bevel-slate text-xs font-bold cursor-pointer"
            >
              + Manual Stock Line
            </button>

            {lines.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLines([]);
                  setPdfTruncatedNotice(null);
                  try {
                    localStorage.removeItem(INTAKE_DRAFT_STORAGE_KEY);
                  } catch {
                    // ignore
                  }
                }}
                className="min-h-12 px-3.5 rounded-xl text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
              >
                Clear Draft
              </button>
            )}

            {parseStatus && (
              <span className="font-mono text-xs font-bold text-[#0F523E]">{parseStatus}</span>
            )}
          </div>
        </div>
      </div>

      {/* Supplier Header Metadata + Editable Staging Lines */}
      <div className="bezel-outer">
        <div className="bezel-inner p-4 sm:p-5 space-y-3.5">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="col-span-2 sm:col-span-1">
              <label className="font-bold text-[#0F172A] block mb-1">Supplier Name</label>
              <input
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Supplier company name"
                className="w-full min-h-10 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
              />
            </div>
            <div>
              <label className="font-bold text-[#0F172A] block mb-1">Invoice #</label>
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="INV-2026-001"
                className="w-full min-h-10 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-[#0F172A]"
              />
            </div>
            <div>
              <label className="font-bold text-[#0F172A] block mb-1">Receipt Date</label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full min-h-10 px-2.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-[#0F172A]"
              />
            </div>
          </div>

          {/* Top Approval Bar when lines are staged so primary CTA is always accessible */}
          {lines.length > 0 && (
            <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-[#ECFDF5] border border-[#10B981]/30 font-extrabold text-[#065F46] whitespace-nowrap">
                  +{summary.totalGoodBaseUnits} Good
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-[#FFFBEB] border border-[#F59E0B]/40 font-extrabold text-[#92400E] whitespace-nowrap">
                  +{summary.totalDamagedBaseUnits} Quarantine
                </span>
                <span className="font-bold text-[#0F172A] whitespace-nowrap tabular-nums">
                  Cost: {formatCurrency(summary.totalCostTtd, currency)}
                </span>
              </div>

              <button
                type="button"
                disabled={committing || summary.selectedCount === 0}
                onClick={handleCommitStock}
                className="min-h-11 px-4 rounded-xl bevel-emerald text-xs font-extrabold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {committing
                  ? 'Committing...'
                  : summary.totalDamagedBaseUnits > 0
                    ? 'Commit Good Stock & Quarantine Damaged'
                    : `Approve & Receive ${summary.selectedCount} ${summary.selectedCount === 1 ? 'Line' : 'Lines'}`}
              </button>
            </div>
          )}

          {lines.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] text-center space-y-2">
              <div className="font-display font-bold text-sm text-[#0F172A]">
                No purchase lines staged yet
              </div>
              <p className="text-xs text-[#64748B]">
                Upload a supplier PDF or photo receipt above, or tap <strong>+ Manual Stock Line</strong> to record incoming stock and damaged quarantine counts.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {lines.map((line) => (
                <div
                  key={line.lineId}
                  className={`rounded-2xl border p-3.5 space-y-2.5 text-xs ${
                    line.damagedReceivedQty > 0
                      ? 'bg-[#FFFBEB]/65 border-[#F59E0B]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={line.selected}
                        onChange={(e) => updateLine(line.lineId, { selected: e.target.checked })}
                        className="w-4 h-4 accent-[#0F523E] cursor-pointer shrink-0"
                      />
                      <span
                        className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-extrabold shrink-0 ${
                          line.matchType === 'EXISTING_SKU'
                            ? 'bg-[#ECFDF5] text-[#065F46] border border-[#10B981]/30'
                            : 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#93C5FD]'
                        }`}
                      >
                        {line.matchType === 'EXISTING_SKU' ? 'Existing SKU' : 'New SKU'}
                      </span>
                      {line.matchType === 'EXISTING_SKU' && line.title && (
                        <span className="font-bold text-[#0F172A] truncate">
                          {line.title}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setLines((prev) => prev.filter((item) => item.lineId !== line.lineId))
                      }
                      className="min-h-8 px-2 rounded-lg text-[11px] font-bold text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer shrink-0"
                    >
                      Remove
                    </button>
                  </div>

                  {/* Row 1: SKU Binding + UOM (+ New SKU fields when creating new) */}
                  <div className="grid grid-cols-12 gap-2 items-end">
                    <div className="col-span-8">
                      <label className="font-semibold text-[#475569] block mb-1">Catalog SKU</label>
                      <select
                        value={line.matchType === 'EXISTING_SKU' ? line.matchedSku : '__NEW__'}
                        onChange={(e) => handleSelectExistingSku(line.lineId, e.target.value)}
                        className="w-full min-h-10 px-2.5 pr-7 rounded-xl bg-white border border-[#CBD5E1] font-bold text-[#0F172A] truncate"
                      >
                        <option value="__NEW__">+ Create New SKU</option>
                        {data.products.map((p) => (
                          <option key={p.sku} value={p.sku}>
                            {p.sku} • {p.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-span-4">
                      <label className="font-semibold text-[#475569] block mb-1">UOM</label>
                      <select
                        value={line.uom}
                        onChange={(e) =>
                          updateLine(line.lineId, { uom: e.target.value as UomType })
                        }
                        className="w-full min-h-10 px-2 pr-6 rounded-xl bg-white border border-[#CBD5E1] font-mono font-bold text-[#0F172A]"
                      >
                        <option value="UNIT">UNIT</option>
                        <option value="CASE">CASE ({line.casePackQty}u)</option>
                      </select>
                    </div>

                    {line.matchType === 'NEW_SKU' && (
                      <>
                        <div className="col-span-5">
                          <label className="font-semibold text-[#475569] block mb-1">New SKU Code</label>
                          <input
                            type="text"
                            value={line.matchedSku}
                            onChange={(e) =>
                              updateLine(line.lineId, { matchedSku: e.target.value.toUpperCase() })
                            }
                            className="w-full min-h-10 px-2.5 rounded-xl bg-white border border-[#CBD5E1] font-mono font-bold text-[#0F172A]"
                          />
                        </div>
                        <div className="col-span-7">
                          <label className="font-semibold text-[#475569] block mb-1">Product Title</label>
                          <input
                            type="text"
                            value={line.title}
                            onChange={(e) => updateLine(line.lineId, { title: e.target.value })}
                            placeholder="Product description"
                            className="w-full min-h-10 px-2.5 rounded-xl bg-white border border-[#CBD5E1] text-[#0F172A]"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Row 2: Billed Qty, Good Qty, Damaged Qty (Aligned 3-Column Split) */}
                  <div className="grid grid-cols-3 gap-2 items-end">
                    <div>
                      <label className="font-semibold text-[#475569] block mb-1 whitespace-nowrap">
                        Billed Qty
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={line.billedQty}
                        onChange={(e) =>
                          updateLine(line.lineId, {
                            billedQty: Math.max(0, Number(e.target.value) || 0)
                          })
                        }
                        className="w-full min-h-10 px-2.5 rounded-xl bg-white border border-[#CBD5E1] font-mono font-bold tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="font-bold text-[#0F523E] block mb-1 whitespace-nowrap">
                        Good Qty
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={line.goodReceivedQty}
                        onChange={(e) =>
                          updateLine(line.lineId, {
                            goodReceivedQty: Math.max(0, Number(e.target.value) || 0)
                          })
                        }
                        className="w-full min-h-10 px-2.5 rounded-xl bg-white border border-[#10B981] font-mono font-extrabold text-[#065F46] tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="font-bold text-[#B45309] block mb-1 whitespace-nowrap">
                        Damaged Qty
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={line.damagedReceivedQty}
                        onChange={(e) =>
                          updateLine(line.lineId, {
                            damagedReceivedQty: Math.max(0, Number(e.target.value) || 0)
                          })
                        }
                        className="w-full min-h-10 px-2.5 rounded-xl bg-white border border-[#F59E0B] font-mono font-extrabold text-[#92400E] tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Row 3: Unit Cost & Sell Price */}
                  <div className="grid grid-cols-2 gap-2 items-end">
                    <div>
                      <label className="font-semibold text-[#475569] block mb-1 whitespace-nowrap">
                        Unit Cost (TTD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={line.unitCostBaseTtd}
                        onChange={(e) =>
                          updateLine(line.lineId, {
                            unitCostBaseTtd: Math.max(0, Number(e.target.value) || 0)
                          })
                        }
                        className="w-full min-h-10 px-2.5 rounded-xl bg-white border border-[#CBD5E1] font-mono tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="font-semibold text-[#475569] block mb-1 whitespace-nowrap">
                        Sell Price (TTD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={line.suggestedUnitPriceTtd}
                        onChange={(e) =>
                          updateLine(line.lineId, {
                            suggestedUnitPriceTtd: Math.max(0, Number(e.target.value) || 0)
                          })
                        }
                        className="w-full min-h-10 px-2.5 rounded-xl bg-white border border-[#CBD5E1] font-mono font-bold tabular-nums"
                      />
                    </div>
                  </div>

                  {line.damagedReceivedQty > 0 && (
                    <div>
                      <label className="font-bold text-[#92400E] block mb-1">
                        Damage / Quarantine Notes ({line.damagedReceivedQty} damaged) *
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={line.damageConditionNotes}
                        onChange={(e) =>
                          updateLine(line.lineId, { damageConditionNotes: e.target.value })
                        }
                        placeholder="Describe crushed carton, moisture damage, or missing parts..."
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#F59E0B] text-xs text-[#0F172A] leading-snug resize-none"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Bottom Approval Summary Footer */}
          {lines.length > 0 && (
            <div className="pt-3 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-xl bg-[#ECFDF5] border border-[#10B981]/30 font-extrabold text-[#065F46]">
                  +{summary.totalGoodBaseUnits} Sellable Units
                </span>
                <span className="px-2.5 py-1 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 font-extrabold text-[#92400E]">
                  +{summary.totalDamagedBaseUnits} Quarantine Units
                </span>
                <span className="font-bold text-[#0F172A] whitespace-nowrap tabular-nums">
                  Landed Cost: {formatCurrency(summary.totalCostTtd, currency)}
                </span>
              </div>

              <button
                type="button"
                disabled={committing || summary.selectedCount === 0}
                onClick={handleCommitStock}
                className="min-h-12 px-5 rounded-xl bevel-emerald text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {committing
                  ? 'Committing Stock...'
                  : summary.totalDamagedBaseUnits > 0
                    ? 'Commit Good Stock & Quarantine Damaged'
                    : `Approve & Receive ${summary.selectedCount} ${summary.selectedCount === 1 ? 'Line' : 'Lines'}`}
              </button>
            </div>
          )}
        </div>
      </div>

      <FolderImportModal
        isOpen={isFolderPickerOpen}
        title="Import Supplier Receipt Folder"
        subtitle="Select a device or Google Drive folder containing supplier PDFs or invoice photos (up to 8 pages per run)."
        acceptKinds={['pdf', 'image']}
        maxFiles={8}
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
