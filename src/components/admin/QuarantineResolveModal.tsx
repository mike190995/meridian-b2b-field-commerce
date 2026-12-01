import React, { useEffect, useState } from 'react';
import { CurrencyCode, MeridianBootstrapData, QuarantineRecord } from '../../types';
import { formatCurrency, generateUuidV7 } from '../../domain/currency-uom.js';
import { trackQuarantineResolution } from '../../lib/telemetry.js';
import { useModalBackHandler } from '../../hooks/useConnectivityAndIme';

interface QuarantineResolveModalProps {
  record: QuarantineRecord | null;
  currency: CurrencyCode;
  onClose: () => void;
  onResolved: (updatedData: MeridianBootstrapData, summary: string) => void;
  onError: (msg: string) => void;
}

export const QuarantineResolveModal: React.FC<QuarantineResolveModalProps> = ({
  record,
  currency,
  onClose,
  onResolved,
  onError
}) => {
  useModalBackHandler(Boolean(record), onClose);

  const [action, setAction] = useState<'RESTORE_SELLABLE' | 'WRITE_OFF_CLAIM'>('RESTORE_SELLABLE');
  const [qtyUnits, setQtyUnits] = useState<number>(1);
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!record) return;
    setAction('RESTORE_SELLABLE');
    setQtyUnits(Math.max(1, record.remainingUnits));
    setNotes('');
  }, [record?.id]);

  if (!record) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!record) return;
    const cleanNotes = notes.trim();
    if (!cleanNotes) {
      onError('Enter resolution notes for the audit trail.');
      return;
    }

    setSubmitting(true);
    try {
      const idempotencyKey = generateUuidV7();
      const res = await fetch('/api/v1/inventory/quarantine-resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quarantineId: record.id,
          action,
          qtyUnits,
          notes: cleanNotes,
          idempotencyKey
        })
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok' || !json.data) {
        onError(json.message || 'Unable to resolve quarantine units.');
        return;
      }

      trackQuarantineResolution({
        sku: record.sku,
        quarantineAction: action,
        qtyUnits,
        estimatedTotal: qtyUnits * record.unitCostBaseTtd
      });

      const verb =
        action === 'RESTORE_SELLABLE'
          ? `Restored ${qtyUnits}u of ${record.sku} to sellable warehouse stock.`
          : `Wrote off ${qtyUnits}u of ${record.sku} for supplier claim.`;

      onResolved(json.data, verb);
      onClose();
    } catch {
      onError('Network error while resolving quarantine stock.');
    } finally {
      setSubmitting(false);
    }
  }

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
        className="bezel-outer w-full max-w-lg max-h-[88dvh] overflow-y-auto"
      >
        <form onSubmit={handleSubmit} className="bezel-inner p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
            <div className="min-w-0">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#B45309] font-extrabold block">
                QUARANTINE RESOLUTION • {record.id}
              </span>
              <h3 className="font-display font-extrabold text-base sm:text-lg text-[#0F172A] leading-snug">
                {record.sku} • {record.productTitle}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 aspect-square shrink-0 rounded-xl bevel-slate font-mono text-sm font-bold cursor-pointer flex items-center justify-center"
              aria-label="Close modal"
            >
              ✕
            </button>
          </div>

          <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 space-y-1 text-xs">
            <div className="flex items-baseline justify-between gap-3 font-bold text-[#92400E]">
              <span>
                Quarantined: {record.remainingUnits}{' '}
                {record.remainingUnits === 1 ? 'unit' : 'units'}
              </span>
              <span className="font-mono whitespace-nowrap tabular-nums text-right shrink-0">
                Unit Cost: {formatCurrency(record.unitCostBaseTtd, currency)}
              </span>
            </div>
            <p className="text-[#78350F] leading-snug">
              Supplier: <strong>{record.supplierName}</strong> ({record.invoiceNumber}) •{' '}
              {record.conditionNotes}
            </p>
          </div>

          <div className="space-y-2 text-xs">
            <label className="font-bold text-[#0F172A] block">Resolution Disposition *</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAction('RESTORE_SELLABLE')}
                className={`min-h-13 p-3 rounded-xl border text-left cursor-pointer transition ${
                  action === 'RESTORE_SELLABLE'
                    ? 'bg-[#ECFDF5] border-[#0F523E] ring-1 ring-[#0F523E]/35 text-[#0F172A]'
                    : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#475569]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-[#0F172A]">Restore to Sellable Stock</span>
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] shrink-0 ${
                      action === 'RESTORE_SELLABLE'
                        ? 'border-[#0F523E] bg-[#0F523E] text-white'
                        : 'border-[#94A3B8] bg-white'
                    }`}
                  >
                    {action === 'RESTORE_SELLABLE' ? '✓' : ''}
                  </span>
                </div>
                <div className="text-[11px] text-[#475569] mt-0.5 leading-snug">
                  Re-inspected or repackaged; adds back to warehouse units.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAction('WRITE_OFF_CLAIM')}
                className={`min-h-13 p-3 rounded-xl border text-left cursor-pointer transition ${
                  action === 'WRITE_OFF_CLAIM'
                    ? 'bg-[#FEF2F2] border-[#B91C1C] ring-1 ring-[#B91C1C]/30 text-[#0F172A]'
                    : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#475569]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-[#0F172A]">Write Off / Supplier Claim</span>
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] shrink-0 ${
                      action === 'WRITE_OFF_CLAIM'
                        ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
                        : 'border-[#94A3B8] bg-white'
                    }`}
                  >
                    {action === 'WRITE_OFF_CLAIM' ? '✓' : ''}
                  </span>
                </div>
                <div className="text-[11px] text-[#475569] mt-0.5 leading-snug">
                  Removes unsellable units and logs supplier credit note ref.
                </div>
              </button>
            </div>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <label className="font-bold text-[#0F172A]">
                Quantity to Resolve (1–{record.remainingUnits}) *
              </label>
              <input
                type="number"
                min={1}
                max={record.remainingUnits}
                required
                value={qtyUnits}
                onChange={(e) =>
                  setQtyUnits(
                    Math.min(record.remainingUnits, Math.max(1, Number(e.target.value) || 1))
                  )
                }
                className="w-24 min-h-10 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold text-center text-[#0F172A] tabular-nums no-number-spinner"
              />
            </div>

            <div>
              <label className="font-bold text-[#0F172A] block mb-1">
                Inspection / Supplier Claim Notes *
              </label>
              <textarea
                rows={2}
                required
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  action === 'RESTORE_SELLABLE'
                    ? 'e.g., Repackaged in new outer carton; bench tested OK'
                    : 'e.g., Credit Note #CN-4082 filed with supplier for crushed housing'
                }
                className="w-full px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#0F172A] leading-snug resize-none"
              />
            </div>
          </div>

          {(record.resolutions || []).length > 0 && (
            <div className="pt-2 border-t border-[#E2E8F0] space-y-1.5">
              <span className="font-mono text-[10px] uppercase text-[#64748B] font-bold">
                Prior Resolutions ({(record.resolutions || []).length})
              </span>
              {(record.resolutions || []).map((r) => (
                <div
                  key={r.id}
                  className="text-[11px] p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2"
                >
                  <span>
                    <strong>
                      {r.action === 'RESTORE_SELLABLE' ? 'Restored' : 'Written Off'} {r.qtyUnits}u:
                    </strong>{' '}
                    {r.notes}
                  </span>
                  <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                    {new Date(r.resolvedAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}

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
              disabled={submitting}
              className={`min-h-12 px-5 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-50 ${
                action === 'RESTORE_SELLABLE'
                  ? 'bevel-emerald'
                  : 'bg-[#B91C1C] text-white hover:bg-[#991B1B]'
              }`}
            >
              {submitting
                ? 'Saving...'
                : action === 'RESTORE_SELLABLE'
                ? `Restore ${qtyUnits}u to Stock`
                : `Write Off ${qtyUnits}u`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
