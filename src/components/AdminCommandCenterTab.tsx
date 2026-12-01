import React, { useMemo, useState } from 'react';
import {
  AdminSubTab,
  CurrencyCode,
  CustomerAccount,
  MeridianBootstrapData,
  OnHandReceiptRecord,
  OrderDocumentLine,
  PaymentMethod,
  ProductItem,
  QuarantineRecord,
  QuickBooksSyncEntry,
  QuoteRecord
} from '../types';
import {
  computeVatBreakdown,
  formatCurrency,
  formatPaymentTenderLabel
} from '../domain/currency-uom.js';
import { resolveMediaUrl } from '../lib/media-config.js';
import { trackAdminQuoteApproved } from '../lib/telemetry.js';
import { RepCustomersView } from './RepCustomersView';
import { ProductUpsertModal } from './admin/ProductUpsertModal';
import { QuarantineResolveModal } from './admin/QuarantineResolveModal';
import { BatchPhotoMatcherModal } from './admin/BatchPhotoMatcherModal';
import { AdminPurchaseIntakeTab } from './admin/AdminPurchaseIntakeTab';

export interface AdminTabProps {
  data: MeridianBootstrapData;
  currency: CurrencyCode;
  activeSubTab: AdminSubTab;
  onChangeSubTab: (sub: AdminSubTab) => void;
  busyAction: string | null;
  offlineMode?: boolean;
  selectedCustomerId?: string;
  onSelectCustomer?: (customerId: string) => void;
  onStartReorderForCustomer?: (customer: CustomerAccount) => void;
  onCreateCustomer?: (payload: {
    name: string;
    tier: string;
    preferredCurrency: CurrencyCode;
    creditLimitTtd: number;
    paymentTerms: string;
    contactPerson: string;
    phone: string;
    address: string;
  }) => Promise<void>;
  onPreviewReceipt?: (receipt: OnHandReceiptRecord) => void;
  onApproveQuote: (
    quoteId: string,
    adapter: 'QBO_OAUTH2' | 'QBD_CONDUCTOR',
    updatedLines?: OrderDocumentLine[],
    creditHoldOverride?: boolean,
    settlementTerms?: PaymentMethod
  ) => Promise<void>;
  onRejectQuote: (quoteId: string, rejectionReason: string) => Promise<void>;
  onPreviewPurchaseOrder: (quote: QuoteRecord) => void;
  onTransferInventory: (payload: {
    sku?: string;
    operation:
      | 'WAREHOUSE_TO_ON_HAND'
      | 'ON_HAND_RETURN_WAREHOUSE'
      | 'SUPPLIER_INTAKE_WAREHOUSE'
      | 'FULFILL_REQUEST';
    unitQty?: number;
    transferId?: string;
    dispatchMode?: 'IMMEDIATE' | 'IN_TRANSIT';
    notes?: string;
  }) => Promise<void>;
  onUpsertProduct: (
    productPayload: Partial<ProductItem> & { sku: string; title: string }
  ) => Promise<void>;
  onManageCustomerCredit: (payload: {
    action: 'TOGGLE_CREDIT_HOLD' | 'UPDATE_CREDIT_LIMIT' | 'RECORD_PAYMENT';
    customerId: string;
    creditLimitTtd?: number;
    tier?: string;
    paymentAmountTtd?: number;
  }) => Promise<void>;
  onDataUpdated: (updated: MeridianBootstrapData, toastMessage: string) => void;
  onShowToast: (msg: string) => void;
}

const SETTLEMENT_OPTIONS: Array<{ id: PaymentMethod; label: string; hint: string }> = [
  { id: 'NET_TERMS', label: 'Account Credit Terms', hint: 'Net 15/30 account credit' },
  { id: 'CASH_ON_DELIVERY', label: 'Cash on Delivery', hint: 'Collect on warehouse dispatch' },
  { id: 'COMPANY_CHEQUE', label: 'Company Cheque', hint: 'Verified business cheque' },
  { id: 'BANK_WIRE_TRANSFER', label: 'Bank / Wire Transfer', hint: 'ACH or wire settlement' },
  { id: 'LINX_CARD', label: 'Linx / Credit / Debit Card', hint: 'POS terminal card settlement' }
];

function buildQuickBooksPayloadPreview(
  entry: QuickBooksSyncEntry,
  adapterMode: 'QBO_OAUTH2' | 'QBD_CONDUCTOR'
): string {
  const mode = adapterMode || entry.targetSystem || 'QBO_OAUTH2';
  if (mode === 'QBO_OAUTH2') {
    return JSON.stringify(
      {
        IntuitRestApiVersion: 'v3',
        EntityType: entry.entityType,
        DocNumber: entry.qbDocNumber,
        TxnDate: entry.syncedAt.slice(0, 10),
        CustomerRef: { name: entry.customerName },
        PrivateNote: `MERIDIAN Source Ref: ${entry.sourceRef}`,
        CurrencyRef: { value: 'TTD', name: 'Trinidad and Tobago Dollar' },
        TotalAmt: entry.amountBaseTtd,
        SyncMetadata: {
          Status: entry.status,
          LatencyMs: entry.latencyMs,
          CommittedAt: entry.syncedAt
        }
      },
      null,
      2
    );
  }

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<?qbxml version="16.0"?>',
    '<QBXML>',
    '  <QBXMLMsgsRq onError="stopOnError">',
    `    <${entry.entityType === 'INVOICE' ? 'InvoiceAddRq' : 'PurchaseOrderAddRq'} requestID="${entry.id}">`,
    `      <CustomerRef><FullName>${entry.customerName}</FullName></CustomerRef>`,
    `      <RefNumber>${entry.qbDocNumber}</RefNumber>`,
    `      <Memo>MERIDIAN Ref ${entry.sourceRef}</Memo>`,
    `      <TotalAmount>${entry.amountBaseTtd.toFixed(2)}</TotalAmount>`,
    `    </${entry.entityType === 'INVOICE' ? 'InvoiceAddRq' : 'PurchaseOrderAddRq'}>`,
    '  </QBXMLMsgsRq>',
    '</QBXML>'
  ].join('\n');
}

export const AdminCommandCenterTab: React.FC<AdminTabProps> = ({
  data,
  currency,
  activeSubTab,
  onChangeSubTab,
  busyAction,
  offlineMode = false,
  selectedCustomerId,
  onSelectCustomer,
  onStartReorderForCustomer,
  onCreateCustomer,
  onPreviewReceipt,
  onApproveQuote,
  onRejectQuote,
  onPreviewPurchaseOrder,
  onTransferInventory,
  onManageCustomerCredit,
  onDataUpdated,
  onShowToast
}) => {
  const taxRate = data.organization?.taxRate ?? 0.125;

  const [qbAdapter, setQbAdapter] = useState<'QBO_OAUTH2' | 'QBD_CONDUCTOR'>('QBO_OAUTH2');
  const [quoteFilter, setQuoteFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const [editedQuoteLines, setEditedQuoteLines] = useState<Record<string, OrderDocumentLine[]>>({});
  const [quoteSettlement, setQuoteSettlement] = useState<Record<string, PaymentMethod>>({});
  const [quoteCreditOverride, setQuoteCreditOverride] = useState<Record<string, boolean>>({});
  const [rejectingQuoteId, setRejectingQuoteId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string>(
    'Stock reallocation required; please revise requested quantities.'
  );

  const [inventorySearch, setInventorySearch] = useState<string>('');
  const [inventoryFilter, setInventoryFilter] = useState<'ALL' | 'LOW_STOCK' | 'QUARANTINE'>('ALL');
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [isProductModalOpen, setIsProductModalOpen] = useState<boolean>(false);
  const [isBatchMatcherOpen, setIsBatchMatcherOpen] = useState<boolean>(false);
  const [resolvingQuarantine, setResolvingQuarantine] = useState<QuarantineRecord | null>(null);
  const [activeTransferSku, setActiveTransferSku] = useState<string | null>(null);
  const [transferQty, setTransferQty] = useState<number>(6);
  const [transferOp, setTransferOp] = useState<
    'WAREHOUSE_TO_ON_HAND' | 'ON_HAND_RETURN_WAREHOUSE' | 'SUPPLIER_INTAKE_WAREHOUSE'
  >('WAREHOUSE_TO_ON_HAND');

  const [accountsSection, setAccountsSection] = useState<'CREDIT' | 'QUICKBOOKS'>('CREDIT');
  const [inspectedSyncId, setInspectedSyncId] = useState<string | null>(null);

  const pendingQuotes = useMemo(
    () => data.quotes.filter((q) => q.status === 'PENDING_ADMIN'),
    [data.quotes]
  );

  const openQuarantineRecords = useMemo(
    () => (data.quarantineRecords || []).filter((r) => r.remainingUnits > 0),
    [data.quarantineRecords]
  );

  const quarantineUnitsBySku = useMemo(() => {
    const map: Record<string, number> = {};
    for (const prod of data.products) {
      if ((prod.damagedStockUnits || 0) > 0) {
        map[prod.sku] = prod.damagedStockUnits || 0;
      }
    }
    for (const rec of openQuarantineRecords) {
      map[rec.sku] = Math.max(map[rec.sku] || 0, rec.remainingUnits);
    }
    return map;
  }, [data.products, openQuarantineRecords]);

  const totalQuarantineUnits = useMemo(
    () =>
      data.products.reduce((sum, p) => sum + (p.damagedStockUnits || 0), 0) ||
      openQuarantineRecords.reduce((sum, r) => sum + r.remainingUnits, 0),
    [data.products, openQuarantineRecords]
  );

  const sellableValuationTtd = useMemo(() => {
    return data.products.reduce((sum, p) => {
      const onHand = p.onHandStockUnits ?? p.vanStockUnits ?? 0;
      const whseAvail = Math.max(0, (p.warehouseStockUnits ?? 0) - (p.reservedWarehouseUnits ?? 0));
      return sum + (onHand + whseAvail) * (p.unitPriceTtd || 0);
    }, 0);
  }, [data.products]);

  const lowStockProducts = useMemo(() => {
    return data.products.filter((p) => {
      const whseAvail = Math.max(0, (p.warehouseStockUnits ?? 0) - (p.reservedWarehouseUnits ?? 0));
      const threshold = p.reorderPointUnits ?? 15;
      return whseAvail <= threshold;
    });
  }, [data.products]);

  const pendingQuotesValueTtd = useMemo(
    () =>
      pendingQuotes.reduce(
        (sum, q) =>
          sum + (q.totalWithVatTtd ?? computeVatBreakdown(q.totalBaseTtd, taxRate).totalWithVatTtd),
        0
      ),
    [pendingQuotes, taxRate]
  );

  const openTransferRequests = useMemo(
    () => (data.stockTransfers || []).filter((t) => t.status === 'REQUESTED_BY_REP'),
    [data.stockTransfers]
  );

  const filteredInventory = useMemo(() => {
    const q = inventorySearch.trim().toLowerCase();
    return data.products.filter((p) => {
      if (inventoryFilter === 'LOW_STOCK') {
        const whseAvail = Math.max(0, (p.warehouseStockUnits ?? 0) - (p.reservedWarehouseUnits ?? 0));
        if (whseAvail > (p.reorderPointUnits ?? 15)) return false;
      }
      if (inventoryFilter === 'QUARANTINE') {
        if ((quarantineUnitsBySku[p.sku] || 0) <= 0) return false;
      }
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [data.products, inventorySearch, inventoryFilter, quarantineUnitsBySku]);

  function getQuoteLines(quote: QuoteRecord): OrderDocumentLine[] {
    return editedQuoteLines[quote.id] || quote.lines;
  }

  function updateQuoteLine(
    quote: QuoteRecord,
    idx: number,
    patch: { qty?: number; unitPriceBaseTtd?: number }
  ) {
    const current = getQuoteLines(quote);
    const prod = data.products.find((p) => p.sku === current[idx]?.sku);
    const pack = prod?.casePackQty || 1;
    const next = current.map((line, i) => {
      if (i !== idx) return line;
      const qty = Math.max(1, Math.round(patch.qty ?? line.qty));
      const unitPriceBaseTtd = Math.max(
        0.01,
        Math.round((patch.unitPriceBaseTtd ?? line.unitPriceBaseTtd) * 100) / 100
      );
      const unitEquivQty = line.uom === 'CASE' ? qty * pack : qty;
      const lineTotalBaseTtd = Math.round(qty * unitPriceBaseTtd * 100) / 100;
      return {
        ...line,
        qty,
        unitEquivQty,
        unitPriceBaseTtd,
        lineTotalBaseTtd
      };
    });
    setEditedQuoteLines((prev) => ({ ...prev, [quote.id]: next }));
  }

  function handleExportQbCsv() {
    const header = 'SyncID,EntityType,SourceRef,Customer,Adapter,DocNumber,AmountTTD,Status,SyncedAt\n';
    const rows = data.quickbooksSyncLog
      .map(
        (e) =>
          `"${e.id}","${e.entityType}","${e.sourceRef}","${e.customerName.replace(/"/g, '""')}","${e.targetSystem}","${e.qbDocNumber}",${e.amountBaseTtd.toFixed(2)},"${e.status}","${e.syncedAt}"`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meridian-quickbooks-sync-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast('Exported QuickBooks sync ledger CSV.');
  }

  return (
    <div className="space-y-5">
      {/* Shared Admin Modals */}
      <ProductUpsertModal
        isOpen={isProductModalOpen}
        initialProduct={editingProduct}
        existingProductsCount={data.products.length}
        currency={currency}
        onClose={() => {
          setIsProductModalOpen(false);
          setEditingProduct(null);
        }}
        onSaved={(updated, sku, title) =>
          onDataUpdated(updated, `Saved catalog product ${sku} (${title}).`)
        }
        onError={onShowToast}
      />

      <QuarantineResolveModal
        record={resolvingQuarantine}
        currency={currency}
        onClose={() => setResolvingQuarantine(null)}
        onResolved={(updated, summary) => onDataUpdated(updated, summary)}
        onError={onShowToast}
      />

      <BatchPhotoMatcherModal
        isOpen={isBatchMatcherOpen}
        products={data.products}
        aiConfigured={data.aiConfigured !== false}
        offlineMode={offlineMode}
        onClose={() => setIsBatchMatcherOpen(false)}
        onCommitted={(updated, summary) => onDataUpdated(updated, summary)}
        onError={onShowToast}
      />

      {/* TAB 1: OVERVIEW */}
      {activeSubTab === 'overview' && (
        <div className="space-y-4">
          {/* Compact Single-Row Action Bar (No Duplicate Page Title Banner) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-white border border-[#E2E8F0] font-mono text-[11px] font-bold text-[#475569] self-start">
              <span className="w-2 h-2 rounded-full bg-[#0F523E]" />
              <span>Warehouse &amp; QuickBooks Sync Active</span>
            </span>

            <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
              <button
                type="button"
                onClick={() => {
                  setEditingProduct(null);
                  setIsProductModalOpen(true);
                }}
                className="min-h-11 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer whitespace-nowrap"
              >
                + Add Product
              </button>
              <button
                type="button"
                onClick={() => onChangeSubTab('purchase-intake')}
                className="min-h-11 px-3.5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer whitespace-nowrap"
              >
                + Purchase Intake
              </button>
            </div>
          </div>

          {/* 2x2 KPI Summary Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => onChangeSubTab('quotes')}
              className="bezel-outer text-left cursor-pointer transition hover:border-[#0F523E]/40"
            >
              <div className="bezel-inner p-3.5 sm:p-4 space-y-1 h-full">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#475569] font-bold block">
                  Pending Quotes
                </span>
                <div className="font-display font-extrabold text-2xl text-[#0F172A] tabular-nums">
                  {pendingQuotes.length}
                </div>
                <div className="font-mono text-[11px] text-[#0F523E] font-semibold whitespace-nowrap tabular-nums">
                  {formatCurrency(pendingQuotesValueTtd, currency)} incl. VAT
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setInventoryFilter('ALL');
                onChangeSubTab('inventory');
              }}
              className="bezel-outer text-left cursor-pointer transition hover:border-[#0F523E]/40"
            >
              <div className="bezel-inner p-3.5 sm:p-4 space-y-1 h-full">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#475569] font-bold block">
                  Sellable Valuation
                </span>
                <div className="font-mono font-extrabold text-[15px] sm:text-xl text-[#0F172A] whitespace-nowrap tabular-nums tracking-tight">
                  {formatCurrency(sellableValuationTtd, currency)}
                </div>
                <div className="font-mono text-[11px] text-[#475569]">
                  {data.products.length} active SKUs
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setInventoryFilter('LOW_STOCK');
                onChangeSubTab('inventory');
              }}
              className="bezel-outer text-left cursor-pointer transition hover:border-[#0F523E]/40"
            >
              <div className="bezel-inner p-3.5 sm:p-4 space-y-1 h-full">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#475569] font-bold block">
                  Low-Stock SKUs
                </span>
                <div className="font-display font-extrabold text-2xl text-[#0F172A] tabular-nums">
                  {lowStockProducts.length}
                </div>
                <div
                  className={`font-mono text-[11px] font-semibold ${
                    lowStockProducts.length > 0 ? 'text-[#B45309]' : 'text-[#0F523E]'
                  }`}
                >
                  {lowStockProducts.length > 0 ? 'Reorder attention' : 'All stock healthy'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setInventoryFilter('QUARANTINE');
                onChangeSubTab('inventory');
              }}
              className="bezel-outer text-left cursor-pointer transition hover:border-[#B45309]/40"
            >
              <div className="bezel-inner p-3.5 sm:p-4 space-y-1 h-full">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#475569] font-bold block">
                  In Quarantine
                </span>
                <div className="font-display font-extrabold text-2xl text-[#B45309] tabular-nums">
                  {totalQuarantineUnits}u
                </div>
                <div className="font-mono text-[11px] text-[#475569]">
                  {openQuarantineRecords.length} open{' '}
                  {openQuarantineRecords.length === 1 ? 'claim' : 'claims'}
                </div>
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Pending Quotes Queue Preview */}
            <div className="bezel-outer">
              <div className="bezel-inner p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display font-bold text-base text-[#0F172A]">
                      Warehouse Quote Queue
                    </h2>
                    <p className="text-xs text-[#475569]">
                      Approve warehouse quotes into Purchase Orders and assign settlement terms.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('quotes')}
                    className="min-h-10 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Open Quotes ({pendingQuotes.length})
                  </button>
                </div>

                {pendingQuotes.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569]">
                    All submitted warehouse quotes have been processed.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {pendingQuotes.slice(0, 4).map((q) => {
                      const vat = computeVatBreakdown(q.totalBaseTtd, taxRate);
                      return (
                        <div
                          key={q.id}
                          className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-start gap-2">
                              <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] border border-[#0F523E]/20 font-mono text-[11px] font-extrabold text-[#0F523E] whitespace-nowrap shrink-0 mt-0.5">
                                {q.id}
                              </span>
                              <span className="font-bold text-xs text-[#0F172A] leading-snug line-clamp-2">
                                {q.customerName}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#475569] mt-1.5">
                              <span>Rep: {q.repName}</span>
                              <span>•</span>
                              <span className="whitespace-nowrap">
                                {q.lines.length} {q.lines.length === 1 ? 'line' : 'lines'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 border-t border-[#E2E8F0] sm:border-t-0 sm:pt-0 shrink-0">
                            <span className="font-mono font-extrabold text-sm text-[#0F172A] whitespace-nowrap tabular-nums">
                              {formatCurrency(q.totalWithVatTtd ?? vat.totalWithVatTtd, currency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onChangeSubTab('quotes')}
                              className="min-h-10 px-3.5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer shrink-0 whitespace-nowrap"
                            >
                              Review Quote
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Rep Stock Transfer & Quarantine Triage */}
            <div className="bezel-outer">
              <div className="bezel-inner p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display font-bold text-base text-[#0F172A]">
                      Field Custody &amp; Quarantine Alerts
                    </h2>
                    <p className="text-xs text-[#475569]">
                      Dispatch requested rep stock or resolve damaged receiving batches.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeSubTab('inventory')}
                    className="min-h-10 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Inventory
                  </button>
                </div>

                {openTransferRequests.length === 0 && openQuarantineRecords.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569]">
                    No pending rep restock requests or open quarantine claims.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {openTransferRequests.map((req) => (
                      <div
                        key={req.id}
                        className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#0F172A]">
                            Restock Request: {req.unitQty}u of {req.sku}
                          </div>
                          <div className="text-[11px] text-[#475569]">
                            {req.productTitle} • Requested by{' '}
                            <span className="whitespace-nowrap font-medium text-[#334155]">
                              {req.requestedByRep}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busyAction === 'transfer-stock'}
                          onClick={() =>
                            onTransferInventory({
                              operation: 'FULFILL_REQUEST',
                              transferId: req.id,
                              dispatchMode: 'IN_TRANSIT'
                            })
                          }
                          className="min-h-10 px-3.5 rounded-xl text-xs font-bold bevel-emerald cursor-pointer disabled:opacity-50 self-start sm:self-auto shrink-0 whitespace-nowrap"
                        >
                          Dispatch to Rep
                        </button>
                      </div>
                    ))}

                    {openQuarantineRecords.slice(0, 3).map((rec) => (
                      <div
                        key={rec.id}
                        className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#92400E]">
                            Quarantine: {rec.remainingUnits}u • {rec.sku}
                          </div>
                          <div className="text-[11px] text-[#78350F]">
                            {rec.supplierName} ({rec.invoiceNumber}) • {rec.conditionNotes}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setResolvingQuarantine(rec)}
                          className="min-h-10 px-3.5 rounded-xl text-xs font-bold bg-[#B45309] text-white hover:bg-[#92400E] cursor-pointer self-start sm:self-auto shrink-0 whitespace-nowrap"
                        >
                          Resolve
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: QUOTES & PO APPROVAL */}
      {activeSubTab === 'quotes' && (
        <div className="space-y-4">
          <div className="bezel-outer">
            <div className="bezel-inner p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                  ADMIN CREDIT &amp; PO GATE
                </span>
                <h1 className="font-display font-extrabold text-xl text-[#0F172A]">
                  Warehouse Quotes
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1 border border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => setQuoteFilter('PENDING')}
                    className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer transition ${
                      quoteFilter === 'PENDING'
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#475569]'
                    }`}
                  >
                    Pending ({pendingQuotes.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuoteFilter('ALL')}
                    className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer transition ${
                      quoteFilter === 'ALL'
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#475569]'
                    }`}
                  >
                    All ({data.quotes.length})
                  </button>
                </div>

                <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1 border border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => setQbAdapter('QBO_OAUTH2')}
                    className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                      qbAdapter === 'QBO_OAUTH2'
                        ? 'bg-[#0F523E] text-white'
                        : 'text-[#475569]'
                    }`}
                  >
                    QBO Online
                  </button>
                  <button
                    type="button"
                    onClick={() => setQbAdapter('QBD_CONDUCTOR')}
                    className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                      qbAdapter === 'QBD_CONDUCTOR'
                        ? 'bg-[#0F523E] text-white'
                        : 'text-[#475569]'
                    }`}
                  >
                    QB Desktop
                  </button>
                </div>
              </div>
            </div>
          </div>

          {(quoteFilter === 'PENDING' ? pendingQuotes : data.quotes).length === 0 ? (
            <div className="bezel-outer">
              <div className="bezel-inner p-8 text-center text-sm text-[#475569]">
                No quotes match the active filter.
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {(quoteFilter === 'PENDING' ? pendingQuotes : data.quotes).map((quote) => {
                const isPending = quote.status === 'PENDING_ADMIN';
                const lines = getQuoteLines(quote);
                const subtotalTtd = lines.reduce((s, l) => s + l.lineTotalBaseTtd, 0);
                const vat = computeVatBreakdown(subtotalTtd, quote.taxRate ?? taxRate);
                const cust = data.customers.find((c) => c.id === quote.customerId);
                const defaultTerms: PaymentMethod =
                  quote.settlementTerms || (cust?.creditHold ? 'CASH_ON_DELIVERY' : 'NET_TERMS');
                const activeTerms = quoteSettlement[quote.id] || defaultTerms;
                const overLimit =
                  Boolean(cust) &&
                  activeTerms === 'NET_TERMS' &&
                  (cust!.balanceTtd + vat.totalWithVatTtd > cust!.creditLimitTtd ||
                    cust!.creditHold);
                const overrideChecked = Boolean(quoteCreditOverride[quote.id]);

                return (
                  <div key={quote.id} className="bezel-outer">
                    <div className="bezel-inner p-4 sm:p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-extrabold text-[#0F523E]">
                              {quote.id}
                            </span>
                            {quote.poNumber && (
                              <span className="px-2.5 py-0.5 rounded-full bg-[#ECFDF5] border border-[#10B981]/30 font-mono text-[11px] font-bold text-[#065F46]">
                                {quote.poNumber}
                              </span>
                            )}
                            <span
                              className={`px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold ${
                                isPending
                                  ? 'bg-[#FFFBEB] text-[#92400E] border border-[#F59E0B]/40'
                                  : quote.status === 'REJECTED'
                                    ? 'bg-[#FEF2F2] text-[#991B1B] border border-[#EF4444]/30'
                                    : 'bg-[#ECFDF5] text-[#065F46] border border-[#10B981]/30'
                              }`}
                            >
                              {isPending
                                ? 'PENDING ADMIN APPROVAL'
                                : quote.status === 'REJECTED'
                                  ? 'REJECTED'
                                  : 'APPROVED TO PO'}
                            </span>
                          </div>
                          <h3 className="font-display font-bold text-base text-[#0F172A] mt-1">
                            {quote.customerName}
                          </h3>
                          <p className="text-xs text-[#475569]">
                            Rep: {quote.repName} • Created {new Date(quote.createdAt).toLocaleString()}
                            {cust
                              ? ` • Balance ${formatCurrency(cust.balanceTtd, currency)} / Limit ${formatCurrency(cust.creditLimitTtd, currency)}`
                              : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => onPreviewPurchaseOrder(quote)}
                          className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                        >
                          View Document
                        </button>
                      </div>

                      {/* Quote Lines */}
                      <div className="space-y-2">
                        {lines.map((line, idx) => (
                          <div
                            key={`${line.sku}-${idx}`}
                            className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-[#0F172A]">
                                <span className="font-mono text-[#0F523E] mr-1.5">{line.sku}</span>
                                {line.title}
                              </div>
                              <div className="font-mono text-[11px] text-[#475569]">
                                {line.uom} • {line.unitEquivQty} base units
                              </div>
                            </div>

                            {isPending ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#475569]">
                                  Qty
                                  <input
                                    type="number"
                                    min={1}
                                    value={line.qty}
                                    onChange={(e) =>
                                      updateQuoteLine(quote, idx, {
                                        qty: Number(e.target.value) || 1
                                      })
                                    }
                                    className="w-20 min-h-11 px-2.5 rounded-lg bg-white border border-[#CBD5E1] font-bold text-[#0F172A]"
                                  />
                                </label>
                                <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#475569]">
                                  TT$
                                  <input
                                    type="number"
                                    min={0.01}
                                    step="0.01"
                                    value={line.unitPriceBaseTtd}
                                    onChange={(e) =>
                                      updateQuoteLine(quote, idx, {
                                        unitPriceBaseTtd: Number(e.target.value) || 1
                                      })
                                    }
                                    className="w-24 min-h-11 px-2.5 rounded-lg bg-white border border-[#CBD5E1] font-bold text-[#0F172A]"
                                  />
                                </label>
                                <span className="font-mono font-extrabold text-[#0F172A] min-w-[92px] text-right">
                                  {formatCurrency(line.lineTotalBaseTtd, currency)}
                                </span>
                              </div>
                            ) : (
                              <div className="font-mono font-bold text-[#0F172A]">
                                {line.qty} × {line.uom} • {formatCurrency(line.lineTotalBaseTtd, currency)}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      {/* Settlement Terms + VAT Summary */}
                      {isPending && (
                        <div className="space-y-2.5 pt-2 border-t border-[#E2E8F0]">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-[#0F172A]">
                              Settlement Terms (Admin Gate)
                            </span>
                            <span className="font-mono text-[10px] text-[#475569]">
                              Account Credit Terms allowed strictly on approved Warehouse Quotes
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                            {SETTLEMENT_OPTIONS.map((opt) => {
                              const selected = activeTerms === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() =>
                                    setQuoteSettlement((prev) => ({ ...prev, [quote.id]: opt.id }))
                                  }
                                  className={`min-h-12 p-2.5 rounded-xl border text-left cursor-pointer transition ${
                                    selected
                                      ? 'bg-[#ECFDF5] border-[#0F523E] text-[#0F172A]'
                                      : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#475569]'
                                  }`}
                                >
                                  <div className="font-bold text-xs text-[#0F172A]">
                                    {opt.label}
                                  </div>
                                  <div className="text-[10px] text-[#475569] mt-0.5">
                                    {opt.hint}
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {overLimit && (
                            <label className="p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 flex items-center justify-between gap-3 text-xs cursor-pointer">
                              <span className="text-[#92400E] font-semibold">
                                Account credit hold or credit limit exceeded. Check to authorize an
                                Admin Credit Override, or select a prepaid/COD tender above.
                              </span>
                              <input
                                type="checkbox"
                                checked={overrideChecked}
                                onChange={(e) =>
                                  setQuoteCreditOverride((prev) => ({
                                    ...prev,
                                    [quote.id]: e.target.checked
                                  }))
                                }
                                className="w-5 h-5 accent-[#0F523E] shrink-0"
                              />
                            </label>
                          )}
                        </div>
                      )}

                      <div className="pt-2 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="font-mono text-xs text-[#475569] space-y-0.5">
                          <div>
                            Subtotal: <strong>{formatCurrency(vat.subtotalTtd, currency)}</strong> •
                            VAT ({Math.round(vat.taxRate * 1000) / 10}%):{' '}
                            <strong>{formatCurrency(vat.vatAmountTtd, currency)}</strong>
                          </div>
                          <div className="text-sm font-extrabold text-[#0F523E]">
                            Total incl. VAT: {formatCurrency(vat.totalWithVatTtd, currency)}
                            {!isPending && (quote.settlementTerms || quote.paymentTerms) ? (
                              <span className="ml-2 text-xs text-[#475569] font-normal">
                                ({formatPaymentTenderLabel(quote.settlementTerms || quote.paymentTerms)})
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {isPending && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setRejectingQuoteId(
                                  rejectingQuoteId === quote.id ? null : quote.id
                                )
                              }
                              className="min-h-12 px-4 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              disabled={
                                busyAction === `approve-${quote.id}` ||
                                (overLimit && !overrideChecked)
                              }
                              onClick={async () => {
                                await onApproveQuote(
                                  quote.id,
                                  qbAdapter,
                                  editedQuoteLines[quote.id],
                                  overrideChecked,
                                  activeTerms
                                );
                                trackAdminQuoteApproved({
                                  quoteId: quote.id,
                                  qbAdapterMode: qbAdapter,
                                  settlementTerms: activeTerms,
                                  totalTtd: vat.totalWithVatTtd
                                });
                              }}
                              className="min-h-12 px-5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer disabled:opacity-50"
                            >
                              {busyAction === `approve-${quote.id}`
                                ? 'Approving...'
                                : 'Approve to PO'}
                            </button>
                          </div>
                        )}
                      </div>

                      {rejectingQuoteId === quote.id && isPending && (
                        <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#EF4444]/30 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                          <input
                            type="text"
                            value={rejectionReason}
                            onChange={(e) => setRejectionReason(e.target.value)}
                            placeholder="Reason for rejecting quote..."
                            className="flex-1 min-h-11 px-3 rounded-lg bg-white border border-[#CBD5E1] text-xs text-[#0F172A]"
                          />
                          <button
                            type="button"
                            disabled={busyAction === `reject-${quote.id}`}
                            onClick={async () => {
                              await onRejectQuote(quote.id, rejectionReason);
                              setRejectingQuoteId(null);
                            }}
                            className="min-h-11 px-4 rounded-lg bg-[#B91C1C] text-white text-xs font-bold cursor-pointer"
                          >
                            Confirm Rejection
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MASTER INVENTORY & QUARANTINE */}
      {activeSubTab === 'inventory' && (
        <div className="space-y-3">
          {/* Compact Search, Filter & Action Toolbar (No Duplicate Page Title Banner) */}
          <div className="bezel-outer">
            <div className="bezel-inner p-3 sm:p-4 space-y-2.5">
              <div className="flex flex-col md:flex-row md:items-center gap-2">
                <input
                  type="search"
                  value={inventorySearch}
                  onChange={(e) => setInventorySearch(e.target.value)}
                  placeholder="Search SKU, product, or category..."
                  className="w-full md:flex-1 min-w-0 min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#0F172A]"
                />
                <div className="grid grid-cols-2 md:flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsBatchMatcherOpen(true)}
                    className="min-h-11 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer whitespace-nowrap"
                  >
                    Batch Match Photos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProduct(null);
                      setIsProductModalOpen(true);
                    }}
                    className="min-h-11 px-3.5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer whitespace-nowrap"
                  >
                    + Add Product
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
                <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1 border border-[#E2E8F0] shrink-0">
                  <button
                    type="button"
                    onClick={() => setInventoryFilter('ALL')}
                    className={`min-h-8 px-3 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                      inventoryFilter === 'ALL'
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#475569]'
                    }`}
                  >
                    All ({data.products.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInventoryFilter('LOW_STOCK')}
                    className={`min-h-8 px-3 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                      inventoryFilter === 'LOW_STOCK'
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#475569]'
                    }`}
                  >
                    Low Stock ({lowStockProducts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInventoryFilter('QUARANTINE')}
                    className={`min-h-8 px-3 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                      inventoryFilter === 'QUARANTINE'
                        ? 'bg-white text-[#B45309] shadow-xs'
                        : 'text-[#475569]'
                    }`}
                  >
                    Quarantine ({totalQuarantineUnits}u)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Open Quarantine Claims Strip (Zero Truncation on Mobile) */}
          {openQuarantineRecords.length > 0 && (
            <div className="bezel-outer">
              <div className="bezel-inner p-3 bg-[#FFFBEB] border-[#F59E0B]/50 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#92400E] font-extrabold">
                    Open Quarantine Batches ({openQuarantineRecords.length})
                  </span>
                  <span className="text-[11px] text-[#78350F]">
                    Excluded from sellable stock
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {openQuarantineRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-2.5 rounded-xl bg-white border border-[#F59E0B]/40 flex items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-bold text-[#0F172A]">
                          <span className="font-mono text-[#92400E]">{rec.sku}</span> •{' '}
                          {rec.remainingUnits} {rec.remainingUnits === 1 ? 'unit' : 'units'} in quarantine
                        </div>
                        <div className="text-[11px] text-[#475569] line-clamp-1">
                          {rec.invoiceNumber} • {rec.supplierName}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setResolvingQuarantine(rec)}
                        className="min-h-10 px-3 rounded-xl bg-[#B45309] text-white text-xs font-bold hover:bg-[#92400E] cursor-pointer shrink-0 whitespace-nowrap"
                        aria-label="Resolve Quarantine"
                      >
                        Resolve Quarantine
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Product Rows with 56x56 WebP Thumbnails */}
          <div className="space-y-2.5">
            {filteredInventory.map((prod) => {
              const onHand = prod.onHandStockUnits ?? prod.vanStockUnits ?? 0;
              const whseAvail = Math.max(
                0,
                (prod.warehouseStockUnits ?? 0) - (prod.reservedWarehouseUnits ?? 0)
              );
              const qUnits = quarantineUnitsBySku[prod.sku] || 0;
              const openRec = openQuarantineRecords.find((r) => r.sku === prod.sku) || null;
              const isTransferOpen = activeTransferSku === prod.sku;

              return (
                <div key={prod.sku} className="bezel-outer">
                  <div className="bezel-inner p-3.5 sm:p-4 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                        <img
                          src={resolveMediaUrl(prod.image)}
                          alt={prod.title}
                          loading="lazy"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallbackApplied) {
                              img.dataset.fallbackApplied = '1';
                              img.src = '/assets/products/prod_fan_10w.webp';
                            }
                          }}
                          className="w-14 h-14 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] object-contain p-1 shrink-0"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-extrabold text-[#0F523E]">
                              {prod.sku}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[#475569] font-mono text-[10px] font-semibold">
                              {prod.category}
                            </span>
                            {qUnits > 0 && (
                              <span className="px-2.5 py-0.5 rounded-full bg-[#FFFBEB] border border-[#F59E0B]/40 text-[#92400E] font-mono text-[10px] font-extrabold">
                                Quarantine: {qUnits}u
                              </span>
                            )}
                          </div>
                          <h3 className="font-bold text-sm text-[#0F172A] truncate">
                            {prod.title}
                          </h3>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#475569]">
                            <span>Unit: {formatCurrency(prod.unitPriceTtd, currency)}</span>
                            <span>
                              Case ({prod.casePackQty}): {formatCurrency(prod.casePriceTtd, currency)}
                            </span>
                            {prod.costPriceTtd !== undefined && (
                              <span>Cost: {formatCurrency(prod.costPriceTtd, currency)}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between md:justify-end gap-2.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                          <span className="px-2.5 py-1 rounded-lg bg-[#ECFDF5] border border-[#10B981]/30 text-[#065F46] font-bold">
                            On Hand: {onHand}u
                          </span>
                          <span className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] font-bold">
                            Whse: {whseAvail}u
                          </span>
                          {(prod.reservedWarehouseUnits || 0) > 0 && (
                            <span className="px-2.5 py-1 rounded-lg bg-[#FFFBEB] border border-[#F59E0B]/30 text-[#92400E] font-bold">
                              Rsvd: {prod.reservedWarehouseUnits}u
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {openRec && (
                            <button
                              type="button"
                              onClick={() => setResolvingQuarantine(openRec)}
                              className="min-h-11 px-3 rounded-xl bg-[#B45309] text-white text-xs font-bold hover:bg-[#92400E] cursor-pointer"
                            >
                              Resolve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setActiveTransferSku(isTransferOpen ? null : prod.sku)
                            }
                            className="min-h-11 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                          >
                            Transfer
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(prod);
                              setIsProductModalOpen(true);
                            }}
                            className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                          >
                            Edit / Photo
                          </button>
                        </div>
                      </div>
                    </div>

                    {isTransferOpen && (
                      <div className="pt-3 border-t border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={transferOp}
                            onChange={(e) =>
                              setTransferOp(
                                e.target.value as
                                  | 'WAREHOUSE_TO_ON_HAND'
                                  | 'ON_HAND_RETURN_WAREHOUSE'
                                  | 'SUPPLIER_INTAKE_WAREHOUSE'
                              )
                            }
                            className="min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-semibold text-[#0F172A]"
                          >
                            <option value="WAREHOUSE_TO_ON_HAND">
                              Warehouse → Rep Items on Hand
                            </option>
                            <option value="ON_HAND_RETURN_WAREHOUSE">
                              Rep Return → Central Warehouse
                            </option>
                            <option value="SUPPLIER_INTAKE_WAREHOUSE">
                              Quick Warehouse Stock Adjustment (+)
                            </option>
                          </select>
                          <input
                            type="number"
                            min={1}
                            value={transferQty}
                            onChange={(e) =>
                              setTransferQty(Math.max(1, Number(e.target.value) || 1))
                            }
                            className="w-24 min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold text-[#0F172A]"
                          />
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveTransferSku(null)}
                            className="min-h-11 px-3 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyAction === 'transfer-stock'}
                            onClick={async () => {
                              await onTransferInventory({
                                sku: prod.sku,
                                operation: transferOp,
                                unitQty: transferQty,
                                dispatchMode: 'IMMEDIATE'
                              });
                              setActiveTransferSku(null);
                            }}
                            className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer disabled:opacity-50"
                          >
                            Confirm Transfer
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: PURCHASE INTAKE (AI RECEIPT / PDF + QUARANTINE) */}
      {activeSubTab === 'purchase-intake' && (
        <AdminPurchaseIntakeTab
          data={data}
          currency={currency}
          offlineMode={offlineMode}
          onDataUpdated={onDataUpdated}
          onError={onShowToast}
          onOpenBatchPhotoMatcher={() => setIsBatchMatcherOpen(true)}
        />
      )}

      {/* TAB 5: ACCOUNTS & QUICKBOOKS ERP */}
      {activeSubTab === 'accounts-erp' && (
        <div className="space-y-4">
          <div className="bezel-outer">
            <div className="bezel-inner p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                  ACCOUNTS &amp; ACCOUNTING LEDGER
                </span>
                <h1 className="font-display font-extrabold text-xl text-[#0F172A]">
                  Accounts &amp; QuickBooks
                </h1>
              </div>

              <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1 border border-[#E2E8F0] self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setAccountsSection('CREDIT')}
                  className={`min-h-11 px-4 rounded-lg text-xs font-bold cursor-pointer transition ${
                    accountsSection === 'CREDIT'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#475569]'
                  }`}
                >
                  Customer Credit ({data.customers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAccountsSection('QUICKBOOKS')}
                  className={`min-h-11 px-4 rounded-lg text-xs font-bold cursor-pointer transition ${
                    accountsSection === 'QUICKBOOKS'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#475569]'
                  }`}
                >
                  QuickBooks Sync ({data.quickbooksSyncLog.length})
                </button>
              </div>
            </div>
          </div>

          {accountsSection === 'CREDIT' ? (
            <RepCustomersView
              mode="ADMIN"
              data={data}
              selectedCustomerId={selectedCustomerId || data.customers[0]?.id || ''}
              currency={currency}
              busyAction={busyAction}
              onSelectCustomer={(id) => onSelectCustomer?.(id)}
              onStartReorderForCustomer={(cust) => onStartReorderForCustomer?.(cust)}
              onCreateCustomer={onCreateCustomer}
              onPreviewReceipt={onPreviewReceipt}
              onManageCustomerCredit={onManageCustomerCredit}
            />
          ) : (
            <div className="bezel-outer">
              <div className="bezel-inner p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#0F172A]">
                      {data.organization.quickbooksCompanyName || 'QuickBooks Ledger Sync'}
                    </h2>
                    <p className="text-xs text-[#475569]">
                      Idempotent Invoices, Purchase Orders, and Item Valuation sync records.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1 border border-[#E2E8F0]">
                      <button
                        type="button"
                        onClick={() => setQbAdapter('QBO_OAUTH2')}
                        className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                          qbAdapter === 'QBO_OAUTH2'
                            ? 'bg-[#0F523E] text-white'
                            : 'text-[#475569]'
                        }`}
                      >
                        QBO JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => setQbAdapter('QBD_CONDUCTOR')}
                        className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                          qbAdapter === 'QBD_CONDUCTOR'
                            ? 'bg-[#0F523E] text-white'
                            : 'text-[#475569]'
                        }`}
                      >
                        QBXML Desktop
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleExportQbCsv}
                      className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                    >
                      Export CSV
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {data.quickbooksSyncLog.map((entry) => {
                    const isOpen = inspectedSyncId === entry.id;
                    return (
                      <div
                        key={entry.id}
                        className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5 text-xs"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-extrabold text-[#0F523E]">
                                {entry.qbDocNumber}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-white border border-[#CBD5E1] font-mono text-[10px] font-bold text-[#0F172A]">
                                {entry.entityType}
                              </span>
                              <span className="font-bold text-[#0F172A]">{entry.customerName}</span>
                            </div>
                            <div className="font-mono text-[11px] text-[#475569] mt-0.5">
                              Ref: {entry.sourceRef} • {new Date(entry.syncedAt).toLocaleString()} •{' '}
                              {entry.latencyMs}ms
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5">
                            <span className="font-mono font-extrabold text-sm text-[#0F172A]">
                              {formatCurrency(entry.amountBaseTtd, currency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setInspectedSyncId(isOpen ? null : entry.id)}
                              className="min-h-10 px-3 rounded-lg text-xs font-bold bevel-slate cursor-pointer"
                            >
                              {isOpen ? 'Hide Payload' : 'Payload'}
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <pre className="p-3 rounded-xl bg-[#0F172A] text-[#F8FAFC] font-mono text-[11px] overflow-x-auto">
                            {buildQuickBooksPayloadPreview(entry, qbAdapter)}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
