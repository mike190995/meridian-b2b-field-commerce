import React, { useEffect, useMemo, useState } from 'react';
import {
  CartLineItem,
  CurrencyCode,
  CustomerAccount,
  ProductItem
} from '../types';
import {
  formatCurrency,
  getCustomerTierBadgeLabel,
  getDiscountedPriceTtd
} from '../domain/currency-uom.js';
import { resolveMediaUrl } from '../lib/media-config.js';
import { trackEvent } from '../lib/telemetry.js';
import { useModalBackHandler } from '../hooks/useConnectivityAndIme';

interface RepCatalogViewProps {
  products: ProductItem[];
  activeCustomer?: CustomerAccount;
  currency: CurrencyCode;
  clientPrivacyMode: boolean;
  focusedSku: string;
  onSelectFocusedSku: (sku: string) => void;
  onAddLinesToCart: (lines: CartLineItem[], toastMsg: string) => void;
  onLoadSuggestedReorder: () => void;
}

const COLOR_SWATCH_HEX: Record<string, string> = {
  'Arctic White': '#F4F4F0',
  'Matte Slate': '#475569',
  'Safety Cobalt': '#1D4ED8',
  'Obsidian Black': '#18181B',
  'Brushed Steel': '#94A3B8',
  'Charcoal': '#334155',
  'Hi-Vis Lime': '#65A30D',
  'Schedule 40 White': '#F8FAFC',
  'Industrial Grey': '#64748B',
  'Anodized Gunmetal': '#3F3F46',
  'Architectural Bronze': '#78350F',
  'Crimson Red / Black': '#B91C1C',
  'Desert Tan': '#D6C7B2',
  'DIN Grey': '#CBD5E1',
  'PTFE White / Yellow Spool': '#EAB308'
};

export function RepCatalogView({
  products,
  activeCustomer,
  currency,
  clientPrivacyMode,
  focusedSku,
  onSelectFocusedSku,
  onAddLinesToCart,
  onLoadSuggestedReorder
}: RepCatalogViewProps) {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'FEATURED' | 'PRICE_ASC' | 'STOCK_DESC'>('FEATURED');

  // Slide-Over Multi-Color Bulk Variant Matrix Drawer State
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  useModalBackHandler(drawerOpen, () => setDrawerOpen(false));
  const [matrixHoldForCustomer, setMatrixHoldForCustomer] = useState<boolean>(false);
  const [matrixQuantities, setMatrixQuantities] = useState<
    Record<string, { unitQty: number; caseQty: number }>
  >({});

  const focusedProduct: ProductItem | undefined = useMemo(() => {
    return products.find((p) => p.sku === focusedSku) || products[0];
  }, [products, focusedSku]);

  useEffect(() => {
    if (!focusedProduct) return;
    const initial: Record<string, { unitQty: number; caseQty: number }> = {};
    focusedProduct.colors.forEach((color, idx) => {
      initial[color] = idx === 0 ? { unitQty: 0, caseQty: 1 } : { unitQty: 0, caseQty: 0 };
    });
    setMatrixQuantities(initial);
  }, [focusedProduct?.sku]);

  const categories = useMemo(() => {
    const set = new Set<string>(['ALL']);
    products.forEach((p) => set.add(p.category));
    return Array.from(set);
  }, [products]);

  function getTotalProductStock(prod: ProductItem): number {
    const onHand = Number(prod.onHandStockUnits ?? prod.vanStockUnits ?? 0);
    const availWhse = Math.max(
      0,
      Number(prod.warehouseStockUnits ?? 0) - Number(prod.reservedWarehouseUnits ?? 0)
    );
    return onHand + availWhse;
  }

  const filteredProducts = useMemo(() => {
    const list = products.filter((p) => {
      const matchesCategory = selectedCategory === 'ALL' || p.category === selectedCategory;
      if (!matchesCategory) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        p.sku.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.specs.toLowerCase().includes(q) ||
        (p.keywords || []).some((k) => k.toLowerCase().includes(q))
      );
    });

    if (sortBy === 'PRICE_ASC') {
      return [...list].sort((a, b) => a.unitPriceTtd - b.unitPriceTtd);
    }
    if (sortBy === 'STOCK_DESC') {
      return [...list].sort((a, b) => getTotalProductStock(b) - getTotalProductStock(a));
    }
    return list;
  }, [products, selectedCategory, searchQuery, sortBy]);

  const tierCode = activeCustomer?.tier || activeCustomer?.priceTier || 'STANDARD';
  const tierBadge = getCustomerTierBadgeLabel(tierCode);

  function openMatrixDrawerForProduct(prod: ProductItem, preferredColor?: string) {
    onSelectFocusedSku(prod.sku);
    if (preferredColor) {
      const nextQuantities: Record<string, { unitQty: number; caseQty: number }> = {};
      prod.colors.forEach((c) => {
        nextQuantities[c] =
          c === preferredColor ? { unitQty: 0, caseQty: 1 } : { unitQty: 0, caseQty: 0 };
      });
      setMatrixQuantities(nextQuantities);
    }
    setDrawerOpen(true);
  }

  function updateColorMatrixQty(
    color: string,
    field: 'unitQty' | 'caseQty',
    delta: number
  ) {
    setMatrixQuantities((prev) => {
      const current = prev[color] || { unitQty: 0, caseQty: 0 };
      const nextVal = Math.max(0, current[field] + delta);
      return {
        ...prev,
        [color]: {
          ...current,
          [field]: nextVal
        }
      };
    });
  }

  const matrixSummary = useMemo(() => {
    if (!focusedProduct) {
      return {
        totalUnits: 0,
        totalPriceTtd: 0
      };
    }
    const discountedUnitTtd = getDiscountedPriceTtd(focusedProduct.unitPriceTtd, tierCode);
    const discountedCaseTtd = getDiscountedPriceTtd(focusedProduct.casePriceTtd, tierCode);

    let totalUnits = 0;
    let totalPriceTtd = 0;

    for (const color of focusedProduct.colors) {
      const row = matrixQuantities[color] || { unitQty: 0, caseQty: 0 };
      totalUnits += row.unitQty + row.caseQty * focusedProduct.casePackQty;
      totalPriceTtd += row.unitQty * discountedUnitTtd + row.caseQty * discountedCaseTtd;
    }

    return {
      totalUnits,
      totalPriceTtd: Number(totalPriceTtd.toFixed(2))
    };
  }, [focusedProduct, matrixQuantities, tierCode]);

  function handleCommitMatrixToCart(prod: ProductItem) {
    const newItems: CartLineItem[] = [];
    const discountedUnitTtd = getDiscountedPriceTtd(prod.unitPriceTtd, tierCode);
    const discountedCaseTtd = getDiscountedPriceTtd(prod.casePriceTtd, tierCode);
    let remainingOnHand = Number(prod.onHandStockUnits ?? prod.vanStockUnits ?? 0);

    for (const color of prod.colors) {
      const row = matrixQuantities[color] || { unitQty: 0, caseQty: 0 };

      if (row.unitQty > 0) {
        const canFulfillOnHand = !matrixHoldForCustomer && row.unitQty <= remainingOnHand;
        if (canFulfillOnHand) {
          remainingOnHand -= row.unitQty;
        }
        newItems.push({
          id: `cart-${Date.now()}-${color.replace(/\s+/g, '')}-u`,
          sku: prod.sku,
          title: prod.title,
          image: prod.image,
          color,
          uom: 'UNIT',
          qty: row.unitQty,
          casePackQty: prod.casePackQty,
          unitPriceBaseTtd: discountedUnitTtd,
          holdForCustomer: matrixHoldForCustomer,
          requestedWorkflow: canFulfillOnHand
            ? 'WF1_ON_HAND_IMMEDIATE'
            : 'WF2_WAREHOUSE_QUOTE'
        });
      }

      if (row.caseQty > 0) {
        const equivUnits = row.caseQty * prod.casePackQty;
        const canFulfillOnHand = !matrixHoldForCustomer && equivUnits <= remainingOnHand;
        if (canFulfillOnHand) {
          remainingOnHand -= equivUnits;
        }
        newItems.push({
          id: `cart-${Date.now()}-${color.replace(/\s+/g, '')}-c`,
          sku: prod.sku,
          title: prod.title,
          image: prod.image,
          color,
          uom: 'CASE',
          qty: row.caseQty,
          casePackQty: prod.casePackQty,
          unitPriceBaseTtd: discountedCaseTtd,
          holdForCustomer: matrixHoldForCustomer,
          requestedWorkflow: canFulfillOnHand
            ? 'WF1_ON_HAND_IMMEDIATE'
            : 'WF2_WAREHOUSE_QUOTE'
        });
      }
    }

    if (newItems.length === 0) {
      onAddLinesToCart([], 'Set at least 1 Unit or 1 Case across any finish first.');
      return;
    }

    trackEvent('bento_card_click', {
      card_id: prod.sku,
      service: 'bulk_variant_matrix_add',
      conversion_flow: 'FLOW_C_SCOPER'
    });

    setDrawerOpen(false);
    onAddLinesToCart(
      newItems,
      `Added ${newItems.length} variant line(s) of ${prod.sku} (${matrixSummary.totalUnits} total units) to Order.`
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Compact Smart Reorder Callout */}
      {activeCustomer?.reorderPrediction && (
        <div className="bezel-outer">
          <div className="bezel-inner p-3 bg-[#ECFDF5]/65 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-[#0F523E] text-white font-mono text-[10px] font-extrabold shrink-0 whitespace-nowrap">
                  SMART REORDER
                </span>
                <span className="font-mono text-[11px] font-bold text-[#065F46] whitespace-nowrap">
                  {activeCustomer.reorderPrediction.daysOverdue}d since restock
                </span>
              </div>
              <p className="text-xs text-[#0F172A] leading-snug">
                <span className="font-semibold">{activeCustomer.name.split(' (')[0]}:</span>{' '}
                <span className="text-[#475569]">{activeCustomer.reorderPrediction.summary}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onLoadSuggestedReorder}
              className="w-full sm:w-auto min-h-11 px-3.5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer shrink-0 whitespace-nowrap"
            >
              Pre-Load Reorder
            </button>
          </div>
        </div>
      )}

      {/* Compact Single-Row Search + Sort & Horizontal Category Strip */}
      <div className="bezel-outer">
        <div className="bezel-inner p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search SKU, product, or spec..."
              className="flex-1 min-w-0 min-h-10 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#0F523E]"
            />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Sort products"
              className="min-h-10 px-2.5 pr-7 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-bold text-[#0F172A] cursor-pointer shrink-0"
            >
              <option value="FEATURED">Featured</option>
              <option value="STOCK_DESC">Top Stock</option>
              <option value="PRICE_ASC">Low Price</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-9 px-3 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-all ${
                  selectedCategory === cat
                    ? 'bg-[#0F523E] text-white shadow-2xs'
                    : 'bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* =====================================================================
          EDITORIAL HORIZONTAL SPLIT CARDS (2-Column Trade Layout)
          ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {filteredProducts.map((prod) => {
          const totalStock = getTotalProductStock(prod);
          const discountedUnit = getDiscountedPriceTtd(prod.unitPriceTtd, tierCode);
          const discountedCase = getDiscountedPriceTtd(prod.casePriceTtd, tierCode);
          const hasDiscount = discountedUnit < prod.unitPriceTtd;

          return (
            <div
              key={prod.sku}
              onClick={() => openMatrixDrawerForProduct(prod)}
              className="group bezel-outer cursor-pointer transition-all duration-200 hover:border-[#0F523E]/40"
            >
              <div className="bezel-inner overflow-hidden grid grid-cols-1 sm:grid-cols-12 h-full">
                {/* Left 5 Cols: Studio Photo */}
                <div className="sm:col-span-5 relative h-32 sm:h-auto sm:min-h-[210px] bg-[#F1F5F9] overflow-hidden border-b sm:border-b-0 sm:border-r border-[#E2E8F0]">
                  <img
                    src={resolveMediaUrl(prod.image)}
                    alt={prod.title}
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallbackApplied) {
                        img.dataset.fallbackApplied = '1';
                        img.src = '/assets/products/prod_fan_10w.webp';
                      }
                    }}
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-white/95 backdrop-blur-md font-mono text-[11px] font-extrabold text-[#0F172A] border border-[#CBD5E1] shadow-2xs">
                    {prod.sku}
                  </span>
                  <span className="absolute bottom-2 left-2.5 px-2 py-0.5 rounded bg-slate-900/75 backdrop-blur-xs text-white font-mono text-[10px]">
                    {prod.dimensions.split('•')[0]} • {prod.weightKg}
                  </span>
                </div>

                {/* Right 7 Cols: Spacious Editorial Hierarchy */}
                <div className="sm:col-span-7 p-3.5 sm:p-5 flex flex-col justify-between space-y-2.5 sm:space-y-3.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-[#0F523E] font-bold">
                        {prod.category}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#065F46] border border-[#10B981]/30 font-mono text-[11px] font-extrabold flex items-center gap-1.5 whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#0F523E]" />
                        <span>{totalStock} in stock</span>
                      </span>
                    </div>

                    <h3 className="font-display font-extrabold text-sm sm:text-base text-[#0F172A] leading-snug">
                      {prod.title}
                    </h3>
                    <p className="text-xs text-[#475569] line-clamp-1 sm:line-clamp-2 leading-relaxed">
                      {prod.specs}
                    </p>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {prod.colors.map((c, colorIdx) => (
                        <button
                          key={c}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openMatrixDrawerForProduct(prod, c);
                          }}
                          title={`Configure ${c}`}
                          className={`min-h-7 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] transition-colors cursor-pointer ${
                            colorIdx === 0
                              ? 'bg-[#ECFDF5] border border-[#0F523E] font-bold text-[#0F523E]'
                              : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] font-semibold text-[#0F172A]'
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0"
                            style={{ backgroundColor: COLOR_SWATCH_HEX[c] || '#94A3B8' }}
                          />
                          <span>{c}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2.5 sm:pt-3.5 border-t border-[#E2E8F0] flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                        <span className="font-mono font-extrabold text-sm sm:text-base text-[#0F172A] tabular-nums">
                          {formatCurrency(discountedUnit, currency)}
                        </span>
                        <span className="text-[11px] font-mono text-[#475569]">/ unit</span>
                        {hasDiscount && (
                          <span className="font-mono text-[10px] line-through text-[#64748B] tabular-nums">
                            {formatCurrency(prod.unitPriceTtd, currency)}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-[#0F523E] font-bold whitespace-nowrap tabular-nums">
                        Case ({prod.casePackQty}): {formatCurrency(discountedCase, currency)}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openMatrixDrawerForProduct(prod);
                      }}
                      className="min-h-11 px-3.5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      + Add to Order
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* =====================================================================
          SLIDE-OVER MULTI-COLOR BULK VARIANT MATRIX DRAWER
          ===================================================================== */}
      {drawerOpen && focusedProduct && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex justify-end transition-opacity"
          onClick={() => setDrawerOpen(false)}
        >
          <aside
            className="w-full max-w-md bg-[#F8FAFC] h-full border-l border-[#E2E8F0] shadow-2xl flex flex-col justify-between overflow-y-auto px-5 sm:px-6"
            style={{
              paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
              paddingBottom: 'calc(var(--meridian-safe-bottom) + 1.25rem)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-5">
              {/* Drawer Header */}
              <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#0F523E] font-extrabold">
                    MULTI-FINISH VARIANT MATRIX
                  </span>
                  <h3 className="font-display font-extrabold text-lg text-[#0F172A] mt-0.5">
                    {focusedProduct.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="w-11 h-11 rounded-xl bevel-slate font-mono text-sm font-bold cursor-pointer shrink-0 flex items-center justify-center"
                  aria-label="Close variant matrix"
                >
                  ✕
                </button>
              </div>

              {/* Product Hero Image Showcase */}
              <div className="space-y-3">
                <div className="relative w-full h-64 sm:h-72 rounded-3xl overflow-hidden bg-white border border-[#CBD5E1] shadow-md group">
                  <img
                    src={resolveMediaUrl(focusedProduct.image)}
                    alt={focusedProduct.title}
                    className="w-full h-full object-cover object-center transition-transform duration-500 group-hover:scale-105"
                  />
                  {/* Subtle dark gradient overlay for crystal-clear badge contrast */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/30 pointer-events-none" />

                  {/* Top Bar Badges */}
                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
                    <span className="px-3 py-1 rounded-xl bg-slate-900/90 backdrop-blur-md border border-white/20 font-mono text-xs font-black text-white shadow-sm">
                      {focusedProduct.sku}
                    </span>
                    <span className="px-3 py-1 rounded-xl bg-[#0F523E]/90 backdrop-blur-md border border-emerald-400/40 font-mono text-xs font-bold text-[#ECFDF5] shadow-sm flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
                      {getTotalProductStock(focusedProduct)} in stock
                    </span>
                  </div>

                  {/* Bottom Bar Info Overlay */}
                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 text-white text-xs font-mono pointer-events-none">
                    <span className="px-2.5 py-1 rounded-lg bg-black/60 backdrop-blur-md text-[11px] font-medium">
                      {focusedProduct.dimensions} • {focusedProduct.weightKg}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-black/60 backdrop-blur-md text-[11px] font-bold text-emerald-300">
                      Pack of {focusedProduct.casePackQty}
                    </span>
                  </div>
                </div>

                {/* Pricing & Commercial Terms Card */}
                {!clientPrivacyMode && (
                  <div className="p-3.5 rounded-2xl bg-white border border-[#E2E8F0] shadow-xs flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono font-bold uppercase text-[#475569]">
                          Tier Pricing
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] border border-[#10B981]/30 text-[#065F46] font-mono text-[10px] font-bold">
                          {tierBadge}
                        </span>
                      </div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="font-mono text-base font-extrabold text-[#0F172A]">
                          {formatCurrency(
                            getDiscountedPriceTtd(focusedProduct.unitPriceTtd, tierCode),
                            currency
                          )}
                          <span className="text-[10px] font-normal text-[#475569]"> / unit</span>
                        </span>
                        <span className="font-mono text-xs text-[#0F523E] font-bold">
                          {formatCurrency(
                            getDiscountedPriceTtd(
                              focusedProduct.casePriceTtd / focusedProduct.casePackQty,
                              tierCode
                            ) * focusedProduct.casePackQty,
                            currency
                          )}
                          <span className="text-[10px] font-normal text-[#475569]"> / case</span>
                        </span>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="inline-block px-2.5 py-1 rounded-xl bg-[#ECFDF5] border border-[#0F523E]/20 font-mono text-[11px] font-extrabold text-[#0F523E]">
                        Save{' '}
                        {Math.round(
                          ((focusedProduct.unitPriceTtd * focusedProduct.casePackQty -
                            focusedProduct.casePriceTtd) /
                            (focusedProduct.unitPriceTtd * focusedProduct.casePackQty)) *
                            100
                        )}
                        % in Cases
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Simultaneous Multi-Color Variant Steppers */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#0F172A]">
                    Select Quantities Across Finishes:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const cleared: Record<string, { unitQty: number; caseQty: number }> = {};
                      focusedProduct.colors.forEach((c) => {
                        cleared[c] = { unitQty: 0, caseQty: 0 };
                      });
                      setMatrixQuantities(cleared);
                    }}
                    className="min-h-9 px-2 text-[11px] font-mono text-[#B45309] hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>

                {focusedProduct.colors.map((color) => {
                  const row = matrixQuantities[color] || { unitQty: 0, caseQty: 0 };
                  const rowTotalUnits =
                    row.unitQty + row.caseQty * focusedProduct.casePackQty;
                  return (
                    <div
                      key={color}
                      className={`p-3.5 rounded-2xl border transition-all space-y-2.5 ${
                        rowTotalUnits > 0
                          ? 'bg-[#ECFDF5]/65 border-[#0F523E]/40'
                          : 'bg-white border-[#E2E8F0]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/20"
                            style={{ backgroundColor: COLOR_SWATCH_HEX[color] || '#94A3B8' }}
                          />
                          <span className="font-display font-extrabold text-xs text-[#0F172A]">
                            {color}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] font-bold text-[#0F523E]">
                          {rowTotalUnits > 0 ? `${rowTotalUnits} units` : '0 units'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {/* Loose Units Stepper */}
                        <div className="bg-[#F8FAFC] rounded-xl p-2 border border-[#CBD5E1] flex items-center justify-between">
                          <div>
                            <div className="text-[10px] font-mono uppercase text-[#475569] font-bold">
                              UNIT
                            </div>
                            <div className="font-mono text-[11px] font-bold text-[#0F172A]">
                              {formatCurrency(
                                getDiscountedPriceTtd(focusedProduct.unitPriceTtd, tierCode),
                                currency
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateColorMatrixQty(color, 'unitQty', -1)}
                              className="w-9 h-9 rounded-lg bevel-slate font-mono font-extrabold text-xs cursor-pointer"
                            >
                              -
                            </button>
                            <span className="w-6 text-center font-mono font-extrabold text-xs text-[#0F172A]">
                              {row.unitQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateColorMatrixQty(color, 'unitQty', 1)}
                              className="w-9 h-9 rounded-lg bevel-emerald font-mono font-extrabold text-xs cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {/* Master Case Stepper */}
                        <div className="bg-[#F8FAFC] rounded-xl p-2 border border-[#CBD5E1] flex items-center justify-between">
                          <div>
                            <div className="text-[10px] font-mono uppercase text-[#0F523E] font-bold">
                              CASE ({focusedProduct.casePackQty}u)
                            </div>
                            <div className="font-mono text-[11px] font-bold text-[#0F523E]">
                              {formatCurrency(
                                getDiscountedPriceTtd(focusedProduct.casePriceTtd, tierCode),
                                currency
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateColorMatrixQty(color, 'caseQty', -1)}
                              className="w-9 h-9 rounded-lg bevel-slate font-mono font-extrabold text-xs cursor-pointer"
                            >
                              -
                            </button>
                            <span className="w-6 text-center font-mono font-extrabold text-xs text-[#0F523E]">
                              {row.caseQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateColorMatrixQty(color, 'caseQty', 1)}
                              className="w-9 h-9 rounded-lg bevel-emerald font-mono font-extrabold text-xs cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Schedule Warehouse Delivery Checkbox */}
              <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={matrixHoldForCustomer}
                  onChange={(e) => setMatrixHoldForCustomer(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#0F523E]"
                />
                <span className="text-xs text-[#78350F] leading-snug">
                  <strong>Schedule Warehouse Delivery (Quote):</strong> Route these lines to
                  Central Warehouse approval instead of immediate hand-stock.
                </span>
              </label>
            </div>

            {/* Sticky Drawer Footer CTA */}
            <div className="pt-4 mt-6 border-t border-[#E2E8F0] space-y-3">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-[#475569]">
                  Configured Total ({matrixSummary.totalUnits} units)
                </span>
                <span className="text-lg font-extrabold text-[#0F172A]">
                  {formatCurrency(matrixSummary.totalPriceTtd, currency)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => handleCommitMatrixToCart(focusedProduct)}
                className="w-full min-h-12 py-3 px-5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer flex items-center justify-center gap-2 shadow-sm"
              >
                <span>Add Configured Quantities to Order</span>
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
