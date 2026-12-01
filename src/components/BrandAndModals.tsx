import React, { useMemo, useState } from 'react';
import {
  AdminSubTab,
  CurrencyCode,
  CustomerAccount,
  MeridianBootstrapData,
  OnHandReceiptRecord,
  ProductItem,
  QuoteRecord,
  RepSubTab,
  UserRole
} from '../types';
import {
  computeVatBreakdown,
  formatCurrency,
  formatPaymentTenderLabel
} from '../domain/currency-uom.js';
import { resolveMediaUrl } from '../lib/media-config.js';
import { useModalBackHandler } from '../hooks/useConnectivityAndIme';

interface ReceiptModalProps {
  receipt: OnHandReceiptRecord | null;
  companionQuotes?: QuoteRecord[];
  displayCurrency: CurrencyCode;
  onClose: () => void;
  onPreviewCompanionQuote?: (quote: QuoteRecord) => void;
}

export const PrintableOnHandReceiptModal: React.FC<ReceiptModalProps> = ({
  receipt,
  companionQuotes = [],
  displayCurrency,
  onClose,
  onPreviewCompanionQuote
}) => {
  useModalBackHandler(Boolean(receipt), onClose);
  const [sharedCopied, setSharedCopied] = useState<boolean>(false);

  if (!receipt) return null;

  const vat = computeVatBreakdown(receipt.totalBaseTtd, receipt.taxRate ?? 0.125);
  const vatAmountTtd = receipt.vatAmountTtd ?? vat.vatAmountTtd;
  const grandTotalTtd = receipt.totalWithVatTtd ?? vat.totalWithVatTtd;
  const tenderLabel = formatPaymentTenderLabel(receipt.paymentMethod);

  async function handleShareReceipt() {
    if (!receipt) return;
    const text = [
      `MERIDIAN TAX RECEIPT - ${receipt.id}`,
      `Customer: ${receipt.customerName}`,
      `Date: ${new Date(receipt.createdAt).toLocaleString()}`,
      `Payment Method: ${tenderLabel}${receipt.paymentReference ? ` (${receipt.paymentReference})` : ''}`,
      `----------------------------------------`,
      ...receipt.lines.map(
        (l) =>
          `• ${l.qty}x ${l.uom} ${l.sku} (${l.title}) - ${formatCurrency(
            l.lineTotalBaseTtd,
            displayCurrency
          )}`
      ),
      `----------------------------------------`,
      `Subtotal (Excl. VAT): ${formatCurrency(receipt.totalBaseTtd, displayCurrency)}`,
      `VAT (${(vat.taxRate * 100).toFixed(1)}%): ${formatCurrency(vatAmountTtd, displayCurrency)}`,
      `Total Paid (${displayCurrency}): ${formatCurrency(grandTotalTtd, displayCurrency)}`
    ].join('\n');

    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `MERIDIAN Receipt ${receipt.id}`,
          text
        });
        return;
      }
    } catch {
      // fallback to clipboard
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      setSharedCopied(true);
      setTimeout(() => setSharedCopied(false), 3000);
    } catch {
      // ignore
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs px-4"
      style={{
        paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
        paddingBottom: 'calc(var(--meridian-safe-bottom) + 1rem)'
      }}
    >
      <div
        id="printable-on-hand-receipt"
        onClick={(e) => e.stopPropagation()}
        className="printable-document-sheet w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl bg-white text-[#0F172A] border border-[#CBD5E1] shadow-2xl"
      >
        {/* Compact Receipt Header */}
        <div className="px-4 py-3.5 border-b border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center shrink-0">
              <img
                src="/assets/brand/meridian-logo-primary.svg"
                alt="MERIDIAN"
                className="w-5 h-5 object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="font-display font-extrabold text-sm tracking-tight uppercase text-[#0F172A] leading-tight">
                MERIDIAN TAX RECEIPT
              </div>
              <div className="text-[11px] font-semibold text-[#334155] leading-snug mt-0.5">
                CaribTrade Wholesale
              </div>
              <div className="text-[10px] font-mono font-bold text-[#475569] whitespace-nowrap">
                VAT Reg #109482-TT
              </div>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#0F523E] text-white font-mono text-[10px] font-bold shrink-0 whitespace-nowrap">
            PAID ON HAND
          </span>
        </div>

        {/* Scrollable Receipt Body */}
        <div className="flex-1 overflow-y-auto">
          <div className="px-4 py-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] font-mono border-b border-[#E2E8F0]">
            <span className="text-[#475569]">RECEIPT NO</span>
            <span className="font-bold text-[#0F172A] text-right truncate">{receipt.id}</span>

            <span className="text-[#475569]">CUSTOMER</span>
            <span className="font-bold text-[#0F172A] text-right leading-snug">
              {receipt.customerName}
            </span>

            <span className="text-[#475569]">REPRESENTATIVE</span>
            <span className="font-semibold text-[#0F172A] text-right truncate">
              {receipt.repName.split(' (')[0]}
            </span>

            <span className="text-[#475569]">PAYMENT METHOD</span>
            <span className="font-bold text-[#0F523E] text-right">{tenderLabel}</span>

            {receipt.paymentReference && (
              <>
                <span className="text-[#475569]">PAYMENT REF</span>
                <span className="font-bold text-[#0F172A] text-right">
                  {receipt.paymentReference}
                </span>
              </>
            )}

            <span className="text-[#475569]">TIMESTAMP</span>
            <span className="text-[#0F172A] text-right">
              {new Date(receipt.createdAt).toLocaleString()}
            </span>
          </div>

          <div className="px-4 py-3 space-y-2 border-b border-dashed border-[#CBD5E1]">
            {receipt.lines.map((line, idx) => {
              const uomLabel =
                line.uom === 'CASE'
                  ? `${line.qty} ${line.qty === 1 ? 'case' : 'cases'} (${line.unitEquivQty} units)`
                  : `${line.qty} ${line.qty === 1 ? 'unit' : 'units'}`;
              return (
                <div
                  key={`${line.sku}-${idx}`}
                  className="flex items-baseline justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#0F172A] leading-snug truncate">
                      {line.title}
                    </div>
                    <div className="font-mono text-[11px] text-[#475569]">
                      {line.sku} • {uomLabel}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-right text-[#0F172A] whitespace-nowrap tabular-nums shrink-0">
                    {formatCurrency(line.lineTotalBaseTtd, displayCurrency)}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="px-4 py-3 bg-[#F8FAFC] space-y-1.5 text-xs font-mono">
            <div className="flex items-baseline justify-between gap-3 text-[#475569]">
              <span>Subtotal (Excl. VAT)</span>
              <span className="font-bold text-[#0F172A] whitespace-nowrap tabular-nums text-right shrink-0">
                {formatCurrency(receipt.totalBaseTtd, displayCurrency)}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-3 text-[#475569]">
              <span>VAT ({(vat.taxRate * 100).toFixed(1)}%)</span>
              <span className="font-bold text-[#0F172A] whitespace-nowrap tabular-nums text-right shrink-0">
                {formatCurrency(vatAmountTtd, displayCurrency)}
              </span>
            </div>
            <div className="pt-1.5 border-t border-[#CBD5E1] flex items-baseline justify-between gap-3 text-sm font-extrabold">
              <span className="text-[#0F172A]">TOTAL PAID ({displayCurrency})</span>
              <span className="text-base text-[#0F523E] whitespace-nowrap tabular-nums text-right shrink-0">
                {formatCurrency(grandTotalTtd, displayCurrency)}
              </span>
            </div>

            {receipt.deliveryNotes && (
              <div className="text-[11px] text-[#475569] pt-1 font-sans">
                Note: {receipt.deliveryNotes}
              </div>
            )}

            <div className="pt-2 mt-1.5 border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-[11px] text-[#475569] font-sans">
              <span>Receiver: <strong>{receipt.customerSignatureName || 'Signed'}</strong></span>
              {receipt.customerSignatureDataUrl && (
                <img
                  src={receipt.customerSignatureDataUrl}
                  alt="Customer Signature"
                  className="h-7 w-24 object-contain border-b border-[#0F172A] bg-white shrink-0"
                />
              )}
            </div>

            {companionQuotes.length > 0 && (
              <div className="mt-2.5 p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 text-[#92400E] font-sans space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-bold text-xs leading-snug">
                    Companion Warehouse Quote{' '}
                    <span className="font-mono whitespace-nowrap">
                      ({companionQuotes.map((q) => q.id).join(', ')})
                    </span>
                  </span>
                </div>
                <p className="text-[11px] text-[#78350F] leading-snug">
                  Warehouse items are queued for Admin approval and excluded from this paid receipt.
                </p>
                {onPreviewCompanionQuote && companionQuotes[0] && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = companionQuotes[0];
                      onClose();
                      onPreviewCompanionQuote(target);
                    }}
                    className="w-full min-h-11 px-3.5 rounded-xl bg-[#B45309] hover:bg-[#92400E] text-white text-xs font-extrabold cursor-pointer transition whitespace-nowrap"
                  >
                    View Companion Quote
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Modal Action Footer */}
        <div className="px-4 py-3 bg-white border-t border-[#E2E8F0] grid grid-cols-3 gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
          >
            Done
          </button>
          <button
            type="button"
            onClick={handleShareReceipt}
            className="min-h-11 px-3 rounded-xl text-xs font-bold bg-[#F8FAFC] hover:bg-[#ECFDF5] text-[#0F523E] border border-[#CBD5E1] cursor-pointer whitespace-nowrap"
          >
            {sharedCopied ? '✓ Copied' : 'Share'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-11 px-3 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer whitespace-nowrap"
          >
            Print Receipt
          </button>
        </div>
      </div>
    </div>
  );
};

export const PrintableVanReceiptModal = PrintableOnHandReceiptModal;


interface QuoteSubmittedModalProps {
  quotes: QuoteRecord[];
  displayCurrency: CurrencyCode;
  onClose: () => void;
  onPreviewQuote: (quote: QuoteRecord) => void;
}

export const QuoteSubmittedModal: React.FC<QuoteSubmittedModalProps> = ({
  quotes,
  displayCurrency,
  onClose,
  onPreviewQuote
}) => {
  useModalBackHandler(quotes.length > 0, onClose);
  if (quotes.length === 0) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs px-4"
      style={{
        paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
        paddingBottom: 'calc(var(--meridian-safe-bottom) + 1rem)'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-2xl bg-white text-[#0F172A] border border-[#CBD5E1] shadow-2xl"
      >
        <div className="p-6 border-b border-[#E2E8F0] bg-[#F8FAFC]">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFFBEB] border border-[#F59E0B]/40 text-[#B45309] font-mono text-[10px] font-bold uppercase tracking-wider">
            WAREHOUSE QUOTE SUBMITTED • PENDING ADMIN APPROVAL
          </div>
          <h3 className="font-display font-extrabold text-lg text-[#0F172A] mt-2.5">
            Warehouse Quote Sent for Review
          </h3>
          <p className="text-xs text-[#475569] mt-1">
            Warehouse fulfillment items require Organization Admin approval and settlement terms assignment before a formal Purchase Order is issued. No field payment was collected for these lines.
          </p>
        </div>

        <div className="p-6 space-y-4">
          {quotes.map((quote) => {
            const vat = computeVatBreakdown(quote.totalBaseTtd, quote.taxRate ?? 0.125);
            const vatAmountTtd = quote.vatAmountTtd ?? vat.vatAmountTtd;
            const totalWithVatTtd = quote.totalWithVatTtd ?? vat.totalWithVatTtd;
            return (
              <div
                key={quote.id}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
                  <div>
                    <div className="font-mono text-xs font-extrabold text-[#0F172A]">{quote.id}</div>
                    <div className="text-xs text-[#475569]">{quote.customerName}</div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] font-mono text-[10px] font-bold">
                    {quote.status === 'QUEUED_OFFLINE_OUTBOX' ? 'Queued Offline' : 'Pending Admin'}
                  </span>
                </div>

                <div className="space-y-1.5 text-xs">
                  {quote.lines.map((line, idx) => (
                    <div key={`${line.sku}-${idx}`} className="flex justify-between gap-2">
                      <span className="text-[#0F172A] font-medium">
                        {line.qty}x {line.uom} {line.sku} ({line.title})
                      </span>
                      <span className="font-mono font-semibold text-[#0F172A] shrink-0">
                        {formatCurrency(line.lineTotalBaseTtd, displayCurrency)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-2.5 border-t border-[#E2E8F0] space-y-1 font-mono text-xs">
                  <div className="flex justify-between text-[#475569]">
                    <span>Subtotal (Excl. VAT):</span>
                    <span>{formatCurrency(quote.totalBaseTtd, displayCurrency)}</span>
                  </div>
                  <div className="flex justify-between text-[#475569]">
                    <span>VAT ({(vat.taxRate * 100).toFixed(1)}%):</span>
                    <span>{formatCurrency(vatAmountTtd, displayCurrency)}</span>
                  </div>
                  <div className="flex justify-between font-extrabold text-[#0F172A] pt-1">
                    <span>Estimated Total ({displayCurrency}):</span>
                    <span className="text-[#0F523E]">
                      {formatCurrency(totalWithVatTtd, displayCurrency)}
                    </span>
                  </div>
                </div>

                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onPreviewQuote(quote);
                    }}
                    className="min-h-11 px-4 rounded-xl text-xs font-bold bg-white hover:bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1] cursor-pointer"
                  >
                    View Formal Quote
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-6 py-3.5 bg-[#F1F5F9] border-t border-[#E2E8F0] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-5 rounded-xl text-xs font-bold bevel-emerald cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};


interface PurchaseOrderModalProps {
  quote: QuoteRecord | null;
  displayCurrency: CurrencyCode;
  onClose: () => void;
}

export const PrintablePurchaseOrderModal: React.FC<PurchaseOrderModalProps> = ({
  quote,
  displayCurrency,
  onClose
}) => {
  useModalBackHandler(Boolean(quote), onClose);
  const [sharedCopied, setSharedCopied] = useState<boolean>(false);

  if (!quote) return null;

  const isApproved =
    quote.status === 'APPROVED_PO_SENT' || quote.status === 'APPROVED_CONVERTED_TO_PO';
  const vat = computeVatBreakdown(quote.totalBaseTtd, quote.taxRate ?? 0.125);
  const vatAmountTtd = quote.vatAmountTtd ?? vat.vatAmountTtd;
  const grandTotalTtd = quote.totalWithVatTtd ?? vat.totalWithVatTtd;
  const settlementLabel = formatPaymentTenderLabel(
    quote.settlementTerms || quote.paymentTerms || 'NET_TERMS'
  );

  async function handleShareDocument() {
    if (!quote) return;
    const docLabel = isApproved
      ? `PURCHASE ORDER ${quote.poNumber || quote.id}`
      : `WAREHOUSE QUOTE ${quote.id}`;
    const text = [
      `MERIDIAN ${docLabel}`,
      `Customer: ${quote.customerName}`,
      `Settlement Terms: ${settlementLabel}`,
      `Status: ${quote.status.replace(/_/g, ' ')}`,
      `----------------------------------------`,
      ...quote.lines.map(
        (l) =>
          `• ${l.qty}x ${l.uom} ${l.sku} (${l.title}) - ${formatCurrency(
            l.lineTotalBaseTtd,
            displayCurrency
          )}`
      ),
      `----------------------------------------`,
      `Subtotal (Excl. VAT): ${formatCurrency(quote.totalBaseTtd, displayCurrency)}`,
      `VAT (${(vat.taxRate * 100).toFixed(1)}%): ${formatCurrency(vatAmountTtd, displayCurrency)}`,
      `Grand Total (${displayCurrency}): ${formatCurrency(grandTotalTtd, displayCurrency)}`
    ].join('\n');

    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: `MERIDIAN ${docLabel}`, text });
        return;
      }
    } catch {
      // fallback
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      setSharedCopied(true);
      setTimeout(() => setSharedCopied(false), 3000);
    } catch {
      // ignore
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs px-4"
      style={{
        paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
        paddingBottom: 'calc(var(--meridian-safe-bottom) + 1rem)'
      }}
    >
      <div
        id="printable-purchase-order"
        onClick={(e) => e.stopPropagation()}
        className="printable-document-sheet w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-2xl bg-white text-[#0F172A] border border-[#CBD5E1] shadow-2xl"
      >
        <div className="p-6 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/assets/brand/meridian-logo-mono-ink.svg"
              alt="MERIDIAN"
              className="w-12 h-12 shrink-0"
            />
            <div>
              <div className="font-display font-extrabold text-lg uppercase tracking-wide text-[#0F172A]">
                {isApproved ? 'Formal Purchase Order' : 'Warehouse Quote Request'}
              </div>
              <div className="text-xs font-mono text-[#475569]">
                CaribTrade Wholesale Ltd. • Pt. Lisas Central Distribution
              </div>
            </div>
          </div>

          <div className="text-right font-mono text-xs space-y-1">
            <div className="font-extrabold text-sm text-[#0F523E]">
              {isApproved ? quote.poNumber || quote.id : quote.id}
            </div>
            <div className="text-[#475569]">{new Date(quote.createdAt).toLocaleDateString()}</div>
            <span
              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                isApproved
                  ? 'bg-[#ECFDF5] text-[#047857]'
                  : quote.status === 'REJECTED'
                  ? 'bg-[#FEF2F2] text-[#B91C1C]'
                  : 'bg-[#FFFBEB] text-[#B45309]'
              }`}
            >
              {isApproved
                ? 'APPROVED PO'
                : quote.status === 'REJECTED'
                ? 'REJECTED'
                : 'PENDING ADMIN APPROVAL'}
            </span>
          </div>
        </div>

        <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 border-b border-[#E2E8F0] text-xs">
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#475569]">
              Buyer Account
            </div>
            <div className="font-bold text-sm text-[#0F172A]">{quote.customerName}</div>
            <div className="text-[#475569]">Rep: {quote.repName}</div>
          </div>

          <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#475569]">
              Settlement & Fulfillment
            </div>
            <div className="font-bold text-sm text-[#0F523E]">
              Settlement Terms: {settlementLabel}
            </div>
            {quote.quickbooksDocId && (
              <div className="font-mono text-[11px] text-[#475569]">
                QuickBooks Ref: {quote.quickbooksDocId}
              </div>
            )}
          </div>
        </div>

        <div className="p-6 overflow-x-auto border-b border-[#E2E8F0]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#CBD5E1] text-[10px] font-mono uppercase text-[#475569]">
                <th className="py-2 pr-3">SKU & Item</th>
                <th className="py-2 px-2">Qty / UOM</th>
                <th className="py-2 px-2 text-right">Unit Price</th>
                <th className="py-2 pl-2 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {quote.lines.map((line, idx) => (
                <tr key={`${line.sku}-${idx}`}>
                  <td className="py-2.5 pr-3">
                    <div className="font-bold text-[#0F172A]">{line.title}</div>
                    <div className="font-mono text-[11px] text-[#475569]">
                      {line.sku} {line.color ? `• ${line.color}` : ''}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 font-mono text-[#0F172A]">
                    {line.qty} {line.uom} ({line.unitEquivQty}u)
                  </td>
                  <td className="py-2.5 px-2 font-mono text-right text-[#475569]">
                    {formatCurrency(line.unitPriceBaseTtd, displayCurrency)}
                  </td>
                  <td className="py-2.5 pl-2 font-mono font-bold text-right text-[#0F172A]">
                    {formatCurrency(line.lineTotalBaseTtd, displayCurrency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="p-6 bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="text-xs text-[#475569] max-w-xs space-y-1">
            {quote.notes && <div>Notes: {quote.notes}</div>}
            {quote.rejectionReason && (
              <div className="text-[#B91C1C] font-semibold">
                Rejection Reason: {quote.rejectionReason}
              </div>
            )}
          </div>

          <div className="w-full sm:w-72 space-y-1.5 font-mono text-xs">
            <div className="flex justify-between text-[#475569]">
              <span>Subtotal (Excl. VAT):</span>
              <span className="font-bold text-[#0F172A]">
                {formatCurrency(quote.totalBaseTtd, displayCurrency)}
              </span>
            </div>
            <div className="flex justify-between text-[#475569]">
              <span>VAT ({(vat.taxRate * 100).toFixed(1)}%):</span>
              <span className="font-bold text-[#0F172A]">
                {formatCurrency(vatAmountTtd, displayCurrency)}
              </span>
            </div>
            <div className="pt-1.5 border-t border-[#CBD5E1] flex justify-between items-center text-sm font-extrabold">
              <span>TOTAL ({displayCurrency}):</span>
              <span className="text-base text-[#0F523E]">
                {formatCurrency(grandTotalTtd, displayCurrency)}
              </span>
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 bg-[#F1F5F9] border-t border-[#E2E8F0] flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleShareDocument}
            className="min-h-11 px-4 rounded-xl text-xs font-bold bg-white hover:bg-[#ECFDF5] text-[#0F523E] border border-[#0F523E]/30 cursor-pointer"
          >
            {sharedCopied ? '✓ Document Copied' : 'Share'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-11 px-4 rounded-xl text-xs font-bold bevel-emerald cursor-pointer"
          >
            {isApproved ? 'Print PO' : 'Print Quote'}
          </button>
        </div>
      </div>
    </div>
  );
};


interface CommandPaletteModalProps {
  isOpen: boolean;
  data: MeridianBootstrapData;
  currency: CurrencyCode;
  activeRole?: UserRole;
  demoRoleSwitchEnabled?: boolean;
  onClose: () => void;
  onNavigateRep: (subTab: RepSubTab) => void;
  onNavigateAdmin: (subTab: AdminSubTab) => void;
  onQuickAddProduct: (prod: ProductItem) => void;
  onFocusProductInCatalog: (sku: string) => void;
  onSelectCustomer: (customerId: string) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  data,
  currency,
  activeRole = 'SALES_REP',
  demoRoleSwitchEnabled = false,
  onClose,
  onNavigateRep,
  onNavigateAdmin,
  onQuickAddProduct,
  onFocusProductInCatalog,
  onSelectCustomer
}) => {
  useModalBackHandler(isOpen, onClose);
  const [query, setQuery] = useState<string>('');

  const screens = useMemo(() => {
    const allScreens: Array<{
      id: string;
      label: string;
      subtitle: string;
      role: UserRole;
      action: () => void;
    }> = [
      {
        id: 'rep-catalog',
        label: 'Catalog',
        subtitle: 'Sales Rep • Browse wholesale catalog & add cases/units',
        role: 'SALES_REP',
        action: () => onNavigateRep('catalog')
      },
      {
        id: 'rep-order-desk',
        label: 'Order Desk',
        subtitle: 'Sales Rep • Parse natural-language buyer messages',
        role: 'SALES_REP',
        action: () => onNavigateRep('ai-intake')
      },
      {
        id: 'rep-on-hand',
        label: 'On Hand',
        subtitle: 'Sales Rep • Field custody stock, transfers & cycle counts',
        role: 'SALES_REP',
        action: () => onNavigateRep('on-hand')
      },
      {
        id: 'rep-clients',
        label: 'Clients',
        subtitle: 'Sales Rep • Buyer accounts, pricing tiers & order history',
        role: 'SALES_REP',
        action: () => onNavigateRep('customers')
      },
      {
        id: 'rep-cart',
        label: 'Cart & Split Checkout',
        subtitle: 'Sales Rep • Immediate tenders & Warehouse Quote submission',
        role: 'SALES_REP',
        action: () => onNavigateRep('cart')
      },
      {
        id: 'admin-overview',
        label: 'Admin Overview',
        subtitle: 'Admin • KPIs, pending quotes & quarantine alerts',
        role: 'ADMIN',
        action: () => onNavigateAdmin('overview')
      },
      {
        id: 'admin-quotes',
        label: 'Quotes & PO Approval',
        subtitle: 'Admin • Review warehouse quotes & assign settlement terms',
        role: 'ADMIN',
        action: () => onNavigateAdmin('quotes')
      },
      {
        id: 'admin-inventory',
        label: 'Master Inventory',
        subtitle: 'Admin • Visual catalog, camera upload, quarantine & batch matcher',
        role: 'ADMIN',
        action: () => onNavigateAdmin('inventory')
      },
      {
        id: 'admin-intake',
        label: 'Purchase Intake',
        subtitle: 'Admin • Upload supplier PDF/photo invoices & stage damaged stock',
        role: 'ADMIN',
        action: () => onNavigateAdmin('purchase-intake')
      },
      {
        id: 'admin-accounts',
        label: 'Accounts & QuickBooks',
        subtitle: 'Admin • Customer credit limits, payments & ERP sync ledger',
        role: 'ADMIN',
        action: () => onNavigateAdmin('accounts-erp')
      }
    ];

    return demoRoleSwitchEnabled
      ? allScreens
      : allScreens.filter((s) => s.role === activeRole);
  }, [activeRole, demoRoleSwitchEnabled, onNavigateAdmin, onNavigateRep]);

  const q = query.trim().toLowerCase();

  const matchingScreens = useMemo(() => {
    if (!q) return screens;
    return screens.filter(
      (s) => s.label.toLowerCase().includes(q) || s.subtitle.toLowerCase().includes(q)
    );
  }, [q, screens]);

  const matchingProducts = useMemo(() => {
    const list = data.products || [];
    if (!q) return list.slice(0, 5);
    return list
      .filter(
        (p) =>
          p.sku.toLowerCase().includes(q) ||
          p.title.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [data.products, q]);

  const matchingCustomers = useMemo(() => {
    const list = data.customers || [];
    if (!q) return list.slice(0, 4);
    return list
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.address || '').toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [data.customers, q]);

  if (!isOpen) return null;

  const canRepNavigate = activeRole === 'SALES_REP' || demoRoleSwitchEnabled;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/55 backdrop-blur-xs px-4 pt-16"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[80dvh] overflow-hidden rounded-2xl bg-white text-[#0F172A] border border-[#CBD5E1] shadow-2xl flex flex-col"
      >
        <div className="p-3.5 border-b border-[#E2E8F0] flex items-center gap-2.5 bg-[#F8FAFC]">
          <span className="font-mono text-xs text-[#475569] px-2">⌘K</span>
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search SKUs, buyer accounts, or workspace tabs..."
            className="flex-1 bg-transparent text-sm text-[#0F172A] placeholder:text-[#64748B] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 px-3 rounded-lg text-xs font-semibold text-[#475569] hover:bg-[#E2E8F0]/60 cursor-pointer"
          >
            Esc
          </button>
        </div>

        <div className="overflow-y-auto p-4 space-y-5">
          {matchingScreens.length > 0 && (
            <div>
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#64748B] mb-2">
                Workspace Views
              </div>
              <div className="space-y-1">
                {matchingScreens.map((scr) => (
                  <button
                    key={scr.id}
                    type="button"
                    onClick={scr.action}
                    className="w-full min-h-11 px-3 py-2 rounded-xl hover:bg-[#F1F5F9] flex items-center justify-between text-left transition cursor-pointer"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">{scr.label}</div>
                      <div className="text-[11px] text-[#475569]">{scr.subtitle}</div>
                    </div>
                    <span className="text-[10px] font-mono font-semibold text-[#0F523E]">
                      Open →
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {matchingProducts.length > 0 && (
            <div>
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#64748B] mb-2">
                Catalog SKUs
              </div>
              <div className="space-y-1.5">
                {matchingProducts.map((prod) => (
                  <div
                    key={prod.sku}
                    className="min-h-12 px-3 py-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={resolveMediaUrl(prod.image)}
                        alt={prod.title}
                        className="w-9 h-9 rounded-lg object-cover border border-[#E2E8F0] bg-white shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#0F172A] truncate">
                          {prod.title}
                        </div>
                        <div className="text-[11px] font-mono text-[#475569]">
                          {prod.sku} • {formatCurrency(prod.casePriceTtd, currency)}/case
                        </div>
                      </div>
                    </div>
                    {canRepNavigate ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onFocusProductInCatalog(prod.sku)}
                          className="min-h-9 px-2.5 rounded-lg text-[11px] font-semibold bg-white border border-[#CBD5E1] text-[#0F172A] cursor-pointer"
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          onClick={() => onQuickAddProduct(prod)}
                          className="min-h-9 px-2.5 rounded-lg text-[11px] font-bold bevel-emerald cursor-pointer"
                        >
                          +1 Case
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigateAdmin('inventory')}
                        className="min-h-9 px-2.5 rounded-lg text-[11px] font-semibold bg-white border border-[#CBD5E1] text-[#0F172A] cursor-pointer shrink-0"
                      >
                        Inventory →
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {canRepNavigate && matchingCustomers.length > 0 && (
            <div>
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#64748B] mb-2">
                Buyer Accounts
              </div>
              <div className="space-y-1">
                {matchingCustomers.map((cust: CustomerAccount) => (
                  <button
                    key={cust.id}
                    type="button"
                    onClick={() => onSelectCustomer(cust.id)}
                    className="w-full min-h-11 px-3 py-2 rounded-xl hover:bg-[#F1F5F9] flex items-center justify-between text-left cursor-pointer"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">{cust.name}</div>
                      <div className="text-[11px] text-[#475569]">
                        {cust.tier || cust.priceTier || 'STANDARD'} • {cust.preferredCurrency}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono font-bold text-[#0F523E]">
                      Select Buyer
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const BrandGuidelinesAndBoardsTab: React.FC = () => {
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  useModalBackHandler(Boolean(lightboxImage), () => setLightboxImage(null));

  const boards = [
    {
      title: 'MERIDIAN Brand Identity Board',
      subtitle: 'Meridian Emerald (#0F523E) • Crisp Cool-Slate POS Surfaces',
      image: resolveMediaUrl('/assets/brand/meridian-brand-board-1.png')
    },
    {
      title: 'Field & Warehouse Typography System',
      subtitle: 'Plus Jakarta Sans • Inter • JetBrains Mono Tabular Figures',
      image: resolveMediaUrl('/assets/brand/meridian-brand-board-2.png')
    }
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {boards.map((b) => (
          <button
            key={b.title}
            type="button"
            onClick={() => setLightboxImage(b.image)}
            className="text-left rounded-2xl bg-white border border-[#E2E8F0] p-4 shadow-xs hover:border-[#CBD5E1] transition cursor-pointer"
          >
            <img
              src={b.image}
              alt={b.title}
              className="w-full h-52 object-cover rounded-xl border border-[#E2E8F0] mb-3"
            />
            <div className="font-display font-bold text-sm text-[#0F172A]">{b.title}</div>
            <div className="text-xs text-[#475569] mt-0.5">{b.subtitle}</div>
          </button>
        ))}
      </div>

      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4"
        >
          <img
            src={lightboxImage}
            alt="MERIDIAN Brand Sheet"
            className="max-w-4xl w-full max-h-[85dvh] object-contain rounded-2xl bg-white p-2"
          />
        </div>
      )}
    </div>
  );
};
