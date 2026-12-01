import React, { useEffect, useRef, useState } from 'react';
import { CurrencyCode, MeridianBootstrapData, ProductItem } from '../../types';
import { resolveMediaUrl } from '../../lib/media-config.js';
import { compressImageFileToWebp } from '../../lib/webp-media';
import { useModalBackHandler } from '../../hooks/useConnectivityAndIme';

interface ProductUpsertModalProps {
  isOpen: boolean;
  initialProduct: ProductItem | null;
  existingProductsCount: number;
  currency: CurrencyCode;
  onClose: () => void;
  onSaved: (updatedData: MeridianBootstrapData, sku: string, title: string) => void;
  onError: (msg: string) => void;
}

const CATEGORIES = [
  'Cooling & HVAC',
  'Plumbing & Conduit',
  'Industrial Lighting',
  'Power & Machinery',
  'Electrical & Breakers'
];

export const ProductUpsertModal: React.FC<ProductUpsertModalProps> = ({
  isOpen,
  initialProduct,
  existingProductsCount,
  onClose,
  onSaved,
  onError
}) => {
  useModalBackHandler(isOpen, onClose);

  const isEditing = Boolean(initialProduct);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [sku, setSku] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [unitPriceTtd, setUnitPriceTtd] = useState<number>(150);
  const [casePriceTtd, setCasePriceTtd] = useState<number>(840);
  const [costPriceTtd, setCostPriceTtd] = useState<number>(95);
  const [casePackQty, setCasePackQty] = useState<number>(6);
  const [onHandStockUnits, setOnHandStockUnits] = useState<number>(0);
  const [warehouseStockUnits, setWarehouseStockUnits] = useState<number>(48);
  const [specs, setSpecs] = useState<string>('');
  const [existingImage, setExistingImage] = useState<string>('/assets/products/prod_fan_10w.webp');

  const [stagedWebp, setStagedWebp] = useState<{
    dataUrl: string;
    byteLength: number;
    width: number;
    height: number;
  } | null>(null);
  const [compressing, setCompressing] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    setStagedWebp(null);
    if (initialProduct) {
      setSku(initialProduct.sku);
      setTitle(initialProduct.title);
      setCategory(initialProduct.category || CATEGORIES[0]);
      setUnitPriceTtd(initialProduct.unitPriceTtd);
      setCasePriceTtd(initialProduct.casePriceTtd);
      setCostPriceTtd(
        initialProduct.costPriceTtd ??
          Math.round(initialProduct.unitPriceTtd * 0.62 * 100) / 100
      );
      setCasePackQty(initialProduct.casePackQty || 1);
      setOnHandStockUnits(initialProduct.onHandStockUnits ?? initialProduct.vanStockUnits ?? 0);
      setWarehouseStockUnits(initialProduct.warehouseStockUnits ?? 0);
      setSpecs(initialProduct.specs || '');
      setExistingImage(initialProduct.image || '/assets/products/prod_fan_10w.webp');
    } else {
      setSku(`SKU-${Math.floor(100 + existingProductsCount * 7)}`);
      setTitle('');
      setCategory(CATEGORIES[0]);
      setUnitPriceTtd(150);
      setCasePriceTtd(840);
      setCostPriceTtd(95);
      setCasePackQty(6);
      setOnHandStockUnits(0);
      setWarehouseStockUnits(24);
      setSpecs('Commercial B2B Grade');
      setExistingImage('/assets/products/prod_fan_10w.webp');
    }
  }, [isOpen, initialProduct, existingProductsCount]);

  async function handlePhotoSelected(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setCompressing(true);
    try {
      const result = await compressImageFileToWebp(file, {
        maxDimension: 1024,
        quality: 0.82,
        maxBytes: 153600
      });
      setStagedWebp(result);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to optimize selected photo.');
    } finally {
      setCompressing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanSku = sku.trim().toUpperCase();
    const cleanTitle = title.trim();
    if (!cleanSku || !cleanTitle) {
      onError('SKU and Product Title are required.');
      return;
    }

    setSaving(true);
    try {
      let finalImageUrl = existingImage;
      if (stagedWebp) {
        const uploadRes = await fetch('/api/v1/media/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sku: cleanSku,
            dataUrl: stagedWebp.dataUrl
          })
        });
        const uploadJson = await uploadRes.json();
        if (!uploadRes.ok || uploadJson.status !== 'ok') {
          onError(uploadJson.message || 'Unable to store compressed WebP image.');
          return;
        }
        finalImageUrl = uploadJson.imageUrl;
      }

      const payload: Record<string, unknown> = {
        sku: cleanSku,
        title: cleanTitle,
        category,
        image: finalImageUrl,
        unitPriceTtd: Number(unitPriceTtd) || 1,
        casePriceTtd: Number(casePriceTtd) || Number(unitPriceTtd) || 1,
        costPriceTtd: Number(costPriceTtd) || 0,
        casePackQty: Math.max(1, Number(casePackQty) || 1),
        specs: specs.trim() || 'Commercial B2B Grade'
      };

      if (!isEditing) {
        payload.onHandStockUnits = Math.max(0, Number(onHandStockUnits) || 0);
        payload.warehouseStockUnits = Math.max(0, Number(warehouseStockUnits) || 0);
      }

      const res = await fetch('/api/v1/products/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok' || !json.data) {
        onError(json.message || 'Unable to save product.');
        return;
      }

      onSaved(json.data, cleanSku, cleanTitle);
      onClose();
    } catch {
      onError('Network error while saving catalog product.');
    } finally {
      setSaving(false);
    }
  }

  if (!isOpen) return null;

  const previewSrc = stagedWebp ? stagedWebp.dataUrl : resolveMediaUrl(existingImage);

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
        className="bezel-outer w-full max-w-xl max-h-[88dvh] overflow-y-auto"
      >
        <form onSubmit={handleSubmit} className="bezel-inner p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <div>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                {isEditing ? 'EDIT CATALOG PRODUCT' : 'NEW CATALOG PRODUCT'}
              </span>
              <h3 className="font-display font-extrabold text-lg text-[#0F172A]">
                {isEditing ? `${initialProduct?.sku} • ${initialProduct?.title}` : 'Add Master SKU'}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 rounded-xl bevel-slate font-mono text-sm font-bold cursor-pointer flex items-center justify-center"
              aria-label="Close modal"
            >
              ✕
            </button>
          </div>

          {/* Photo Capture & WebP Optimization Box */}
          <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <img
              src={previewSrc}
              alt={title || sku}
              className="w-20 h-20 rounded-xl bg-white border border-[#CBD5E1] object-contain p-1.5 shrink-0"
            />
            <div className="flex-1 space-y-2 w-full">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#0F172A]">Product Photo</span>
                {stagedWebp ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#ECFDF5] border border-[#10B981]/30 font-mono text-[10px] font-bold text-[#065F46]">
                    Optimized WebP • {Math.max(1, Math.round(stagedWebp.byteLength / 1024))} KB ({stagedWebp.width}×{stagedWebp.height})
                  </span>
                ) : (
                  <span className="font-mono text-[10px] text-[#64748B]">
                    Auto-compressed to &lt;150 KB WebP
                  </span>
                )}
              </div>

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  handlePhotoSelected(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  handlePhotoSelected(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={compressing}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-12 px-3 rounded-xl bevel-emerald text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <span>{compressing ? 'Optimizing...' : 'Take Photo'}</span>
                </button>
                <button
                  type="button"
                  disabled={compressing}
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-12 px-3 rounded-xl bevel-slate text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <span>Choose Photo</span>
                </button>
              </div>
            </div>
          </div>

          {/* Metadata & Pricing Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-bold text-[#0F172A] block mb-1">SKU Code *</label>
              <input
                type="text"
                required
                disabled={isEditing}
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold text-[#0F172A] disabled:opacity-65"
              />
            </div>

            <div>
              <label className="font-bold text-[#0F172A] block mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-bold text-[#0F172A]"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="font-bold text-[#0F172A] block mb-1">Product Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., 12-Inch High-Velocity Industrial Floor Fan"
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
              />
            </div>

            <div>
              <label className="font-bold text-[#0F172A] block mb-1">Unit Price (TTD) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={unitPriceTtd}
                onChange={(e) => setUnitPriceTtd(Number(e.target.value))}
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold"
              />
            </div>

            <div>
              <label className="font-bold text-[#0F172A] block mb-1">Case Price (TTD) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={casePriceTtd}
                onChange={(e) => setCasePriceTtd(Number(e.target.value))}
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold"
              />
            </div>

            <div>
              <label className="font-bold text-[#0F172A] block mb-1">Landed Cost (TTD)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={costPriceTtd}
                onChange={(e) => setCostPriceTtd(Number(e.target.value))}
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono"
              />
            </div>

            <div>
              <label className="font-bold text-[#0F172A] block mb-1">Units per Case</label>
              <input
                type="number"
                min="1"
                value={casePackQty}
                onChange={(e) => setCasePackQty(Math.max(1, Number(e.target.value) || 1))}
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold"
              />
            </div>

            {!isEditing ? (
              <>
                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">
                    Initial Warehouse Stock
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={warehouseStockUnits}
                    onChange={(e) => setWarehouseStockUnits(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">
                    Initial Rep On-Hand Stock
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={onHandStockUnits}
                    onChange={(e) => setOnHandStockUnits(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold"
                  />
                </div>
              </>
            ) : (
              <div className="sm:col-span-2 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] text-[#475569]">
                Existing stock balances (<strong className="font-mono text-[#0F172A]">{warehouseStockUnits}u</strong> Warehouse, <strong className="font-mono text-[#0F172A]">{onHandStockUnits}u</strong> On Hand) are preserved automatically. Use Stock Transfers or Purchase Intake to adjust quantities.
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="font-bold text-[#0F172A] block mb-1">Technical Specs</label>
              <input
                type="text"
                value={specs}
                onChange={(e) => setSpecs(e.target.value)}
                placeholder="Dimensions, ratings, or material specs"
                className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-12 px-4 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || compressing}
              className="min-h-12 px-5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving SKU...' : isEditing ? 'Save Changes' : 'Create Product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
