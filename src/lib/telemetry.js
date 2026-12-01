/**
 * MERIDIAN First-Party Multi-Market GA4 & GTM Telemetry Module
 * Supports Trinidad & Tobago (TT/TTD), Guyana (GY/GYD), Eastern Caribbean (EC/XCD), and USD (US/USD).
 * Safely detects structured placeholders (G-MERIDIAN_*) to avoid broken network script tags in local dev.
 */

const MARKET_CONFIG = {
  TTD: {
    market: 'TT',
    ga4Id: import.meta?.env?.VITE_GA4_TT_ID || 'G-MERIDIAN_TT',
    gtmId: import.meta?.env?.VITE_GTM_TT_ID || 'GTM-MERIDIANTT'
  },
  GYD: {
    market: 'GY',
    ga4Id: import.meta?.env?.VITE_GA4_GY_ID || 'G-MERIDIAN_GY',
    gtmId: import.meta?.env?.VITE_GTM_GY_ID || 'GTM-MERIDIANGY'
  },
  XCD: {
    market: 'EC',
    ga4Id: import.meta?.env?.VITE_GA4_EC_ID || 'G-MERIDIAN_EC',
    gtmId: import.meta?.env?.VITE_GTM_EC_ID || 'GTM-MERIDIANEC'
  },
  USD: {
    market: 'US',
    ga4Id: import.meta?.env?.VITE_GA4_US_ID || 'G-MERIDIAN_US',
    gtmId: import.meta?.env?.VITE_GTM_US_ID || 'GTM-MERIDIANUS'
  }
};

const MARKET_TO_CURRENCY = {
  TT: 'TTD',
  GY: 'GYD',
  EC: 'XCD',
  US: 'USD'
};

let activeCurrency = 'TTD';
let initialPageViewTracked = false;

function normalizeCurrencyCode(code) {
  const upper = String(code || 'TTD').trim().toUpperCase();
  if (MARKET_CONFIG[upper]) return upper;
  if (MARKET_TO_CURRENCY[upper]) return MARKET_TO_CURRENCY[upper];
  return 'TTD';
}

function isPlaceholderId(id) {
  if (!id) return true;
  return id.includes('MERIDIAN') || id.includes('PLACEHOLDER') || id.includes('<');
}

function roundMajor(value) {
  const num = Number(value) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function initTelemetry(initialCurrency = 'TTD') {
  activeCurrency = normalizeCurrencyCode(initialCurrency);
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  window.gtag =
    window.gtag ||
    function gtag() {
      window.dataLayer.push(arguments);
    };

  const cfg = MARKET_CONFIG[activeCurrency] || MARKET_CONFIG.TTD;
  if (!isPlaceholderId(cfg.ga4Id) && !document.getElementById('meridian-ga4-script')) {
    const script = document.createElement('script');
    script.id = 'meridian-ga4-script';
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${cfg.ga4Id}`;
    document.head.appendChild(script);
    window.gtag('js', new Date());
    window.gtag('config', cfg.ga4Id, { send_page_view: false });
  }

  if (!initialPageViewTracked) {
    initialPageViewTracked = true;
    trackEvent('page_view', {
      page_title: document.title,
      currency: activeCurrency
    });
  }
}

export function setTelemetryCurrency(currencyCode) {
  const normalized = normalizeCurrencyCode(currencyCode);
  if (normalized === activeCurrency) return;
  activeCurrency = normalized;
  trackEvent('market_currency_switched', { currency: normalized });
}

export function trackEvent(eventName, params = {}) {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];

  const cfg = MARKET_CONFIG[activeCurrency] || MARKET_CONFIG.TTD;
  const payload = {
    event: eventName,
    market: cfg.market,
    currency: activeCurrency,
    timestamp_iso: new Date().toISOString(),
    ...params
  };

  window.dataLayer.push(payload);

  if (import.meta?.env?.DEV) {
    console.debug(`[TELEMETRY // ${cfg.market} (${activeCurrency})] ${eventName}`, payload);
  }

  const collectEndpoint = import.meta?.env?.VITE_COLLECT_ENDPOINT;
  if (collectEndpoint && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      navigator.sendBeacon(collectEndpoint, JSON.stringify(payload));
    } catch {
      // ignore beacon errors
    }
  }
}

export function trackBentoCardClick(cardId, cardTitle, conversionFlow) {
  trackEvent('bento_card_click', {
    card_id: cardId,
    card_title: cardTitle,
    conversion_flow: conversionFlow
  });
}

export function trackMatrixAdd(familyId, variantCount, estimatedTotalTtd) {
  trackEvent('bulk_matrix_committed', {
    card_id: familyId,
    variant_count: variantCount,
    estimated_total: roundMajor(estimatedTotalTtd)
  });
}

export function trackGemmaDisambiguation(rawQuery, selectedSku, candidateCount) {
  trackEvent('gemma_disambiguation_resolved', {
    raw_query: rawQuery,
    selected_sku: selectedSku,
    candidate_count: candidateCount
  });
}

export function trackSplitOrderSubmitted(orderIdOrPayload, wf1TotalTtd = 0, wf2TotalTtd = 0, isOffline = false, paymentTender = '') {
  if (orderIdOrPayload && typeof orderIdOrPayload === 'object') {
    const p = orderIdOrPayload;
    const wf1 = roundMajor(p.wf1TotalTtd ?? p.wf1OnHandTotal ?? 0);
    const wf2 = roundMajor(p.wf2TotalTtd ?? p.wf2QuoteTotal ?? 0);
    trackEvent('split_order_submitted', {
      booking_id: p.orderId || p.bookingId || 'SPLIT_ORDER',
      wf1_on_hand_total: wf1,
      wf2_quote_total: wf2,
      estimated_total: roundMajor(wf1 + wf2),
      payment_tender: p.paymentTender || p.paymentMethod || 'NONE',
      offline_queued: Boolean(p.isOffline ?? p.offlineQueued)
    });
    return;
  }

  const wf1 = roundMajor(wf1TotalTtd);
  const wf2 = roundMajor(wf2TotalTtd);
  trackEvent('split_order_submitted', {
    booking_id: orderIdOrPayload,
    wf1_on_hand_total: wf1,
    wf2_quote_total: wf2,
    estimated_total: roundMajor(wf1 + wf2),
    payment_tender: paymentTender || (wf1 > 0 ? 'CASH_ON_DELIVERY' : 'WAREHOUSE_QUOTE'),
    offline_queued: Boolean(isOffline)
  });
}

export function trackAdminQuoteApproved(quoteIdOrPayload, qbAdapterMode = 'QBO_OAUTH2', totalTtd = 0, settlementTerms = 'NET_TERMS') {
  if (quoteIdOrPayload && typeof quoteIdOrPayload === 'object') {
    const p = quoteIdOrPayload;
    trackEvent('admin_quote_approved_to_po', {
      booking_id: p.quoteId || p.bookingId,
      qb_adapter: p.qbAdapterMode || 'QBO_OAUTH2',
      settlement_terms: p.settlementTerms || 'NET_TERMS',
      estimated_total: roundMajor(p.totalTtd ?? p.estimatedTotal ?? 0)
    });
    return;
  }

  trackEvent('admin_quote_approved_to_po', {
    booking_id: quoteIdOrPayload,
    qb_adapter: qbAdapterMode,
    settlement_terms: settlementTerms,
    estimated_total: roundMajor(totalTtd)
  });
}

export function trackPurchaseIntakeParse({ intakeSource = 'GEMINI_VISION', lineCount = 0, damagedUnits = 0, estimatedTotal = 0 } = {}) {
  trackEvent('purchase_intake_parsed', {
    intake_source: intakeSource,
    line_count: Number(lineCount) || 0,
    damaged_units: Number(damagedUnits) || 0,
    estimated_total: roundMajor(estimatedTotal)
  });
}

export function trackQuarantineResolution({ sku = '', quarantineAction = 'RESTORE_SELLABLE', qtyUnits = 0, estimatedTotal = 0 } = {}) {
  trackEvent('quarantine_resolved', {
    card_id: sku,
    quarantine_action: quarantineAction,
    damaged_units: Number(qtyUnits) || 0,
    estimated_total: roundMajor(estimatedTotal)
  });
}

export function trackBatchPhotoMatch({ matchedBy = 'HYBRID', matchedPhotosCount = 0, totalPhotosCount = 0 } = {}) {
  trackEvent('batch_photo_match_committed', {
    matched_by: matchedBy,
    matched_photos_count: Number(matchedPhotosCount) || 0,
    total_photos_count: Number(totalPhotosCount) || 0
  });
}
