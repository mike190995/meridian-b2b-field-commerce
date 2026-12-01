import {
  roundCurrency,
  CURRENCY_RATES_FROM_TTD,
  matchCatalogCandidates
} from '../src/domain/currency-uom.js';

export const DEFAULT_GEMINI_FALLBACK_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-2.5-flash-lite'
];

const SHARED_GEMINI_TIMEOUT_MS = 35000;

let memoizedWorkingModel = null;

export function resetMemoizedGeminiModel() {
  memoizedWorkingModel = null;
}

function createAiError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function buildOrderedModelList() {
  const configuredPrimary = String(process.env.MERIDIAN_AI_MODEL || '').trim();
  const baseChain = configuredPrimary
    ? [configuredPrimary, ...DEFAULT_GEMINI_FALLBACK_CHAIN]
    : [...DEFAULT_GEMINI_FALLBACK_CHAIN];
  const deduped = [...new Set(baseChain.filter(Boolean))];

  if (memoizedWorkingModel && deduped.includes(memoizedWorkingModel)) {
    return [memoizedWorkingModel, ...deduped.filter((m) => m !== memoizedWorkingModel)];
  }
  return deduped;
}

function convertSupplierAmountToTtd(amount, invoiceCurrency = 'TTD', fxRates = CURRENCY_RATES_FROM_TTD) {
  const numeric = Math.max(0, Number(amount) || 0);
  const code = String(invoiceCurrency || 'TTD')
    .trim()
    .toUpperCase();
  if (code === 'TTD' || !code) return roundCurrency(numeric);
  const rateFromTtd = Number(fxRates?.[code] || CURRENCY_RATES_FROM_TTD[code] || 0);
  if (rateFromTtd > 0) {
    return roundCurrency(numeric / rateFromTtd);
  }
  return roundCurrency(numeric);
}

function extractJsonObject(rawText = '') {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw createAiError(502, 'AI_INVALID_JSON', 'Gemini returned an empty response.');
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw createAiError(502, 'AI_INVALID_JSON', 'Gemini returned non-JSON structured output.');
  }
}

async function callGeminiWithFallback({
  contents,
  responseSchema,
  apiKey = process.env.GEMINI_API_KEY,
  fetchImpl = fetch,
  timeoutMs = SHARED_GEMINI_TIMEOUT_MS
}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw createAiError(
      503,
      'AI_UNAVAILABLE',
      'GEMINI_API_KEY is not configured on this server. Use Manual Stock Receipt or configure a Paid Tier 1+ key.'
    );
  }

  const models = buildOrderedModelList();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let lastErrorMessage = 'All Gemini models failed.';
  let lastStatusCode = 502;

  try {
    for (const modelName of models) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent`;

      let res;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cleanKey
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents,
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
              responseSchema
            }
          })
        });
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError') {
          throw createAiError(
            504,
            'AI_DEADLINE_EXCEEDED',
            `AI receipt parsing exceeded the ${Math.round(timeoutMs / 1000)}s deadline.`
          );
        }
        throw createAiError(502, 'AI_NETWORK_ERROR', `Failed to reach Gemini API: ${err.message}`);
      }

      if (res.status === 404 || res.status === 400) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 404 || /not\s+found|not\s+supported/i.test(errBody)) {
          if (memoizedWorkingModel === modelName) {
            memoizedWorkingModel = null;
          }
          lastErrorMessage = `Model ${modelName} unavailable (${res.status})`;
          continue;
        }
        throw createAiError(400, 'AI_BAD_REQUEST', `Gemini rejected request: ${errBody.slice(0, 180)}`);
      }

      if (res.status === 429) {
        throw createAiError(
          429,
          'AI_UPSTREAM_RATE_LIMIT',
          'Gemini API rate limit reached. Wait a few seconds and retry.'
        );
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        lastStatusCode = res.status >= 500 ? 502 : res.status;
        lastErrorMessage = `Gemini HTTP ${res.status}: ${errBody.slice(0, 160)}`;
        continue;
      }

      const json = await res.json();
      const candidateText =
        json?.candidates?.[0]?.content?.parts
          ?.map((p) => p?.text || '')
          .join('')
          .trim() || '';

      const parsed = extractJsonObject(candidateText);
      memoizedWorkingModel = modelName;
      return { modelUsed: modelName, parsed };
    }
  } finally {
    clearTimeout(timer);
  }

  throw createAiError(lastStatusCode, 'AI_FALLBACK_EXHAUSTED', lastErrorMessage);
}

/**
 * Multimodal supplier invoice / purchase receipt parser (`<= 8` WebP pages).
 * Normalizes quantities to base UNITs and converts foreign supplier costs into base TTD.
 */
export async function parseSupplierReceiptWebp({
  pages = [],
  catalog = [],
  orgCurrency = 'TTD',
  fxRates = CURRENCY_RATES_FROM_TTD,
  apiKey = process.env.GEMINI_API_KEY,
  fetchImpl = fetch
}) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw createAiError(400, 'NO_RECEIPT_PAGES', 'Provide at least 1 rasterized WebP receipt page.');
  }
  const cappedPages = pages.slice(0, 8);

  const compactCatalog = (catalog || []).map((p) => ({
    sku: p.sku,
    title: p.title,
    category: p.category,
    casePackQty: p.casePackQty || 1,
    costPriceTtd: p.costPriceTtd || 0,
    unitPriceTtd: p.unitPriceTtd || 0
  }));

  const systemInstruction = [
    'You are an inventory receiving auditor for a Caribbean B2B wholesale distributor.',
    'Extract supplier name, invoice/receipt number, invoice date (YYYY-MM-DD), invoice currency (TTD, USD, GYD, XCD), and every line item.',
    'Match each line item to an existing catalog SKU when the SKU code or product specification clearly corresponds; otherwise set matchStatus to NEW_SKU and propose a clean uppercase hyphenated SKU (e.g., VLV-BRS-200).',
    'Normalize billedQty, goodReceivedQty, and damagedReceivedQty into base individual UNITs (if an invoice bills 2 Cases and unitsPerCase is 6, billedQty is 12).',
    'If the receipt or handwritten delivery note mentions damaged, crushed, leaking, broken, or short-landed units, split billedQty into goodReceivedQty and damagedReceivedQty and record damageConditionNotes; otherwise set goodReceivedQty = billedQty and damagedReceivedQty = 0.',
    `Existing catalog JSON (${compactCatalog.length} SKUs): ${JSON.stringify(compactCatalog)}`
  ].join('\n');

  const imageParts = cappedPages.map((pg) => {
    const rawStr =
      typeof pg === 'string'
        ? pg
        : String(pg?.dataBase64 || pg?.dataUrl || pg?.base64 || '');
    return {
      inlineData: {
        mimeType: 'image/webp',
        data: rawStr.trim().replace(/^data:image\/webp;base64,/i, '')
      }
    };
  });

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      supplierName: { type: 'STRING' },
      invoiceNumber: { type: 'STRING' },
      invoiceDate: { type: 'STRING' },
      currency: { type: 'STRING' },
      lines: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            matchStatus: { type: 'STRING', enum: ['EXISTING_SKU', 'NEW_SKU'] },
            matchedSku: { type: 'STRING' },
            proposedNewSku: { type: 'STRING' },
            productName: { type: 'STRING' },
            category: { type: 'STRING' },
            unitsPerCase: { type: 'INTEGER' },
            billedQty: { type: 'INTEGER' },
            goodReceivedQty: { type: 'INTEGER' },
            damagedReceivedQty: { type: 'INTEGER' },
            damageConditionNotes: { type: 'STRING' },
            unitCostInInvoiceCurrency: { type: 'NUMBER' },
            confidence: { type: 'NUMBER' }
          },
          required: [
            'matchStatus',
            'productName',
            'unitsPerCase',
            'billedQty',
            'goodReceivedQty',
            'damagedReceivedQty',
            'unitCostInInvoiceCurrency',
            'confidence'
          ]
        }
      }
    },
    required: ['supplierName', 'invoiceNumber', 'currency', 'lines']
  };

  const { modelUsed, parsed } = await callGeminiWithFallback({
    contents: [
      {
        role: 'user',
        parts: [{ text: systemInstruction }, ...imageParts]
      }
    ],
    responseSchema,
    apiKey,
    fetchImpl
  });

  const detectedCurrency = String(parsed.currency || orgCurrency || 'TTD')
    .trim()
    .toUpperCase();

  const catalogBySku = new Map(
    (catalog || []).map((p) => [String(p.sku || '').toUpperCase(), p])
  );

  const normalizedLines = (Array.isArray(parsed.lines) ? parsed.lines : []).map((rawLine, idx) => {
    const candidateSkuUpper = String(rawLine.matchedSku || '')
      .trim()
      .toUpperCase();
    const matchedProd = catalogBySku.get(candidateSkuUpper) || null;
    const isExisting = Boolean(matchedProd);

    const unitsPerCase = Math.max(
      1,
      Math.floor(Number(rawLine.unitsPerCase || matchedProd?.casePackQty || 1))
    );
    const billedQty = Math.max(0, Math.floor(Number(rawLine.billedQty ?? 0)));
    const damagedReceivedQty = Math.max(0, Math.floor(Number(rawLine.damagedReceivedQty ?? 0)));
    const goodReceivedQty = Math.max(
      0,
      rawLine.goodReceivedQty !== undefined
        ? Math.floor(Number(rawLine.goodReceivedQty))
        : Math.max(0, billedQty - damagedReceivedQty)
    );

    const unitCostTtd =
      convertSupplierAmountToTtd(rawLine.unitCostInInvoiceCurrency, detectedCurrency, fxRates) ||
      matchedProd?.costPriceTtd ||
      50;

    const proposedWholesaleUnitPriceTtd = matchedProd
      ? matchedProd.unitPriceTtd
      : roundCurrency(unitCostTtd * 1.45);

    const cleanProposedSku =
      String(rawLine.proposedNewSku || candidateSkuUpper || `SKU-NEW-${101 + idx}`)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 24) || `SKU-NEW-${101 + idx}`;

    const resolvedMatchType = isExisting ? 'EXISTING_SKU' : 'NEW_SKU';
    const resolvedSku = isExisting ? matchedProd.sku : cleanProposedSku;
    const resolvedTitle = String(rawLine.productName || matchedProd?.title || cleanProposedSku).trim();

    return {
      lineId: `intake_line_${Date.now()}_${idx + 1}`,
      matchStatus: resolvedMatchType,
      matchType: resolvedMatchType,
      matchedSku: resolvedSku,
      proposedNewSku: resolvedSku,
      productName: resolvedTitle,
      title: resolvedTitle,
      category: String(rawLine.category || matchedProd?.category || 'Cooling & HVAC').trim(),
      baseUom: 'UNIT',
      uom: 'UNIT',
      unitsPerCase,
      casePackQty: unitsPerCase,
      billedQty: billedQty || goodReceivedQty + damagedReceivedQty,
      goodReceivedQty,
      damagedReceivedQty,
      damageConditionNotes: String(rawLine.damageConditionNotes || '').trim(),
      unitCostTtd,
      unitCostBaseTtd: unitCostTtd,
      proposedWholesaleUnitPriceTtd,
      suggestedUnitPriceTtd: proposedWholesaleUnitPriceTtd,
      confidence: Math.min(1, Math.max(0, Number(rawLine.confidence ?? 0.85))),
      selected: true
    };
  });

  return {
    modelUsed,
    supplierName: String(parsed.supplierName || 'Wholesale Supplier').trim(),
    invoiceNumber: String(parsed.invoiceNumber || `INV-SUP-${Date.now().toString().slice(-5)}`).trim(),
    invoiceDate: String(parsed.invoiceDate || new Date().toISOString().slice(0, 10)).trim(),
    currency: detectedCurrency,
    lines: normalizedLines
  };
}

/**
 * Matches up to 8 `384x384` WebP product thumbnails in a single multimodal call against the tenant SKU catalog.
 */
export async function matchProductPhotosBatch({
  photos = [],
  catalog = [],
  apiKey = process.env.GEMINI_API_KEY,
  fetchImpl = fetch
}) {
  if (!Array.isArray(photos) || photos.length === 0) {
    return { modelUsed: 'none', matches: [] };
  }
  const cappedPhotos = photos.slice(0, 8);

  const compactCatalog = (catalog || []).map((p) => ({
    sku: p.sku,
    title: p.title,
    category: p.category,
    specs: p.specs || ''
  }));

  const promptParts = [
    {
      text: [
        'Match each numbered product photo below to the closest SKU in this wholesale catalog.',
        'If a photo does not plausibly depict any listed SKU, return proposedSku as an empty string and confidence <= 0.3.',
        `Catalog JSON: ${JSON.stringify(compactCatalog)}`
      ].join('\n')
    }
  ];

  cappedPhotos.forEach((photo, idx) => {
    const tempKey = String(photo.tempId ?? idx);
    promptParts.push({
      text: `Photo #${idx} (tempId="${tempKey}", fileName="${photo.fileName || ''}"):`
    });
    promptParts.push({
      inlineData: {
        mimeType: 'image/webp',
        data: String(photo.dataBase64 || photo.dataUrl || photo.base64 || '')
          .trim()
          .replace(/^data:image\/webp;base64,/i, '')
      }
    });
  });

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      matches: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            tempId: { type: 'STRING' },
            proposedSku: { type: 'STRING' },
            confidence: { type: 'NUMBER' },
            reasoning: { type: 'STRING' }
          },
          required: ['tempId', 'proposedSku', 'confidence', 'reasoning']
        }
      }
    },
    required: ['matches']
  };

  const { modelUsed, parsed } = await callGeminiWithFallback({
    contents: [{ role: 'user', parts: promptParts }],
    responseSchema,
    apiKey,
    fetchImpl
  });

  const validSkus = new Set((catalog || []).map((p) => String(p.sku || '').toUpperCase()));
  const byTempId = new Map(
    (Array.isArray(parsed.matches) ? parsed.matches : []).map((m) => [String(m.tempId), m])
  );

  const matches = cappedPhotos.map((photo, idx) => {
    const tempKey = String(photo.tempId ?? idx);
    const raw = byTempId.get(tempKey) || (Array.isArray(parsed.matches) ? parsed.matches[idx] : null);
    const candUpper = String(raw?.proposedSku || '')
      .trim()
      .toUpperCase();
    const matchedSku = validSkus.has(candUpper)
      ? catalog.find((p) => p.sku.toUpperCase() === candUpper)?.sku || null
      : null;
    const confidence = matchedSku
      ? Math.min(1, Math.max(0, Number(raw?.confidence ?? 0.7)))
      : 0;

    return {
      photoIndex: idx,
      tempId: tempKey,
      fileName: String(photo.fileName || ''),
      matchedBy: matchedSku ? 'AI_VISION' : 'UNMATCHED',
      proposedSku: matchedSku,
      matchedSku,
      confidence,
      reasoning: String(raw?.reasoning || (matchedSku ? 'Matched visual profile' : 'No confident SKU match')),
      approved: Boolean(matchedSku && confidence >= 0.75)
    };
  });

  return { modelUsed, matches };
}

function stripDataUrlPrefix(rawValue = '', fallbackMime = 'image/webp') {
  const str = String(rawValue || '').trim();
  const dataUrlMatch = str.match(/^data:([^;,\s]+)(?:;[^,]*)?;base64,(.+)$/i);
  if (dataUrlMatch) {
    return {
      mimeType: dataUrlMatch[1].toLowerCase(),
      data: dataUrlMatch[2].trim()
    };
  }
  return {
    mimeType: String(fallbackMime || 'image/webp').split(';')[0].trim().toLowerCase(),
    data: str
  };
}

/**
 * Multimodal Sales Order Desk Parser (handwritten paper photos, PDF pages, voice recordings, text).
 * Strictly isolated to the active organization's `catalog` and `customerAliases`.
 */
export async function parseOrderDeskMultimodal({
  rawText = '',
  attachments = [],
  catalog = [],
  customerId = '',
  customerAliases = {},
  orgName = 'Organization Workspace',
  apiKey = process.env.GEMINI_API_KEY,
  fetchImpl = fetch
}) {
  const safeCatalog = Array.isArray(catalog) ? catalog : [];
  const cleanText = String(rawText || '').trim();
  const validAttachments = (Array.isArray(attachments) ? attachments : []).filter(
    (att) => att && (att.dataBase64 || att.dataUrl || att.base64)
  );

  if (!cleanText && validAttachments.length === 0) {
    throw createAiError(400, 'EMPTY_ORDER_INPUT', 'Provide order text, a voice recording, photo, or PDF.');
  }

  // Strip wholesale cost & internal quarantine counts even from the AI context prompt.
  const repSafeCatalog = safeCatalog.map((p) => ({
    sku: p.sku,
    title: p.title,
    category: p.category,
    casePackQty: p.casePackQty || 1,
    dimensions: p.dimensions || '',
    specs: p.specs || '',
    keywords: p.keywords || []
  }));

  const scopedCustomerAliases = {};
  for (const [k, v] of Object.entries(customerAliases || {})) {
    const prefix = `${customerId}::`;
    if (customerId && k.startsWith(prefix)) {
      scopedCustomerAliases[k.slice(prefix.length)] = v;
    }
  }

  const instructionLines = [
    `You are an accurate B2B sales order assistant strictly scoped to ${orgName}.`,
    'Inspect ALL provided inputs: typed text, handwritten paper order photos, PDF requisition pages, and voice recordings.',
    '1) Produce a concise `transcript` summarizing all requested items read from images/PDFs or transcribed from voice audio.',
    '2) Extract each requested order line with `rawPhrase`, `normalizedTerm`, `requestedQty` (positive integer), and `requestedUom` ("UNIT" or "CASE" — map case/box/pack/carton/bundle to "CASE", else "UNIT").',
    '3) Match each line ONLY against SKUs present in the provided Organization Catalog JSON.',
    '   - Put up to 3 plausible catalog SKUs in `candidateSkus`. If uncertain between variants (e.g. "small fan" could match multiple fans), include all matching candidate SKUs and leave `selectedSku` empty.',
    '   - If there is one clear match, put it in `candidateSkus` and set `selectedSku` to that exact SKU.',
    '   - NEVER invent SKUs outside the Organization Catalog JSON. If an item does not exist in the catalog, return empty `candidateSkus` and empty `selectedSku`.',
    `Saved customer term preferences: ${JSON.stringify(scopedCustomerAliases)}`,
    `Organization Catalog JSON (${repSafeCatalog.length} SKUs): ${JSON.stringify(repSafeCatalog)}`
  ];

  if (cleanText) {
    instructionLines.push(`Additional buyer/rep note: "${cleanText}"`);
  }

  const parts = [{ text: instructionLines.join('\n') }];
  const cappedAttachments = validAttachments.slice(0, 8);

  cappedAttachments.forEach((att, idx) => {
    const rawPayload = att.dataUrl || att.dataBase64 || att.base64 || '';
    const fallbackMime =
      att.mimeType ||
      (att.kind === 'AUDIO' ? 'audio/webm' : 'image/webp');
    const decoded = stripDataUrlPrefix(rawPayload, fallbackMime);
    if (!decoded.data) return;

    parts.push({
      text: `Attachment #${idx + 1} (${att.kind || 'FILE'}: ${att.name || 'upload'}):`
    });
    parts.push({
      inlineData: {
        mimeType: decoded.mimeType,
        data: decoded.data
      }
    });
  });

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      transcript: { type: 'STRING' },
      lines: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            rawPhrase: { type: 'STRING' },
            normalizedTerm: { type: 'STRING' },
            requestedQty: { type: 'INTEGER' },
            requestedUom: { type: 'STRING', enum: ['UNIT', 'CASE'] },
            candidateSkus: {
              type: 'ARRAY',
              items: { type: 'STRING' }
            },
            selectedSku: { type: 'STRING' },
            confidence: { type: 'NUMBER' }
          },
          required: ['rawPhrase', 'requestedQty', 'requestedUom', 'candidateSkus']
        }
      }
    },
    required: ['transcript', 'lines']
  };

  const { modelUsed, parsed } = await callGeminiWithFallback({
    contents: [{ role: 'user', parts }],
    responseSchema,
    apiKey,
    fetchImpl
  });

  const catalogBySku = new Map(
    safeCatalog.map((p) => [String(p.sku || '').toUpperCase(), p])
  );

  const parsedItems = [];
  const unmatchedPhrases = [];

  (Array.isArray(parsed.lines) ? parsed.lines : []).forEach((rawLine, idx) => {
    const rawPhrase = String(rawLine.rawPhrase || '').trim();
    if (!rawPhrase) return;
    const normalizedTerm = String(rawLine.normalizedTerm || rawPhrase)
      .trim()
      .toLowerCase();
    const requestedQty = Math.max(1, Math.floor(Number(rawLine.requestedQty || 1)));
    const requestedUom = String(rawLine.requestedUom || 'UNIT').toUpperCase() === 'CASE' ? 'CASE' : 'UNIT';

    const candSet = new Map();
    for (const rawSku of Array.isArray(rawLine.candidateSkus) ? rawLine.candidateSkus : []) {
      const upper = String(rawSku || '').trim().toUpperCase();
      const prod = catalogBySku.get(upper);
      if (prod) candSet.set(prod.sku, prod);
    }

    const explicitUpper = String(rawLine.selectedSku || '').trim().toUpperCase();
    const explicitProd = catalogBySku.get(explicitUpper) || null;
    if (explicitProd) {
      candSet.set(explicitProd.sku, explicitProd);
    }

    // Check saved org+customer alias memory first
    const rememberedSku =
      scopedCustomerAliases[normalizedTerm] ||
      (normalizedTerm.includes('fan') ? scopedCustomerAliases['small fans'] : null) ||
      null;
    const rememberedProd = rememberedSku ? catalogBySku.get(String(rememberedSku).toUpperCase()) : null;
    if (rememberedProd) {
      candSet.set(rememberedProd.sku, rememberedProd);
    }

    // Fuzzy catalog safety net if Gemini missed candidates
    if (candSet.size === 0) {
      const fuzzy = matchCatalogCandidates(normalizedTerm, safeCatalog, scopedCustomerAliases);
      for (const c of fuzzy.candidates || []) {
        const prod = catalogBySku.get(String(c.sku || '').toUpperCase());
        if (prod) candSet.set(prod.sku, prod);
      }
    }

    const candidates = Array.from(candSet.values()).slice(0, 3);
    if (candidates.length === 0) {
      unmatchedPhrases.push(rawPhrase);
      return;
    }

    if (rememberedProd) {
      parsedItems.push({
        id: `line_mm_${Date.now()}_${idx + 1}`,
        rawPhrase,
        normalizedTerm,
        requestedQty,
        requestedUom,
        status: 'RESOLVED_BY_ALIAS',
        selectedSku: rememberedProd.sku,
        candidates
      });
    } else if (candidates.length === 1 || (explicitProd && candidates.length <= 1)) {
      const chosen = explicitProd || candidates[0];
      parsedItems.push({
        id: `line_mm_${Date.now()}_${idx + 1}`,
        rawPhrase,
        normalizedTerm,
        requestedQty,
        requestedUom,
        status: 'VERIFIED_HIGH_CONFIDENCE',
        selectedSku: chosen.sku,
        candidates
      });
    } else {
      parsedItems.push({
        id: `line_mm_${Date.now()}_${idx + 1}`,
        rawPhrase,
        normalizedTerm,
        requestedQty,
        requestedUom,
        status: 'AMBIGUOUS_NEEDS_SELECTION',
        selectedSku: explicitProd && Number(rawLine.confidence ?? 0) >= 0.9 ? explicitProd.sku : null,
        candidates
      });
    }
  });

  return {
    modelUsed,
    transcript: String(parsed.transcript || cleanText).trim(),
    parsedItems,
    unmatchedPhrases
  };
}
