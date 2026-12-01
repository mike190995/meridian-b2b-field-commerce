import React, { useMemo, useState } from 'react';
import {
  CurrencyCode,
  MeridianBootstrapData,
  ProductItem,
  StockTransferRequest
} from '../types';
import { formatCurrency } from '../domain/currency-uom.js';
import { resolveMediaUrl } from '../lib/media-config.js';

interface RepOnHandViewProps {
  data: MeridianBootstrapData;
  currency: CurrencyCode;
  clientPrivacyMode: boolean;
  busyAction: string | null;
  onQuickAddProduct: (prod: ProductItem) => void;
  onReceiveInTransit: (transferId: string, sku: string) => Promise<void>;
  onRequestRestock: (sku: string, unitQty: number, notes: string) => Promise<void>;
  onSubmitCycleCount: (sku: string, actualOnHandUnits: number, notes: string) => Promise<void>;
}

export const RepOnHandView: React.FC<RepOnHandViewProps> = ({
  data,
  currency,
  clientPrivacyMode,
  busyAction,
  onQuickAddProduct,
  onReceiveInTransit,
  onRequestRestock,
  onSubmitCycleCount
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'AVAILABLE_ON_HAND' | 'LOW_STOCK'>('ALL');
  const [activePopover, setActivePopover] = useState<{
    sku: string;
    mode: 'RESTOCK' | 'CYCLE_COUNT';
  } | null>(null);
  const [restockQty, setRestockQty] = useState<number>(12);
  const [restockNote, setRestockNote] = useState<string>('');
  const [cycleCountValue, setCycleCountValue] = useState<number>(0);
  const [cycleCountNote, setCycleCountNote] = useState<string>('Routine physical count reconciliation');

  const inTransitTransfers: StockTransferRequest[] = useMemo(() => {
    return (data.stockTransfers || []).filter((t) => t.status === 'IN_TRANSIT_TO_REP');
  }, [data.stockTransfers]);

  const requestedTransfers: StockTransferRequest[] = useMemo(() => {
    return (data.stockTransfers || []).filter((t) => t.status === 'REQUESTED_BY_REP');
  }, [data.stockTransfers]);

  const kpis = useMemo(() => {
    let totalSkusOnHand = 0;
    let totalUnitsOnHand = 0;
    let totalRetailValueTtd = 0;
    let lowStockCount = 0;

    for (const p of data.products) {
      const oh = p.onHandStockUnits ?? p.vanStockUnits ?? 0;
      const reorderPoint = p.reorderPointUnits ?? 15;
      if (oh > 0) totalSkusOnHand += 1;
      totalUnitsOnHand += oh;
      totalRetailValueTtd += oh * p.unitPriceTtd;
      if (oh <= reorderPoint) lowStockCount += 1;
    }

    return {
      totalSkusOnHand,
      totalUnitsOnHand,
      totalRetailValueTtd,
      lowStockCount
    };
  }, [data.products]);

  const filteredProducts = useMemo(() => {
    return data.products.filter((p) => {
      const oh = p.onHandStockUnits ?? p.vanStockUnits ?? 0;
      const reorderPoint = p.reorderPointUnits ?? 15;

      if (stockFilter === 'AVAILABLE_ON_HAND' && oh <= 0) return false;
      if (stockFilter === 'LOW_STOCK' && oh > reorderPoint) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        p.sku.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [data.products, stockFilter, searchQuery]);

  function openRestockPopover(prod: ProductItem) {
    setRestockQty(prod.casePackQty * 2);
    setRestockNote(`Replenish ${prod.sku} into Sales Rep Items on Hand`);
    setActivePopover({ sku: prod.sku, mode: 'RESTOCK' });
  }

  function openCycleCountPopover(prod: ProductItem) {
    const oh = prod.onHandStockUnits ?? prod.vanStockUnits ?? 0;
    setCycleCountValue(oh);
    setCycleCountNote('Physical shelf / custody verification');
    setActivePopover({ sku: prod.sku, mode: 'CYCLE_COUNT' });
  }

  return (
    <div className="space-y-5">
      {/* Top KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bezel-outer">
          <div className="bezel-inner p-4 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#475569] font-bold">
              Active SKUs on Hand
            </div>
            <div className="font-mono font-extrabold text-xl sm:text-2xl text-[#0F172A]">
              {kpis.totalSkusOnHand} / {data.products.length}
            </div>
            <div className="text-xs text-[#0F523E] font-semibold">
              Immediate hand-stock
            </div>
          </div>
        </div>

        <div className="bezel-outer">
          <div className="bezel-inner p-4 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#475569] font-bold">
              Units on Hand
            </div>
            <div className="font-mono font-extrabold text-xl sm:text-2xl text-[#0F523E]">
              {kpis.totalUnitsOnHand.toLocaleString()}u
            </div>
            <div className="text-xs text-[#475569]">
              Field Rep Custody
            </div>
          </div>
        </div>

        <div className="bezel-outer">
          <div className="bezel-inner p-4 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#475569] font-bold">
              On-Hand Valuation
            </div>
            <div className="font-mono font-extrabold text-xl sm:text-2xl text-[#0F172A] truncate">
              {clientPrivacyMode
                ? '••••••'
                : formatCurrency(kpis.totalRetailValueTtd, currency)}
            </div>
            <div className="text-xs text-[#475569]">
              {clientPrivacyMode ? 'Hidden in Buyer View' : 'Standard list value'}
            </div>
          </div>
        </div>

        <div className="bezel-outer">
          <div className="bezel-inner p-4 space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#B45309] font-bold">
              Low On-Hand
            </div>
            <div className="font-mono font-extrabold text-xl sm:text-2xl text-[#B45309]">
              {kpis.lowStockCount} SKU(s)
            </div>
            <div className="text-xs text-[#475569]">
              Below par threshold
            </div>
          </div>
        </div>
      </div>

      {/* Incoming Warehouse Transfers Handshake Banner (`IN_TRANSIT_TO_REP`) */}
      {inTransitTransfers.length > 0 && (
        <div className="bezel-outer">
          <div className="wf2-card-surface rounded-2xl p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="px-3 py-1 rounded-full bg-[#B45309] text-white font-mono text-xs font-extrabold">
                  INCOMING DISPATCH ({inTransitTransfers.length})
                </span>
                <h3 className="font-display font-extrabold text-base text-[#0F172A]">
                  Confirm Physical Receipt into Items on Hand
                </h3>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {inTransitTransfers.map((trf) => (
                <div
                  key={trf.id}
                  className="rounded-xl bg-white p-4 border border-[#F59E0B]/40 shadow-2xs flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-extrabold text-xs px-2 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] border border-[#F59E0B]/40">
                        {trf.id}
                      </span>
                      <span className="font-mono font-extrabold text-xs text-[#0F172A]">
                        {trf.sku} • +{trf.unitQty} Units
                      </span>
                    </div>
                    <div className="font-display font-bold text-sm text-[#0F172A]">
                      {trf.productTitle}
                    </div>
                    <div className="text-xs text-[#475569]">{trf.notes}</div>
                  </div>

                  <button
                    type="button"
                    disabled={busyAction === `receive-${trf.id}`}
                    onClick={() => onReceiveInTransit(trf.id, trf.sku)}
                    className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer shrink-0"
                  >
                    {busyAction === `receive-${trf.id}`
                      ? 'Confirming...'
                      : `Confirm Receipt (+${trf.unitQty}u)`}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Search, Filter & Pending Restock Requests Bar */}
      <div className="bezel-outer">
        <div className="bezel-inner p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter Items on Hand by SKU, title, or category..."
              className="w-full min-h-11 px-4 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#0F523E]"
            />
          </div>

          <div className="hardware-trough flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setStockFilter('ALL')}
              className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                stockFilter === 'ALL' ? 'bevel-dark' : 'text-[#475569]'
              }`}
            >
              All ({data.products.length})
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('AVAILABLE_ON_HAND')}
              className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                stockFilter === 'AVAILABLE_ON_HAND' ? 'bevel-emerald' : 'text-[#475569]'
              }`}
            >
              On Hand ({kpis.totalSkusOnHand})
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('LOW_STOCK')}
              className={`min-h-10 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                stockFilter === 'LOW_STOCK' ? 'bg-[#B45309] text-white' : 'text-[#475569]'
              }`}
            >
              Low Stock ({kpis.lowStockCount})
            </button>
          </div>

          {requestedTransfers.length > 0 && (
            <span className="px-3 py-1.5 rounded-full bg-[#FFFBEB] text-[#92400E] border border-[#F59E0B]/40 font-mono text-xs font-bold">
              {requestedTransfers.length} Restock Request(s) Pending Dispatch
            </span>
          )}
        </div>
      </div>

      {/* Interactive Items on Hand Inventory Table */}
      <div className="bezel-outer">
        <div className="bezel-inner p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <div>
              <h2 className="font-display font-extrabold text-lg text-[#0F172A]">
                Items on Hand Custody &amp; Reconciliation
              </h2>
              <p className="text-xs text-[#475569]">
                Monitor your physical Items on Hand, request warehouse replenishments, or log cycle-count adjustments.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {filteredProducts.map((prod) => {
              const onHand = prod.onHandStockUnits ?? prod.vanStockUnits ?? 0;
              const whseAvail = prod.warehouseStockUnits - prod.reservedWarehouseUnits;
              const parTarget = Math.max(20, (prod.reorderPointUnits ?? 15) * 2);
              const fillPct = Math.min(100, Math.round((onHand / parTarget) * 100));
              const isLow = onHand <= (prod.reorderPointUnits ?? 15);
              const isPopoverOpen = activePopover?.sku === prod.sku;

              return (
                <div
                  key={prod.sku}
                  className="rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] p-4 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
                    {/* Product Info */}
                    <div className="flex items-center gap-3.5">
                      <img
                        src={resolveMediaUrl(prod.image)}
                        alt={prod.title}
                        className="w-14 h-14 rounded-xl bg-white p-1.5 border border-[#CBD5E1] object-contain shrink-0"
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-extrabold text-xs px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-[#0F172A]">
                            {prod.sku}
                          </span>
                          <span className="font-display font-extrabold text-sm text-[#0F172A]">
                            {prod.title}
                          </span>
                          <span className="text-[11px] font-mono text-[#475569]">
                            ({prod.category} • Case of {prod.casePackQty})
                          </span>
                          {isLow && (
                            <span className="px-2 py-0.5 rounded-full bg-[#FFFBEB] text-[#92400E] border border-[#F59E0B]/40 font-mono text-[10px] font-extrabold">
                              LOW ON HAND (Par ≤ {prod.reorderPointUnits ?? 15}u)
                            </span>
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-4">
                          <div className="w-48">
                            <div className="flex justify-between text-[11px] font-mono mb-1">
                              <span className="font-extrabold text-[#0F523E]">
                                On Hand: {onHand} u
                              </span>
                              <span className="text-[#475569]">
                                ({Math.floor(onHand / prod.casePackQty)}c + {onHand % prod.casePackQty}u)
                              </span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  isLow ? 'bg-[#B45309]' : 'bg-[#0F523E]'
                                }`}
                                style={{ width: `${fillPct}%` }}
                              />
                            </div>
                          </div>

                          <div className="text-xs font-mono text-[#475569]">
                            Warehouse Avail: <strong className="text-[#0F172A]">{whseAvail} u</strong>
                          </div>

                          <div className="text-xs font-mono text-[#475569]">
                            Unit: <strong className="text-[#0F172A]">{formatCurrency(prod.unitPriceTtd, currency)}</strong> • Case:{' '}
                            <strong className="text-[#0F523E]">{formatCurrency(prod.casePriceTtd, currency)}</strong>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action Cluster */}
                    <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
                      <button
                        type="button"
                        onClick={() => openRestockPopover(prod)}
                        className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                      >
                        + Request Restock
                      </button>
                      <button
                        type="button"
                        onClick={() => openCycleCountPopover(prod)}
                        className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                      >
                        Cycle Count
                      </button>
                      <button
                        type="button"
                        onClick={() => onQuickAddProduct(prod)}
                        className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
                      >
                        +1 Case to Order
                      </button>
                    </div>
                  </div>

                  {isPopoverOpen && activePopover?.mode === 'RESTOCK' && (
                    <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-xl">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-mono font-extrabold text-xs text-[#0F523E]">
                          REQUEST WAREHOUSE RESTOCK ({prod.sku}):
                        </span>
                        <div className="flex items-center gap-1.5">
                          <label className="text-xs text-[#475569] font-mono">Units:</label>
                          <input
                            type="number"
                            min={1}
                            max={prod.warehouseStockUnits}
                            value={restockQty}
                            onChange={(e) => setRestockQty(Math.max(1, Number(e.target.value) || 1))}
                            className="w-20 min-h-11 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-xs font-bold text-center text-[#0F172A]"
                          />
                        </div>
                        <input
                          type="text"
                          value={restockNote}
                          onChange={(e) => setRestockNote(e.target.value)}
                          placeholder="Reason / route note..."
                          className="w-64 min-h-11 px-3 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#0F172A]"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActivePopover(null)}
                          className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `restock-${prod.sku}`}
                          onClick={async () => {
                            await onRequestRestock(prod.sku, restockQty, restockNote);
                            setActivePopover(null);
                          }}
                          className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
                        >
                          {busyAction === `restock-${prod.sku}`
                            ? 'Submitting...'
                            : `Submit Request (${restockQty}u)`}
                        </button>
                      </div>
                    </div>
                  )}

                  {isPopoverOpen && activePopover?.mode === 'CYCLE_COUNT' && (
                    <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-xl">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-mono font-extrabold text-xs text-[#B45309]">
                          PHYSICAL CYCLE COUNT ({prod.sku} • Book: {onHand}u):
                        </span>
                        <div className="flex items-center gap-1.5">
                          <label className="text-xs text-[#475569] font-mono">Counted:</label>
                          <input
                            type="number"
                            min={0}
                            max={2000}
                            value={cycleCountValue}
                            onChange={(e) =>
                              setCycleCountValue(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-20 min-h-11 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-xs font-bold text-center text-[#0F172A]"
                          />
                        </div>
                        <input
                          type="text"
                          value={cycleCountNote}
                          onChange={(e) => setCycleCountNote(e.target.value)}
                          placeholder="Audit note..."
                          className="w-64 min-h-11 px-3 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#0F172A]"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActivePopover(null)}
                          className="min-h-11 px-3.5 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `cycle-${prod.sku}`}
                          onClick={async () => {
                            await onSubmitCycleCount(prod.sku, cycleCountValue, cycleCountNote);
                            setActivePopover(null);
                          }}
                          className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
                        >
                          {busyAction === `cycle-${prod.sku}`
                            ? 'Saving...'
                            : `Commit Count (${cycleCountValue}u)`}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
