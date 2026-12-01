import React, { useRef, useState } from 'react';
import {
  CartLineItem,
  CurrencyCode,
  CustomerAccount,
  ImmediatePaymentTender,
  MeridianBootstrapData,
  OnHandReceiptRecord,
  QuoteRecord
} from '../types';
import {
  computeVatBreakdown,
  formatCurrency,
  formatPaymentTenderLabel,
  getDiscountedPriceTtd
} from '../domain/currency-uom.js';
import { resolveMediaUrl } from '../lib/media-config.js';
import { encodeCanvasSignatureWebp } from '../lib/webp-media';

export interface RepCartAndOrdersViewProps {
  bootData: MeridianBootstrapData;
  activeCustomer?: CustomerAccount;
  currency: CurrencyCode;
  cartLines: CartLineItem[];
  onUpdateCartLines: React.Dispatch<React.SetStateAction<CartLineItem[]>>;
  liveSplitPreview: {
    WF1_ON_HAND_IMMEDIATE: Array<
      CartLineItem & { unitEquivalentQty: number; lineTotalBaseTtd: number }
    >;
    WF2_WAREHOUSE_QUOTE: Array<
      CartLineItem & { unitEquivalentQty: number; lineTotalBaseTtd: number }
    >;
    WF3_BACKORDER_PO: Array<
      CartLineItem & { unitEquivalentQty: number; lineTotalBaseTtd: number }
    >;
    totalsBaseTtd: {
      WF1_ON_HAND_IMMEDIATE: number;
      WF2_WAREHOUSE_QUOTE: number;
      WF3_BACKORDER_PO: number;
      grandTotalBaseTtd: number;
    };
  };
  offlineMode: boolean;
  busyAction: string | null;
  onExecuteSplitCheckout: (options: {
    paymentMethod: ImmediatePaymentTender;
    paymentReference?: string;
    customerSignatureName: string;
    customerSignatureDataUrl?: string;
    notes: string;
  }) => Promise<void>;
  onOpenReceiptModal: (receipt: OnHandReceiptRecord) => void;
  onOpenPoModal: (quote: QuoteRecord) => void;
  onSwitchToAdminQuotes?: () => void;
  onShowToast: (msg: string) => void;
}

const TENDER_CARDS: Array<{
  id: ImmediatePaymentTender;
  title: string;
  subtitle: string;
  refPlaceholder?: string;
}> = [
  {
    id: 'CASH_ON_DELIVERY',
    title: 'Cash on Delivery',
    subtitle: 'Cash on handover'
  },
  {
    id: 'COMPANY_CHEQUE',
    title: 'Company Cheque',
    subtitle: 'Business cheque #',
    refPlaceholder: 'Cheque # & bank (e.g., RBL #004812)'
  },
  {
    id: 'BANK_WIRE_TRANSFER',
    title: 'Bank / Wire Transfer',
    subtitle: 'ACH or wire ref',
    refPlaceholder: 'Wire / ACH reference code'
  },
  {
    id: 'LINX_CARD',
    title: 'Linx / Credit / Debit Card',
    subtitle: 'POS terminal card',
    refPlaceholder: 'POS trace / approval code'
  }
];

export function RepCartAndOrdersView({
  bootData,
  activeCustomer,
  currency,
  cartLines,
  onUpdateCartLines,
  liveSplitPreview,
  offlineMode,
  busyAction,
  onExecuteSplitCheckout,
  onOpenReceiptModal,
  onOpenPoModal,
  onShowToast
}: RepCartAndOrdersViewProps) {
  const [paymentMethod, setPaymentMethod] =
    useState<ImmediatePaymentTender>('CASH_ON_DELIVERY');
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [customerSignatureName, setCustomerSignatureName] = useState<string>(
    activeCustomer?.contactPerson || 'Authorized Receiver'
  );
  const [orderNotes, setOrderNotes] = useState<string>('');
  const [hasSignedCanvas, setHasSignedCanvas] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef<boolean>(false);

  function startDrawing(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    isDrawingRef.current = true;
    ctx.strokeStyle = '#0F523E';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
    setHasSignedCanvas(true);
  }

  function drawStroke(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    ctx.lineTo((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
    ctx.stroke();
  }

  function stopDrawing() {
    isDrawingRef.current = false;
  }

  function clearSignatureCanvas() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSignedCanvas(false);
  }

  function getSignatureWebpDataUrl(): string | undefined {
    if (!hasSignedCanvas || !canvasRef.current) return undefined;
    try {
      return encodeCanvasSignatureWebp(canvasRef.current);
    } catch {
      return undefined;
    }
  }

  function handleChangeLineQty(lineId: string, delta: number) {
    onUpdateCartLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, qty: Math.max(1, l.qty + delta) } : l))
    );
  }

  function handleToggleLineUom(line: CartLineItem) {
    const prod = bootData.products.find((p) => p.sku === line.sku);
    const tier = activeCustomer?.tier || activeCustomer?.priceTier || 'STANDARD';
    const nextUom = line.uom === 'UNIT' ? 'CASE' : 'UNIT';
    const nextBasePrice = prod
      ? getDiscountedPriceTtd(
          nextUom === 'CASE' ? prod.casePriceTtd : prod.unitPriceTtd,
          tier
        )
      : line.unitPriceBaseTtd;

    onUpdateCartLines((prev) =>
      prev.map((l) =>
        l.id === line.id
          ? {
              ...l,
              uom: nextUom,
              unitPriceBaseTtd: nextBasePrice
            }
          : l
      )
    );
  }

  const taxRate = bootData.organization.taxRate ?? 0.125;
  const wf1Lines = liveSplitPreview.WF1_ON_HAND_IMMEDIATE;
  const wf23Lines = [
    ...liveSplitPreview.WF2_WAREHOUSE_QUOTE,
    ...liveSplitPreview.WF3_BACKORDER_PO
  ];

  const wf1Vat = computeVatBreakdown(
    liveSplitPreview.totalsBaseTtd.WF1_ON_HAND_IMMEDIATE,
    taxRate
  );
  const wf23Vat = computeVatBreakdown(
    liveSplitPreview.totalsBaseTtd.WF2_WAREHOUSE_QUOTE +
      liveSplitPreview.totalsBaseTtd.WF3_BACKORDER_PO,
    taxRate
  );
  const combinedVat = computeVatBreakdown(
    liveSplitPreview.totalsBaseTtd.grandTotalBaseTtd,
    taxRate
  );

  const hasImmediateSale = wf1Lines.length > 0;
  const hasWarehouseQuote = wf23Lines.length > 0;
  const activeTenderMeta = TENDER_CARDS.find((t) => t.id === paymentMethod) || TENDER_CARDS[0];

  async function handleCompleteCheckout() {
    await onExecuteSplitCheckout({
      paymentMethod,
      paymentReference:
        hasImmediateSale && paymentMethod !== 'CASH_ON_DELIVERY'
          ? paymentReference.trim() || undefined
          : undefined,
      customerSignatureName,
      customerSignatureDataUrl: hasImmediateSale ? getSignatureWebpDataUrl() : undefined,
      notes: orderNotes
    });
  }

  async function handleShareOrderSummary(targetReceipt?: OnHandReceiptRecord) {
    const clientName = targetReceipt?.customerName || activeCustomer?.name || 'Client';
    const docId = targetReceipt?.id || `ORD-${Date.now().toString().slice(-4)}`;
    const linesText = targetReceipt
      ? targetReceipt.lines
          .map(
            (l) =>
              `• ${l.qty}x ${l.uom} ${l.title} (${l.sku}) - ${formatCurrency(
                l.lineTotalBaseTtd,
                currency
              )}`
          )
          .join('\n')
      : cartLines
          .map(
            (l) =>
              `• ${l.qty}x ${l.uom} ${l.title} (${l.sku}) - ${formatCurrency(
                l.qty * l.unitPriceBaseTtd,
                currency
              )}`
          )
          .join('\n');

    const totalVal = targetReceipt
      ? targetReceipt.totalWithVatTtd ??
        computeVatBreakdown(targetReceipt.totalBaseTtd, targetReceipt.taxRate ?? taxRate)
          .totalWithVatTtd
      : combinedVat.totalWithVatTtd;

    const shareText = `MERIDIAN Order Summary (${docId})\nClient: ${clientName}\n${linesText}\nTotal incl. VAT: ${formatCurrency(
      totalVal,
      currency
    )}`;

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `MERIDIAN ${docId}`,
          text: shareText
        });
        return;
      } catch {
        // fallback to clipboard
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(shareText);
      onShowToast(`Copied order summary (${docId}) to clipboard.`);
    } else {
      onShowToast(`Prepared order summary (${docId}) for sharing.`);
    }
  }

  const allReceipts = bootData.onHandReceipts || bootData.vanReceipts || [];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 7 Cols: Order Items + Live Fulfilment Split Preview */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bezel-outer">
            <div className="bezel-inner p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3.5">
                <div>
                  <h2 className="font-display font-extrabold text-lg text-[#0F172A]">
                    Order Cart ({cartLines.length} {cartLines.length === 1 ? 'item' : 'items'})
                  </h2>
                  <p className="text-xs text-[#475569]">
                    Client: <strong>{activeCustomer?.name}</strong> • Auto-splits between immediate hand-stock and warehouse quote
                  </p>
                </div>
                {cartLines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onUpdateCartLines([])}
                    className="min-h-10 px-3 rounded-lg text-xs font-mono font-bold text-[#B45309] hover:bg-[#FFFBEB] cursor-pointer"
                  >
                    Clear Cart
                  </button>
                )}
              </div>

              {cartLines.length === 0 ? (
                <div className="p-10 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] text-center space-y-2">
                  <div className="font-display font-bold text-sm text-[#0F172A]">
                    Your order cart is empty
                  </div>
                  <p className="text-xs text-[#475569]">
                    Add items from the Product Catalog or the Order Desk.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {cartLines.map((line) => {
                    const lineTotalTtd = line.qty * line.unitPriceBaseTtd;
                    const equivUnits =
                      line.uom === 'CASE' ? line.qty * line.casePackQty : line.qty;

                    return (
                      <div
                        key={line.id}
                        className="rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <img
                            src={resolveMediaUrl(line.image)}
                            alt={line.title}
                            className="w-14 h-14 rounded-xl bg-white object-contain p-1 border border-[#CBD5E1] shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-extrabold text-[11px] px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-[#0F172A]">
                                {line.sku}
                              </span>
                              <span className="font-display font-bold text-sm text-[#0F172A] truncate">
                                {line.title}
                              </span>
                            </div>
                            <div className="text-xs text-[#475569] mt-0.5">
                              Finish: <strong>{line.color}</strong> • {equivUnits} base units
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
                          <div className="hardware-trough flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleChangeLineQty(line.id, -1)}
                              className="w-9 h-9 rounded-lg bevel-slate font-mono font-extrabold text-xs cursor-pointer"
                            >
                              -
                            </button>
                            <span className="px-2 font-mono font-extrabold text-xs text-[#0F172A]">
                              {line.qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleChangeLineQty(line.id, 1)}
                              className="w-9 h-9 rounded-lg bevel-emerald font-mono font-extrabold text-xs cursor-pointer"
                            >
                              +
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleToggleLineUom(line)}
                            className="min-h-9 px-2.5 rounded-lg text-[11px] font-mono font-extrabold bevel-slate cursor-pointer"
                            title="Switch between UNIT and CASE"
                          >
                            {line.uom} ⇄
                          </button>

                          <div className="font-mono font-extrabold text-sm text-[#0F172A] min-w-[88px] text-right">
                            {formatCurrency(lineTotalTtd, currency)}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              onUpdateCartLines((prev) => prev.filter((l) => l.id !== line.id))
                            }
                            className="w-9 h-9 rounded-lg bg-white border border-[#CBD5E1] hover:bg-red-50 text-xs font-bold text-[#475569] hover:text-red-700 cursor-pointer"
                            title="Remove item"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Live Fulfilment Split Preview */}
          {cartLines.length > 0 && (
            <div className="bezel-outer">
              <div className="bezel-inner p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2.5">
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                      LIVE FULFILMENT ROUTING
                    </span>
                    <h3 className="font-display font-bold text-base text-[#0F172A]">
                      Split Fulfilment Preview
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-[#475569]">
                    VAT {(taxRate * 100).toFixed(1)}%
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {/* Bucket 1: Immediate On-Hand */}
                  <div className="wf1-card-surface rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase font-extrabold text-[#065F46]">
                        Delivering Now (Items on Hand)
                      </span>
                      <span className="font-mono text-[11px] font-bold text-[#0F523E] whitespace-nowrap">
                        {wf1Lines.length} {wf1Lines.length === 1 ? 'line' : 'lines'}
                      </span>
                    </div>
                    {wf1Lines.length === 0 ? (
                      <p className="text-[11px] text-[#475569]">
                        No items fulfilled from rep hand-stock on this order.
                      </p>
                    ) : (
                      <ul className="space-y-1 font-mono text-[11px] text-[#0F172A]">
                        {wf1Lines.map((l) => (
                          <li key={l.id} className="flex items-baseline justify-between gap-2">
                            <span className="truncate">
                              {l.qty}× {l.uom} {l.sku}
                            </span>
                            <span className="font-bold whitespace-nowrap tabular-nums text-right shrink-0">
                              {formatCurrency(l.lineTotalBaseTtd, currency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="pt-2 border-t border-[#10B981]/25 flex items-baseline justify-between gap-2 font-mono font-extrabold text-xs text-[#065F46]">
                      <span>Immediate (Incl. VAT):</span>
                      <span className="whitespace-nowrap tabular-nums text-right shrink-0">
                        {formatCurrency(wf1Vat.totalWithVatTtd, currency)}
                      </span>
                    </div>
                  </div>

                  {/* Bucket 2: Warehouse Quote */}
                  <div className="wf2-card-surface rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase font-extrabold text-[#92400E]">
                        Warehouse Quote Request
                      </span>
                      <span className="font-mono text-[11px] font-bold text-[#B45309] whitespace-nowrap">
                        {wf23Lines.length} {wf23Lines.length === 1 ? 'line' : 'lines'}
                      </span>
                    </div>
                    {wf23Lines.length === 0 ? (
                      <p className="text-[11px] text-[#475569]">
                        All items can be fulfilled immediately from rep hand-stock.
                      </p>
                    ) : (
                      <ul className="space-y-1 font-mono text-[11px] text-[#0F172A]">
                        {wf23Lines.map((l) => (
                          <li key={l.id} className="flex items-baseline justify-between gap-2">
                            <span className="truncate">
                              {l.qty}× {l.uom} {l.sku}
                            </span>
                            <span className="font-bold whitespace-nowrap tabular-nums text-right shrink-0">
                              {formatCurrency(l.lineTotalBaseTtd, currency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="pt-2 border-t border-[#F59E0B]/30 flex items-baseline justify-between gap-2 font-mono font-extrabold text-xs text-[#92400E]">
                      <span>Quote Est. (Incl. VAT):</span>
                      <span className="whitespace-nowrap tabular-nums text-right shrink-0">
                        {formatCurrency(wf23Vat.totalWithVatTtd, currency)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right 5 Cols: Checkout Tender Cards, Signature & Receipt */}
        <aside className="lg:col-span-5 lg:sticky lg:top-20 bezel-outer">
          <div className="bezel-inner p-4 sm:p-5 space-y-3">
            <div className="border-b border-[#E2E8F0] pb-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#0F523E] font-extrabold block">
                  {hasImmediateSale ? 'IMMEDIATE POS SETTLEMENT' : 'WAREHOUSE QUOTE SUBMISSION'}
                </span>
                <h3 className="font-display font-extrabold text-base text-[#0F172A] truncate">
                  {activeCustomer?.name}
                </h3>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[10px] font-bold text-[#475569] shrink-0 whitespace-nowrap">
                VAT {(taxRate * 100).toFixed(1)}%
              </span>
            </div>

            {/* Financial Breakdown */}
            <div className="space-y-1.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-mono">
              {hasImmediateSale && (
                <>
                  <div className="flex items-baseline justify-between gap-3 text-[#475569]">
                    <span>Delivering Now (Excl. VAT)</span>
                    <span className="font-bold text-[#0F172A] whitespace-nowrap tabular-nums text-right shrink-0">
                      {formatCurrency(wf1Vat.subtotalTtd, currency)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-3 text-[#475569]">
                    <span>Immediate VAT ({(taxRate * 100).toFixed(1)}%)</span>
                    <span className="font-bold text-[#0F172A] whitespace-nowrap tabular-nums text-right shrink-0">
                      {formatCurrency(wf1Vat.vatAmountTtd, currency)}
                    </span>
                  </div>
                  <div className="pt-1.5 border-t border-[#CBD5E1] flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-bold text-[#0F172A]">Due Now on Handover</span>
                    <span className="font-extrabold text-base text-[#0F523E] whitespace-nowrap tabular-nums text-right shrink-0">
                      {formatCurrency(wf1Vat.totalWithVatTtd, currency)}
                    </span>
                  </div>
                </>
              )}

              {hasWarehouseQuote && (
                <div
                  className={`${
                    hasImmediateSale ? 'pt-1.5 mt-1.5 border-t border-[#CBD5E1]' : ''
                  } space-y-0.5`}
                >
                  <div className="flex items-baseline justify-between gap-3 text-[#92400E]">
                    <span>Warehouse Quote (Incl. VAT)</span>
                    <span className="font-extrabold whitespace-nowrap tabular-nums text-right shrink-0">
                      {formatCurrency(wf23Vat.totalWithVatTtd, currency)}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#475569] font-sans leading-snug">
                    Pending Admin approval (Account Credit Terms assigned on PO conversion).
                  </div>
                </div>
              )}

              {!hasImmediateSale && !hasWarehouseQuote && (
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-bold text-[#0F172A]">Total Amount</span>
                  <span className="font-extrabold text-base text-[#0F523E] whitespace-nowrap tabular-nums text-right">
                    {formatCurrency(0, currency)}
                  </span>
                </div>
              )}
            </div>

            {hasImmediateSale ? (
              <div className="space-y-2.5 text-xs">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-bold text-[#0F172A]">
                      Immediate Payment Tender *
                    </label>
                    <span className="font-mono text-[10px] text-[#64748B]">
                      4 field tenders
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {TENDER_CARDS.map((card) => {
                      const isSelected = paymentMethod === card.id;
                      return (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => setPaymentMethod(card.id)}
                          className={`min-h-[54px] p-2.5 rounded-xl border text-left cursor-pointer transition flex flex-col justify-between ${
                            isSelected
                              ? 'bg-[#ECFDF5] border-[#0F523E] ring-1 ring-[#0F523E]/35'
                              : 'bg-[#F8FAFC] border-[#CBD5E1] hover:border-[#94A3B8]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5 w-full">
                            <span className="font-bold text-[11px] sm:text-xs text-[#0F172A] leading-tight">
                              {card.title}
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] shrink-0 ${
                                isSelected
                                  ? 'border-[#0F523E] bg-[#0F523E] text-white'
                                  : 'border-[#94A3B8] bg-white'
                              }`}
                            >
                              {isSelected ? '✓' : ''}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#475569] mt-1 leading-tight">
                            {card.subtitle}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {paymentMethod !== 'CASH_ON_DELIVERY' && (
                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">
                      Payment Reference *
                    </label>
                    <input
                      type="text"
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder={activeTenderMeta.refPlaceholder || 'Reference number...'}
                      className="w-full min-h-10 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-xs text-[#0F172A]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">
                      Received By
                    </label>
                    <input
                      type="text"
                      value={customerSignatureName}
                      onChange={(e) => setCustomerSignatureName(e.target.value)}
                      placeholder="Receiver name..."
                      className="w-full min-h-10 px-2.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#0F172A]"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">
                      Delivery Note
                    </label>
                    <input
                      type="text"
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      placeholder="Optional note..."
                      className="w-full min-h-10 px-2.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#0F172A]"
                    />
                  </div>
                </div>

                {/* Buyer Signature Pad (320x100 WebP) */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#475569]">
                    <span className="font-bold uppercase">Customer Signature</span>
                    <button
                      type="button"
                      onClick={clearSignatureCanvas}
                      className="px-2 py-0.5 text-[#B45309] hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="rounded-xl bg-white border border-[#CBD5E1] p-1 overflow-hidden">
                    <canvas
                      ref={canvasRef}
                      width={320}
                      height={100}
                      onPointerDown={startDrawing}
                      onPointerMove={drawStroke}
                      onPointerUp={stopDrawing}
                      onPointerLeave={stopDrawing}
                      className="w-full h-[68px] cursor-crosshair touch-none"
                    />
                  </div>
                </div>
              </div>
            ) : hasWarehouseQuote ? (
              <div className="space-y-3 text-xs">
                <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 text-[#92400E] leading-relaxed">
                  <strong>Warehouse Quote Request:</strong> All items in this cart route to Central
                  Warehouse approval. No immediate field payment or signature is collected now;
                  Admin assigns Account Credit Terms or settlement upon approval.
                </div>
                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">
                    Dispatch / Quote Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Requested delivery window or PO instructions..."
                    className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
                  />
                </div>
              </div>
            ) : null}

            {/* Primary Checkout / Submit Quote CTA */}
            <div className="space-y-2.5 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={handleCompleteCheckout}
                disabled={busyAction === 'split-checkout' || cartLines.length === 0}
                className="w-full min-h-12 py-3 px-5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer shadow-xs flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <span>
                  {busyAction === 'split-checkout'
                    ? 'Submitting...'
                    : offlineMode
                      ? 'Save Order to Offline Outbox'
                      : !hasImmediateSale && hasWarehouseQuote
                        ? 'Submit Warehouse Quote for Approval'
                        : hasImmediateSale && hasWarehouseQuote
                          ? 'Complete Immediate Sale & Submit Quote'
                          : 'Complete Checkout & Print Receipt'}
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleShareOrderSummary()}
                  disabled={cartLines.length === 0}
                  className="min-h-11 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <span>Share Summary</span>
                </button>

                {allReceipts[0] && (
                  <button
                    type="button"
                    onClick={() => onOpenReceiptModal(allReceipts[0])}
                    className="min-h-11 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <span>Last Receipt</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Past Receipts & Submitted Warehouse Quotes */}
      <div className="bezel-outer">
        <div className="bezel-inner p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2.5">
            <h3 className="font-display font-extrabold text-sm text-[#0F172A]">
              Recent Receipts &amp; Submitted Quotes ({allReceipts.length + bootData.quotes.length})
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {allReceipts.map((rcp) => {
              const rcpTotal =
                rcp.totalWithVatTtd ??
                computeVatBreakdown(rcp.totalBaseTtd, rcp.taxRate ?? taxRate).totalWithVatTtd;
              return (
                <div
                  key={rcp.id}
                  className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-extrabold text-xs text-[#0F523E]">
                        {rcp.id}
                      </span>
                      <span className="font-display font-bold text-xs text-[#0F172A] truncate">
                        {rcp.customerName}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[#475569] mt-0.5">
                      {formatPaymentTenderLabel(rcp.paymentMethod)} •{' '}
                      {formatCurrency(rcpTotal, currency)}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleShareOrderSummary(rcp)}
                      className="min-h-10 px-3 rounded-lg text-[11px] font-bold bevel-slate cursor-pointer"
                    >
                      Share
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenReceiptModal(rcp)}
                      className="min-h-10 px-3 rounded-lg text-[11px] font-extrabold bevel-emerald cursor-pointer"
                    >
                      Receipt
                    </button>
                  </div>
                </div>
              );
            })}

            {bootData.quotes.map((q) => {
              const qTotal =
                q.totalWithVatTtd ??
                computeVatBreakdown(q.totalBaseTtd, q.taxRate ?? taxRate).totalWithVatTtd;
              return (
                <div
                  key={q.id}
                  className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-extrabold text-xs text-[#B45309]">
                        {q.poNumber || q.id}
                      </span>
                      <span className="font-display font-bold text-xs text-[#0F172A] truncate">
                        {q.customerName}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[#475569] mt-0.5">
                      {q.status === 'PENDING_ADMIN' ? 'Pending Admin' : q.status} •{' '}
                      {formatCurrency(qTotal, currency)}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenPoModal(q)}
                    className="min-h-10 px-3 rounded-lg text-[11px] font-extrabold bevel-dark cursor-pointer shrink-0"
                  >
                    View Quote
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
