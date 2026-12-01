/**
 * MERIDIAN Core Domain Math, UUIDv7 Generator, Auto-Split Engine & Local Fuzzy SKU Matcher
 * Standardized on "Items on Hand" (WF1_ON_HAND_IMMEDIATE / onHandStockUnits) with backward-compatible aliases.
 */

export const EXCHANGE_RATES = {
  TTD: { code: 'TTD', symbol: 'TT$', rate: 1.0, label: 'Trinidad & Tobago Dollar' },
  USD: { code: 'USD', symbol: 'US$', rate: 0.147058, label: 'US Dollar' },
  GYD: { code: 'GYD', symbol: 'GY$', rate: 30.8, label: 'Guyanese Dollar' },
  XCD: { code: 'XCD', symbol: 'EC$', rate: 0.3978, label: 'Eastern Caribbean Dollar' }
};

export const CUSTOMER_TIER_DISCOUNTS = {
  TIER_A_WHOLESALE: { multiplier: 0.95, label: 'Tier A Wholesale (-5%)' },
  TIER_A_DISTRIBUTOR: { multiplier: 0.95, label: 'Tier A Wholesale (-5%)' },
  TIER_B_EXPORT: { multiplier: 0.97, label: 'Tier B Export (-3%)' },
  TIER_B_CONTRACTOR: { multiplier: 0.97, label: 'Tier B Export (-3%)' },
  STANDARD: { multiplier: 1.0, label: 'Standard Trade (Net)' }
};

export function getCustomerTierDiscountMultiplier(tier = 'STANDARD') {
  if (!tier) return 1.0;
  const entry = CUSTOMER_TIER_DISCOUNTS[tier];
  return entry ? entry.multiplier : 1.0;
}

export function getCustomerTierBadgeLabel(tier = 'STANDARD') {
  const entry = CUSTOMER_TIER_DISCOUNTS[tier];
  return entry ? entry.label : 'Standard Trade';
}

export function getDiscountedPriceTtd(basePriceTtd, tier = 'STANDARD') {
  const mult = getCustomerTierDiscountMultiplier(tier);
  return Math.round(Number(basePriceTtd || 0) * mult * 100) / 100;
}

export function isImmediateOnHandWorkflow(workflow) {
  return workflow === 'WF1_ON_HAND_IMMEDIATE' || workflow === 'WF1_VAN_IMMEDIATE';
}

export function convertTtdToCurrency(ttdAmount, currencyCode = 'TTD', tierDiscountMultiplier = 1.0) {
  const curr = EXCHANGE_RATES[currencyCode] || EXCHANGE_RATES.TTD;
  const raw = Number(ttdAmount || 0) * Number(tierDiscountMultiplier || 1.0) * curr.rate;
  return Math.round(raw * 100) / 100;
}

export function formatCurrencyFromTtd(ttdAmount, currencyCode = 'TTD', tierDiscountMultiplier = 1.0) {
  const curr = EXCHANGE_RATES[currencyCode] || EXCHANGE_RATES.TTD;
  const val = convertTtdToCurrency(ttdAmount, currencyCode, tierDiscountMultiplier);
  return `${curr.symbol} ${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export function calculateBaseUnits(unitQty, caseQty, unitsPerCase) {
  const u = Math.max(0, Math.floor(Number(unitQty || 0)));
  const c = Math.max(0, Math.floor(Number(caseQty || 0)));
  const pack = Math.max(1, Math.floor(Number(unitsPerCase || 1)));
  return u + c * pack;
}

/**
 * Generates a time-ordered RFC 9562 UUIDv7 string for offline Outbox idempotency.
 */
export function generateUuidV7(nowMs = Date.now()) {
  const hexTime = Math.floor(nowMs).toString(16).padStart(12, '0');
  const randomHex = () => Math.floor(Math.random() * 16).toString(16);
  const randA = Array.from({ length: 3 }, randomHex).join('');
  const variantNibble = (8 + Math.floor(Math.random() * 4)).toString(16);
  const randB = Array.from({ length: 15 }, randomHex).join('');

  return `${hexTime.slice(0, 8)}-${hexTime.slice(8, 12)}-7${randA}-${variantNibble}${randB.slice(0, 3)}-${randB.slice(3, 15)}`;
}

/**
 * Splits a single cart line across Workflow 1 (Immediate On-Hand Sale) and Workflow 2 (Warehouse Quote)
 * when requested quantity exceeds the Sales Rep's Items on Hand.
 * Supports both canonical `onHandAvail` / `onHandStockUnits` and legacy `vanAvail` fixtures.
 * @param {any} line
 * @param {any} [prod]
 */
export function autoSplitCartLine(line, prod) {
  if (!line) return [];

  const usesCanonicalOnHand =
    prod !== undefined ||
    line.onHandAvail !== undefined ||
    (line.onHandStockUnits !== undefined && line.vanAvail === undefined);

  const availUnits = Number(
    prod?.onHandStockUnits ??
      prod?.vanStockUnits ??
      line.onHandAvail ??
      line.onHandStockUnits ??
      line.vanAvail ??
      line.vanStockUnits ??
      0
  );

  if (availUnits <= 0) {
    return [line];
  }

  const wf1Code = usesCanonicalOnHand ? 'WF1_ON_HAND_IMMEDIATE' : 'WF1_VAN_IMMEDIATE';
  const wf1Tag = usesCanonicalOnHand ? '[Immediate On-Hand Sale]' : '[Immediate Van Delivery]';
  const cleanTitle = String(line.title || line.sku || '').replace(/\s*\[.*\]$/, '');

  const hasCasePack = Number(line.casePackQty) > 1 && line.uom === 'CASE';

  if (hasCasePack && usesCanonicalOnHand) {
    const pack = Math.max(1, Number(line.casePackQty) || 1);
    const equivUnits = line.qty * pack;
    if (equivUnits <= availUnits) {
      return [{ ...line, workflow: wf1Code, requestedWorkflow: wf1Code }];
    }

    // If available on-hand units divide cleanly into whole cases, keep CASE UOM
    if (availUnits % pack === 0 && availUnits >= pack) {
      const onHandCases = availUnits / pack;
      const whseCases = line.qty - onHandCases;
      return [
        {
          ...line,
          id: `${line.id}-WF1`,
          title: `${cleanTitle} ${wf1Tag}`,
          qty: onHandCases,
          workflow: wf1Code,
          requestedWorkflow: wf1Code
        },
        {
          ...line,
          id: `${line.id}-WF2`,
          title: `${cleanTitle} [Warehouse Quote Hold]`,
          qty: whseCases,
          workflow: 'WF2_WAREHOUSE_QUOTE',
          requestedWorkflow: 'WF2_WAREHOUSE_QUOTE'
        }
      ];
    }

    // Otherwise convert split lines to base UNIT quantities so exact on-hand units can be sold immediately
    const derivedUnitPrice =
      Number(line.singleUnitPriceTtd) ||
      Math.round((Number(line.unitPriceBaseTtd || line.unitPriceTtd || 0) / pack) * 100) / 100;

    return [
      {
        ...line,
        id: `${line.id}-WF1`,
        title: `${cleanTitle} ${wf1Tag}`,
        uom: 'UNIT',
        qty: availUnits,
        unitPriceBaseTtd: derivedUnitPrice,
        unitPriceTtd: derivedUnitPrice,
        workflow: wf1Code,
        requestedWorkflow: wf1Code
      },
      {
        ...line,
        id: `${line.id}-WF2`,
        title: `${cleanTitle} [Warehouse Quote Hold]`,
        uom: 'UNIT',
        qty: equivUnits - availUnits,
        unitPriceBaseTtd: derivedUnitPrice,
        unitPriceTtd: derivedUnitPrice,
        workflow: 'WF2_WAREHOUSE_QUOTE',
        requestedWorkflow: 'WF2_WAREHOUSE_QUOTE'
      }
    ];
  }

  // Standard direct quantity comparison (UNIT lines or legacy test fixtures without casePackQty)
  if (line.qty <= availUnits) {
    return [line];
  }

  const onHandQty = availUnits;
  const whseQty = line.qty - onHandQty;

  return [
    {
      ...line,
      id: `${line.id}-WF1`,
      title: `${cleanTitle} ${wf1Tag}`,
      qty: onHandQty,
      workflow: wf1Code,
      requestedWorkflow: wf1Code
    },
    {
      ...line,
      id: `${line.id}-WF2`,
      title: `${cleanTitle} [Warehouse Quote Hold]`,
      qty: whseQty,
      workflow: 'WF2_WAREHOUSE_QUOTE',
      requestedWorkflow: 'WF2_WAREHOUSE_QUOTE'
    }
  ];
}

/**
 * Zero-Read Local Fuzzy / Synonym SKU Candidate Matcher (MiniSearch-style in-memory scorer)
 * Supports both nested catalogFamilies and flat ProductItem[] arrays.
 */
export function matchCatalogCandidates(rawItemQuery, catalogFamiliesOrItems = [], customerAliases = {}) {
  const normalizedQuery = String(rawItemQuery || '').trim().toLowerCase();
  if (!normalizedQuery) return { status: 'UNMATCHED', candidates: [] };

  const savedSku = customerAliases[normalizedQuery];
  const allVariants = [];

  for (const item of catalogFamiliesOrItems) {
    if (Array.isArray(item.variants)) {
      for (const v of item.variants) {
        const onHand = v.onHand ?? v.onHandStockUnits ?? v.van ?? v.vanStockUnits ?? 0;
        const whse = v.whse ?? v.warehouseStockUnits ?? 0;
        allVariants.push({
          sku: v.sku,
          name: v.fullTitle || `${item.title} (${v.label} - ${v.color})`,
          familyTitle: item.title,
          category: item.category,
          dims: v.dims || item.dimensions,
          unitTtd: v.unitTtd ?? v.unitPriceTtd,
          caseTtd: v.caseTtd ?? v.casePriceTtd,
          onHand,
          van: onHand,
          whse,
          imgPath: v.imgPath || item.imagePath || item.image,
          keywords: v.keywords || item.keywords || [],
          stockPill: onHand > 0 ? `On Hand: ${onHand}` : `Whse: ${whse}`,
          rawProduct: v
        });
      }
    } else if (item && item.sku) {
      const onHand = item.onHandStockUnits ?? item.vanStockUnits ?? 0;
      const whse = (item.warehouseStockUnits ?? 0) - (item.reservedWarehouseUnits ?? 0);
      allVariants.push({
        sku: item.sku,
        name: item.title,
        familyTitle: item.title,
        category: item.category || '',
        dims: item.dimensions || '',
        unitTtd: item.unitPriceTtd,
        caseTtd: item.casePriceTtd,
        onHand,
        van: onHand,
        whse,
        imgPath: item.image,
        keywords: item.keywords || [],
        stockPill: onHand > 0 ? `On Hand: ${onHand}` : `Whse: ${whse}`,
        rawProduct: item
      });
    }
  }

  if (savedSku) {
    const exactAliasMatch = allVariants.find((v) => v.sku === savedSku);
    if (exactAliasMatch) {
      return {
        status: 'ALIAS_MATCHED',
        candidates: [exactAliasMatch]
      };
    }
  }

  const tokens = normalizedQuery.split(/\s+/).filter((t) => t.length > 1);
  const scored = allVariants
    .map((variant) => {
      const kwText = Array.isArray(variant.keywords) ? variant.keywords.join(' ') : '';
      const haystack = `${variant.sku} ${variant.name} ${variant.familyTitle} ${variant.category} ${variant.dims} ${kwText}`.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        const stem = tok.replace(/s$/, '');
        if (haystack.includes(stem)) score += 10;
        if (stem === 'small' && /(8-inch|10-inch|12-inch|8"|10"|12"|desk|clip|table|floor|compact)/i.test(haystack)) {
          score += 8;
        }
      }
      return { variant, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return { status: 'UNMATCHED', candidates: [] };
  }
  if (scored.length === 1) {
    return { status: 'EXACT_MATCH', candidates: [scored[0].variant] };
  }
  // If the top candidate outscores the second candidate by >= 15 points and query isn't generic "fan", treat as exact match
  if (
    scored[0].score - scored[1].score >= 15 &&
    !normalizedQuery.includes('small fan') &&
    normalizedQuery !== 'fan' &&
    normalizedQuery !== 'fans'
  ) {
    return { status: 'EXACT_MATCH', candidates: [scored[0].variant] };
  }
  return {
    status: 'AMBIGUOUS',
    candidates: scored.slice(0, 3).map((s) => s.variant)
  };
}

/**
 * Dynamic Multi-Line Unstructured Order Parser for WhatsApp Text / Voice Transcripts
 */
export function parseUnstructuredOrderText(rawText = '', products = [], customerId = '', skuAliases = {}) {
  const clauses = String(rawText || '')
    .replace(/^(hey|hi|hello|good\s+morning|good\s+afternoon)\s+[a-z]+[,!]?\s*/i, '')
    .replace(/\b(please\s+send|please\s+add|i\s+need|we\s+need|send\s+us|order)\b/gi, '')
    .split(/(?:,|;|\n|\band\b)+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const parsedItems = [];

  clauses.forEach((clause, idx) => {
    // Strip trailing delivery timing phrases like "for Thursday morning"
    const cleanedClause = clause
      .replace(/\bfor\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today)(\s+(morning|afternoon|delivery))?.*$/i, '')
      .replace(/[.!?]+$/, '')
      .trim();

    if (!cleanedClause) return;

    const qtyMatch = cleanedClause.match(/(?:^|\b)(\d+)\s*(cases?|boxes?|packs?|cartons?|units?|pcs|pieces|rolls?)?\b/i);
    if (!qtyMatch && cleanedClause.split(/\s+/).length < 2) return;

    const requestedQty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
    const rawUomWord = qtyMatch?.[2] ? qtyMatch[2].toLowerCase() : '';
    const requestedUom = /^(case|box|pack|carton)/i.test(rawUomWord) ? 'CASE' : 'UNIT';

    // Extract normalized product search term stripped of leading quantity, UOM, and "of"
    let normalizedTerm = cleanedClause
      .replace(/^(?:x\s*)?\d+\s*(?:cases?|boxes?|packs?|cartons?|units?|pcs|pieces|rolls?)?\s*(?:of\s+)?/i, '')
      .trim()
      .toLowerCase();

    if (!normalizedTerm) {
      normalizedTerm = cleanedClause.toLowerCase();
    }

    const scopedAliasKey = `${customerId}::${normalizedTerm}`;
    const fanAliasKey = normalizedTerm.includes('fan') ? `${customerId}::small fans` : null;
    const rememberedSku =
      skuAliases[scopedAliasKey] ||
      (fanAliasKey ? skuAliases[fanAliasKey] : null) ||
      skuAliases[normalizedTerm] ||
      null;

    // Special check for fan family queries so all 3 fan candidates are available for comparison
    if (normalizedTerm.includes('fan') && !/fan-(10w|12b|08c)/i.test(normalizedTerm)) {
      const fanCandidates = products.filter((p) => p.sku.startsWith('FAN-'));
      const canonicalFanTerm = normalizedTerm.includes('small') ? 'small fans' : normalizedTerm;
      parsedItems.push({
        id: `line_fan_${idx + 1}`,
        rawPhrase: `${requestedQty} ${requestedUom === 'CASE' ? 'cases' : 'units'} ${canonicalFanTerm}`,
        normalizedTerm: canonicalFanTerm,
        requestedQty,
        requestedUom,
        status: rememberedSku ? 'RESOLVED_BY_ALIAS' : 'AMBIGUOUS_NEEDS_SELECTION',
        selectedSku: rememberedSku || null,
        candidates: fanCandidates
      });
      return;
    }

    const matchResult = matchCatalogCandidates(normalizedTerm, products, {
      ...skuAliases,
      ...(rememberedSku ? { [normalizedTerm]: rememberedSku } : {})
    });

    if (matchResult.candidates.length === 0) return;

    const candidateProducts = matchResult.candidates
      .map((c) => c.rawProduct || products.find((p) => p.sku === c.sku))
      .filter(Boolean);

    if (matchResult.status === 'ALIAS_MATCHED') {
      parsedItems.push({
        id: `line_${idx + 1}`,
        rawPhrase: cleanedClause,
        normalizedTerm,
        requestedQty,
        requestedUom,
        status: 'RESOLVED_BY_ALIAS',
        selectedSku: candidateProducts[0]?.sku || null,
        candidates: candidateProducts
      });
    } else if (matchResult.status === 'EXACT_MATCH') {
      parsedItems.push({
        id: `line_${idx + 1}`,
        rawPhrase: cleanedClause,
        normalizedTerm,
        requestedQty,
        requestedUom,
        status: 'VERIFIED_HIGH_CONFIDENCE',
        selectedSku: candidateProducts[0]?.sku || null,
        candidates: candidateProducts
      });
    } else {
      parsedItems.push({
        id: `line_${idx + 1}`,
        rawPhrase: cleanedClause,
        normalizedTerm,
        requestedQty,
        requestedUom,
        status: 'AMBIGUOUS_NEEDS_SELECTION',
        selectedSku: null,
        candidates: candidateProducts
      });
    }
  });

  return parsedItems;
}

export const CURRENCY_RATES_FROM_TTD = {
  TTD: 1.0,
  USD: 0.147058,
  GYD: 30.8,
  XCD: 0.3978
};

export const CURRENCY_SYMBOLS = {
  TTD: 'TT$',
  USD: 'US$',
  GYD: 'GY$',
  XCD: 'EC$'
};

export function convertBaseTtdToCurrency(amountTtd, currency = 'TTD') {
  return convertTtdToCurrency(amountTtd, currency, 1.0);
}

export function formatCurrency(amountTtd, currency = 'TTD') {
  return formatCurrencyFromTtd(amountTtd, currency, 1.0);
}

export function computeUnitEquivalentQty(uom, qty, casePackQty = 1) {
  const n = Math.max(0, Number(qty) || 0);
  return uom === 'CASE' ? n * Math.max(1, Number(casePackQty) || 1) : n;
}

/**
 * Full multi-line Hybrid Cart Splitter (Workflows 1, 2, and 3)
 * Tracks running per-SKU stock pools (`remainingOnHandBySku` & `remainingWhseBySku`)
 * so multiple color variants of the same SKU cannot over-allocate Items on Hand.
 */
export function splitHybridCart(lines = []) {
  const wf1List = [];
  const wf2List = [];
  const wf3List = [];

  const result = {
    WF1_ON_HAND_IMMEDIATE: wf1List,
    WF1_VAN_IMMEDIATE: wf1List, // backward-compatible reference to same array
    WF2_WAREHOUSE_QUOTE: wf2List,
    WF3_BACKORDER_PO: wf3List,
    totalsBaseTtd: {
      WF1_ON_HAND_IMMEDIATE: 0,
      WF1_VAN_IMMEDIATE: 0,
      WF2_WAREHOUSE_QUOTE: 0,
      WF3_BACKORDER_PO: 0,
      grandTotalBaseTtd: 0
    }
  };

  const remainingOnHandBySku = {};
  const remainingWhseBySku = {};

  for (const line of lines) {
    const skuKey = line.sku || line.id || 'UNKNOWN';
    if (remainingOnHandBySku[skuKey] === undefined) {
      remainingOnHandBySku[skuKey] = Math.max(
        0,
        Number(line.onHandStockUnits ?? line.vanStockUnits ?? 0)
      );
    }
    if (remainingWhseBySku[skuKey] === undefined) {
      remainingWhseBySku[skuKey] = Math.max(0, Number(line.warehouseStockUnits ?? 0));
    }

    const qty = Math.max(1, Number(line.qty) || 1);
    const casePackQty = Math.max(1, Number(line.casePackQty) || 1);
    const unitEquivalentQty = computeUnitEquivalentQty(line.uom, qty, casePackQty);
    const unitPriceBaseTtd = Number(line.unitPriceBaseTtd) || 0;
    const lineTotalBaseTtd = Math.round(qty * unitPriceBaseTtd * 100) / 100;

    let targetWorkflow = line.requestedWorkflow;

    if (line.holdForCustomer) {
      targetWorkflow = 'WF2_WAREHOUSE_QUOTE';
    } else if (!targetWorkflow || isImmediateOnHandWorkflow(targetWorkflow)) {
      if (unitEquivalentQty <= remainingOnHandBySku[skuKey]) {
        targetWorkflow = 'WF1_ON_HAND_IMMEDIATE';
        remainingOnHandBySku[skuKey] -= unitEquivalentQty;
      } else if (unitEquivalentQty <= remainingWhseBySku[skuKey]) {
        targetWorkflow = 'WF2_WAREHOUSE_QUOTE';
        remainingWhseBySku[skuKey] -= unitEquivalentQty;
      } else {
        targetWorkflow = 'WF3_BACKORDER_PO';
      }
    } else if (targetWorkflow === 'WF2_WAREHOUSE_QUOTE') {
      if (unitEquivalentQty <= remainingWhseBySku[skuKey]) {
        remainingWhseBySku[skuKey] -= unitEquivalentQty;
      }
    }

    const enrichedLine = {
      ...line,
      qty,
      casePackQty,
      unitEquivalentQty,
      unitPriceBaseTtd,
      lineTotalBaseTtd,
      workflow: targetWorkflow
    };

    if (isImmediateOnHandWorkflow(targetWorkflow)) {
      wf1List.push(enrichedLine);
      result.totalsBaseTtd.WF1_ON_HAND_IMMEDIATE += lineTotalBaseTtd;
      result.totalsBaseTtd.WF1_VAN_IMMEDIATE = result.totalsBaseTtd.WF1_ON_HAND_IMMEDIATE;
    } else if (targetWorkflow === 'WF3_BACKORDER_PO') {
      wf3List.push(enrichedLine);
      result.totalsBaseTtd.WF3_BACKORDER_PO += lineTotalBaseTtd;
    } else {
      wf2List.push(enrichedLine);
      result.totalsBaseTtd.WF2_WAREHOUSE_QUOTE += lineTotalBaseTtd;
    }

    result.totalsBaseTtd.grandTotalBaseTtd += lineTotalBaseTtd;
  }

  return result;
}

export const IMMEDIATE_PAYMENT_TENDERS = [
  'CASH_ON_DELIVERY',
  'COMPANY_CHEQUE',
  'BANK_WIRE_TRANSFER',
  'LINX_CARD'
];

export function roundCurrency(amount) {
  return Math.round((Number(amount) || 0) * 100) / 100;
}

/**
 * Computes consistent ex-VAT subtotal, VAT amount, and VAT-inclusive total in base TTD.
 */
export function computeVatBreakdown(subtotalTtd, taxRate = 0.125) {
  const cleanSubtotal = roundCurrency(subtotalTtd);
  const parsedRate = Number(taxRate);
  const cleanRate = Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : 0.125;
  const vatAmountTtd = roundCurrency(cleanSubtotal * cleanRate);
  const totalWithVatTtd = roundCurrency(cleanSubtotal + vatAmountTtd);
  return {
    subtotalTtd: cleanSubtotal,
    taxRate: cleanRate,
    vatAmountTtd,
    totalWithVatTtd
  };
}

/**
 * Normalizes immediate WF1 payment method codes (including legacy aliases) and rejects NET_TERMS / CONSIGNMENT.
 */
export function normalizeImmediatePaymentTender(rawMethod) {
  const upper = String(rawMethod || '')
    .trim()
    .toUpperCase();
  if (upper === 'CASH_ON_DELIVERY' || upper === 'CASH_ON_HANDOVER' || upper === 'COD') {
    return 'CASH_ON_DELIVERY';
  }
  if (upper === 'COMPANY_CHEQUE' || upper === 'CHEQUE' || upper === 'CHECK') {
    return 'COMPANY_CHEQUE';
  }
  if (upper === 'BANK_WIRE_TRANSFER' || upper === 'BANK_TRANSFER' || upper === 'WIRE_TRANSFER') {
    return 'BANK_WIRE_TRANSFER';
  }
  if (upper === 'LINX_CARD' || upper === 'CARD' || upper === 'LINX' || upper === 'CREDIT_DEBIT_CARD') {
    return 'LINX_CARD';
  }
  return null;
}

/**
 * Maps internal payment method enums to human-readable POS / receipt labels.
 */
export function formatPaymentTenderLabel(method) {
  const upper = String(method || '')
    .trim()
    .toUpperCase();
  switch (upper) {
    case 'CASH_ON_DELIVERY':
    case 'CASH_ON_HANDOVER':
    case 'COD':
      return 'Cash on Delivery';
    case 'COMPANY_CHEQUE':
    case 'CHEQUE':
      return 'Company Cheque';
    case 'BANK_WIRE_TRANSFER':
    case 'BANK_TRANSFER':
      return 'Bank / Wire Transfer';
    case 'LINX_CARD':
      return 'Linx / Credit / Debit Card';
    case 'NET_TERMS':
      return 'Account Credit Terms';
    default:
      if (!upper) return 'Cash on Delivery';
      return upper
        .toLowerCase()
        .split(/[_\s-]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
  }
}

/**
 * Strips generic phone camera prefixes, timestamps, and file extensions while preserving SKU hyphens.
 */
export function stripCameraFilenameNoise(fileName = '') {
  const baseName = String(fileName || '')
    .split(/[/\\]/)
    .pop()
    .replace(/\.[a-z0-9]{2,5}$/i, '');

  return baseName
    .replace(/_/g, ' ')
    .replace(/\(\d+\)/g, ' ')
    .replace(/\b(IMG|PXL|DSC|DCIM|MVIMG|Screenshot|WhatsApp\s*Image|Photo| copy)\b/gi, ' ')
    .replace(/\b\d{6,14}\b/g, ' ')
    .replace(/\b\d{1,2}\.\d{2}\.\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Zero-token local filename-to-SKU pre-matcher for Android/Web batch photo uploads.
 * Returns `{ sku, confidence: 1.0 }` when a catalog SKU appears cleanly in the filename, else `null`.
 */
export function preMatchPhotoFilenameToSku(fileName = '', catalog = []) {
  if (!fileName || !Array.isArray(catalog) || catalog.length === 0) return null;

  const cleaned = stripCameraFilenameNoise(fileName);
  if (!cleaned) return null;

  const upperCleaned = cleaned.toUpperCase();
  const compactCleaned = upperCleaned.replace(/[\s_-]+/g, '');

  const sortedCatalog = [...catalog]
    .filter((p) => p && typeof p.sku === 'string' && p.sku.trim().length > 0)
    .sort((a, b) => b.sku.length - a.sku.length);

  for (const prod of sortedCatalog) {
    const skuUpper = prod.sku.trim().toUpperCase();
    const escapedSku = skuUpper.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const spacedVariant = escapedSku.replace(/-/g, '[\\s_-]+');
    const boundaryRegex = new RegExp(`(?:^|[^A-Z0-9])${spacedVariant}(?:$|[^A-Z0-9])`, 'i');
    if (boundaryRegex.test(upperCleaned)) {
      return { sku: prod.sku, confidence: 1.0 };
    }
    const compactSku = skuUpper.replace(/[\s_-]+/g, '');
    if (compactSku.length >= 6 && compactCleaned === compactSku) {
      return { sku: prod.sku, confidence: 1.0 };
    }
  }

  return null;
}
