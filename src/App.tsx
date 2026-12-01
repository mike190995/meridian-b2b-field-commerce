import React, { useEffect, useMemo, useState } from 'react';
import {
  AdminSubTab,
  AuthenticatedUser,
  CartLineItem,
  CurrencyCode,
  CustomerAccount,
  ImmediatePaymentTender,
  MeridianBootstrapData,
  OnHandReceiptRecord,
  OrderDeskAttachmentInput,
  OrderDeskParseResponse,
  OrderDocumentLine,
  OrgPushNotification,
  PaymentMethod,
  ProductItem,
  QuoteRecord,
  RepSubTab,
  SuperAdminSubTab,
  UserRole,
  WorkflowRoute
} from './types';
import {
  computeVatBreakdown,
  generateUuidV7,
  getDiscountedPriceTtd,
  splitHybridCart
} from './domain/currency-uom.js';
import {
  initTelemetry,
  setTelemetryCurrency,
  trackEvent,
  trackSplitOrderSubmitted
} from './lib/telemetry.js';
import { AdminCommandCenterTab } from './components/AdminCommandCenterTab';
import {
  CommandPaletteModal,
  PrintableOnHandReceiptModal,
  PrintablePurchaseOrderModal,
  QuoteSubmittedModal
} from './components/BrandAndModals';
import {
  NavConceptOption,
  NavConceptsSandbox
} from './components/NavConceptsSandbox';
import { RepCatalogView } from './components/RepCatalogView';
import { ParsedGemmaLine, RepAiIntakeView } from './components/RepAiIntakeView';
import { RepOnHandView } from './components/RepOnHandView';
import { RepCustomersView } from './components/RepCustomersView';
import { RepCartAndOrdersView } from './components/RepCartAndOrdersView';
import { SuperAdminPortalTab } from './components/SuperAdminPortalTab';
import { AuthPortalView } from './components/AuthPortalView';
import { PrivacyPolicyView } from './components/PrivacyPolicyView';
import { clearOfflineSession } from './lib/offline-client';
import {
  AUTH_TOKEN_STORAGE_KEY,
  ENABLE_DEMO_ROLE_SWITCH,
  ensureApiHostReady
} from './config/api';
import {
  consumeProgrammaticModalPop,
  hasOpenModalInStack,
  popTopModalHandler
} from './hooks/useConnectivityAndIme';

interface OfflineQueuedOrder {
  idempotencyKey: string;
  customerId: string;
  customerName: string;
  currency: CurrencyCode;
  createdAt: string;
  lines: CartLineItem[];
  paymentMethod?: OnHandReceiptRecord['paymentMethod'];
  paymentReference?: string;
  customerSignatureName?: string;
  customerSignatureDataUrl?: string;
  notes?: string;
}

const OFFLINE_OUTBOX_STORAGE_KEY = 'meridian_offline_outbox_v1';
const AUTH_USER_STORAGE_KEY = 'meridian_session_user_v1';

export default function App() {
  const [bootData, setBootData] = useState<MeridianBootstrapData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Authentication & Security State
  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || null;
    } catch {
      return null;
    }
  });

  const [currentUser, setCurrentUser] = useState<AuthenticatedUser | null>(() => {
    try {
      const saved = localStorage.getItem(AUTH_USER_STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Standalone Screen State (Auth Portal, Privacy Policy, or Workspace)
  const [activeScreen, setActiveScreen] = useState<'AUTH' | 'WORKSPACE' | 'PRIVACY'>(() => {
    // Support direct /privacy web URL for Google Play Console compliance
    try {
      if (typeof window !== 'undefined' && window.location.pathname === '/privacy') {
        return 'PRIVACY';
      }
      return localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) ? 'WORKSPACE' : 'AUTH';
    } catch {
      return 'AUTH';
    }
  });

  // Role-Segmented Navigation State
  const [activeRole, setActiveRole] = useState<UserRole>(() => {
    try {
      const saved = localStorage.getItem(AUTH_USER_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as AuthenticatedUser;
        if (parsed?.role) return parsed.role;
      }
    } catch {
      // ignore
    }
    return 'SALES_REP';
  });
  const [repSubTab, setRepSubTab] = useState<RepSubTab>('catalog');
  const [adminSubTab, setAdminSubTab] = useState<AdminSubTab>('overview');
  const [superAdminSubTab, setSuperAdminSubTab] = useState<SuperAdminSubTab>('signups');
  const [navConcept, setNavConcept] = useState<NavConceptOption>('OPTION_1_LEFT_RAIL');
  const [isCmdPaletteOpen, setIsCmdPaletteOpen] = useState<boolean>(false);

  const [currency, setCurrency] = useState<CurrencyCode>('TTD');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('cust_bess_hardware');
  const [clientPrivacyMode, setClientPrivacyMode] = useState<boolean>(false);
  const [offlineMode, setOfflineMode] = useState<boolean>(false);
  const [offlineOutbox, setOfflineOutbox] = useState<OfflineQueuedOrder[]>(() => {
    try {
      const saved = localStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [focusedSku, setFocusedSku] = useState<string>('FAN-10W');

  // Push Notifications State
  const [notifications, setNotifications] = useState<OrgPushNotification[]>([]);

  // Hybrid Split-Order Cart State (seeded only in Vite DEV mode)
  const [cartLines, setCartLines] = useState<CartLineItem[]>(() =>
    import.meta.env.DEV
      ? [
          {
            id: 'cart-seed-1',
            sku: 'FAN-10W',
            title: '10" BreezePro Oscillating Desk Fan',
            image: '/assets/products/prod_fan_10w.webp',
            color: 'Arctic White',
            uom: 'UNIT',
            qty: 12,
            casePackQty: 6,
            unitPriceBaseTtd: 165,
            holdForCustomer: false,
            requestedWorkflow: 'WF1_ON_HAND_IMMEDIATE'
          },
          {
            id: 'cart-seed-2',
            sku: 'LED-FLD-200',
            title: '200W IP66 Architectural Die-Cast Floodlight',
            image: '/assets/products/prod_led_flood.webp',
            color: 'Anodized Gunmetal',
            uom: 'CASE',
            qty: 3,
            casePackQty: 4,
            unitPriceBaseTtd: 1840,
            holdForCustomer: false,
            requestedWorkflow: 'WF2_WAREHOUSE_QUOTE'
          }
        ]
      : []
  );

  // Multimodal Order Desk State
  const [rawOrderInput, setRawOrderInput] = useState<string>('');
  const [gemmaLines, setGemmaLines] = useState<ParsedGemmaLine[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [activeReceiptModal, setActiveReceiptModal] = useState<OnHandReceiptRecord | null>(null);
  const [companionQuotesForReceipt, setCompanionQuotesForReceipt] = useState<QuoteRecord[]>([]);
  const [submittedQuotesModal, setSubmittedQuotesModal] = useState<QuoteRecord[]>([]);
  const [activePoModal, setActivePoModal] = useState<QuoteRecord | null>(null);

  function showToast(msg: string) {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4500);
  }

  // Request browser Web Push notification permission
  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    }
  }, []);

  async function fetchBootstrap(token?: string) {
    try {
      await ensureApiHostReady();
      const activeToken = token || authToken;
      if (!activeToken) {
        setActiveScreen((prev) => (prev === 'PRIVACY' ? 'PRIVACY' : 'AUTH'));
        return;
      }

      const headers: Record<string, string> = {
        Authorization: `Bearer ${activeToken}`
      };
      const meRes = await fetch('/api/v1/auth/me', { headers });
      if (meRes.status === 401) {
        setAuthToken(null);
        setCurrentUser(null);
        try {
          localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
          localStorage.removeItem(AUTH_USER_STORAGE_KEY);
        } catch {
          // ignore
        }
        setActiveScreen((prev) => (prev === 'PRIVACY' ? 'PRIVACY' : 'AUTH'));
        return;
      }
      const meJson = await meRes.json();
      if (meRes.ok && meJson.status === 'ok' && meJson.data && meJson.user) {
        setCurrentUser(meJson.user);
        setActiveRole(meJson.user.role);
        setBootData(meJson.data);
        return;
      }

      const res = await fetch('/api/v1/bootstrap', { headers });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
      }
    } catch (err) {
      console.error('Bootstrap error, attempting offline recovery:', err);
      try {
        const { getOfflineDb, sanitizeBootstrapForRole } = await import('./lib/offline-client');
        const db = getOfflineDb();
        setBootData(sanitizeBootstrapForRole(db, activeRole));
      } catch (offlineErr) {
        console.error('Offline bootstrap recovery failed:', offlineErr);
      }
    } finally {
      setLoading(false);
    }
  }

  async function fetchNotifications(token?: string) {
    const activeToken = token || authToken;
    if (!activeToken) return;
    try {
      const res = await fetch('/api/v1/notifications', {
        headers: { Authorization: `Bearer ${activeToken}` }
      });
      const json = await res.json();
      if (json.status === 'ok' && Array.isArray(json.notifications)) {
        setNotifications(json.notifications);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    initTelemetry('TTD');
    fetchBootstrap();
    if (authToken) {
      fetchNotifications(authToken);
    }
  }, []);

  useEffect(() => {
    setTelemetryCurrency(currency);
  }, [currency]);

  // Global Cmd+K / Ctrl+K Shortcut Listener
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCmdPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Hierarchical Back Navigation Handler (Android Predictive Back / WebView History)
  const hasHierarchicalBackState = Boolean(
    hasOpenModalInStack() ||
      isCmdPaletteOpen ||
      activeReceiptModal ||
      submittedQuotesModal.length > 0 ||
      activePoModal ||
      activeScreen === 'PRIVACY' ||
      (activeScreen === 'WORKSPACE' &&
        ((activeRole === 'SALES_REP' && repSubTab !== 'catalog') ||
          (activeRole === 'ADMIN' && adminSubTab !== 'overview') ||
          (activeRole === 'SUPER_ADMIN' && superAdminSubTab !== 'signups')))
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !hasHierarchicalBackState) return;
    if (!window.history.state?.meridianBackGuard && !window.history.state?.meridianModal) {
      window.history.pushState({ meridianBackGuard: true }, '');
    }
  }, [hasHierarchicalBackState]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    function handlePopState() {
      if (consumeProgrammaticModalPop()) {
        return;
      }
      if (popTopModalHandler()) {
        return;
      }
      if (isCmdPaletteOpen) {
        setIsCmdPaletteOpen(false);
        return;
      }
      if (activeReceiptModal) {
        setActiveReceiptModal(null);
        setCompanionQuotesForReceipt([]);
        return;
      }
      if (submittedQuotesModal.length > 0) {
        setSubmittedQuotesModal([]);
        return;
      }
      if (activePoModal) {
        setActivePoModal(null);
        return;
      }
      if (activeScreen === 'PRIVACY') {
        setActiveScreen(authToken ? 'WORKSPACE' : 'AUTH');
        return;
      }
      if (activeScreen === 'WORKSPACE') {
        if (activeRole === 'SALES_REP' && repSubTab !== 'catalog') {
          setRepSubTab('catalog');
        } else if (activeRole === 'ADMIN' && adminSubTab !== 'overview') {
          setAdminSubTab('overview');
        } else if (activeRole === 'SUPER_ADMIN' && superAdminSubTab !== 'signups') {
          setSuperAdminSubTab('signups');
        }
      }
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [
    isCmdPaletteOpen,
    activeReceiptModal,
    submittedQuotesModal.length,
    activePoModal,
    activeScreen,
    authToken,
    activeRole,
    repSubTab,
    adminSubTab,
    superAdminSubTab
  ]);

  // Start Order Desk clean (no hardcoded fake voice-note seed lines).

  useEffect(() => {
    try {
      localStorage.setItem(OFFLINE_OUTBOX_STORAGE_KEY, JSON.stringify(offlineOutbox));
    } catch {
      // ignore
    }
  }, [offlineOutbox]);

  const activeCustomer: CustomerAccount | undefined = useMemo(() => {
    return bootData?.customers.find((c) => c.id === selectedCustomerId) || bootData?.customers[0];
  }, [bootData, selectedCustomerId]);

  // Live Hybrid Split Calculation
  const liveSplitPreview = useMemo(() => {
    if (!bootData) {
      return {
        WF1_ON_HAND_IMMEDIATE: [],
        WF1_VAN_IMMEDIATE: [],
        WF2_WAREHOUSE_QUOTE: [],
        WF3_BACKORDER_PO: [],
        totalsBaseTtd: {
          WF1_ON_HAND_IMMEDIATE: 0,
          WF1_VAN_IMMEDIATE: 0,
          WF2_WAREHOUSE_QUOTE: 0,
          WF3_BACKORDER_PO: 0,
          grandTotalBaseTtd: 0
        }
      };
    }

    const enriched = cartLines.map((line) => {
      const prod = bootData.products.find((p) => p.sku === line.sku);
      const onHand = Number(prod?.onHandStockUnits ?? prod?.vanStockUnits ?? 0);
      return {
        ...line,
        onHandStockUnits: onHand,
        vanStockUnits: onHand,
        warehouseStockUnits: (prod?.warehouseStockUnits ?? 0) - (prod?.reservedWarehouseUnits ?? 0)
      };
    });

    return splitHybridCart(enriched);
  }, [bootData, cartLines]);

  function handleSelectCustomer(customerId: string) {
    setSelectedCustomerId(customerId);
    const found = bootData?.customers.find((c) => c.id === customerId);
    if (found) {
      setCurrency(found.preferredCurrency);
      showToast(`Switched active buyer to ${found.name} (${found.preferredCurrency})`);
    }
  }

  function handleAddLinesToCart(newLines: CartLineItem[], toastMsg: string) {
    if (newLines.length > 0) {
      setCartLines((prev) => [...newLines, ...prev]);
    }
    showToast(toastMsg);
  }

  function handleQuickAddProduct(prod: ProductItem) {
    setFocusedSku(prod.sku);
    const onHand = Number(prod.onHandStockUnits ?? prod.vanStockUnits ?? 0);
    const defaultWorkflow: WorkflowRoute =
      onHand >= prod.casePackQty ? 'WF1_ON_HAND_IMMEDIATE' : 'WF2_WAREHOUSE_QUOTE';
    const tier = activeCustomer?.tier || activeCustomer?.priceTier || 'STANDARD';

    setCartLines((prev) => [
      {
        id: `cart-${Date.now()}-${prod.sku}`,
        sku: prod.sku,
        title: prod.title,
        image: prod.image,
        color: prod.colors[0] || 'Standard',
        uom: 'CASE',
        qty: 1,
        casePackQty: prod.casePackQty,
        unitPriceBaseTtd: getDiscountedPriceTtd(prod.casePriceTtd, tier),
        holdForCustomer: false,
        requestedWorkflow: defaultWorkflow
      },
      ...prev
    ]);
    showToast(`+1 Case of ${prod.sku} added to Hybrid Order.`);
  }

  function handleLoadSuggestedReorderForCustomer(targetCustomer?: CustomerAccount) {
    const cust = targetCustomer || activeCustomer;
    if (!cust?.reorderPrediction || !bootData) return;
    if (targetCustomer && targetCustomer.id !== selectedCustomerId) {
      setSelectedCustomerId(targetCustomer.id);
      setCurrency(targetCustomer.preferredCurrency);
    }
    const tier = cust.tier || cust.priceTier || 'STANDARD';
    const added: CartLineItem[] = [];
    for (const item of cust.reorderPrediction.suggestedItems) {
      const prod = bootData.products.find((p) => p.sku === item.sku);
      if (!prod) continue;
      const onHand = Number(prod.onHandStockUnits ?? prod.vanStockUnits ?? 0);
      const equiv = item.uom === 'CASE' ? item.qty * prod.casePackQty : item.qty;
      const basePrice = item.uom === 'CASE' ? prod.casePriceTtd : prod.unitPriceTtd;
      added.push({
        id: `cart-pred-${Date.now()}-${prod.sku}`,
        sku: prod.sku,
        title: prod.title,
        image: prod.image,
        color: prod.colors[0] || 'Standard',
        uom: item.uom,
        qty: item.qty,
        casePackQty: prod.casePackQty,
        unitPriceBaseTtd: getDiscountedPriceTtd(basePrice, tier),
        holdForCustomer: false,
        requestedWorkflow: equiv <= onHand ? 'WF1_ON_HAND_IMMEDIATE' : 'WF2_WAREHOUSE_QUOTE'
      });
    }
    setCartLines((prev) => [...added, ...prev]);
    setActiveRole('SALES_REP');
    setRepSubTab('cart');
    showToast(`Loaded Gemma 4 predictive reorder for ${cust.name}.`);
  }

  async function handleRunGemmaParser(
    payload?:
      | string
      | {
          rawText?: string;
          attachments?: OrderDeskAttachmentInput[];
        }
  ): Promise<OrderDeskParseResponse | null> {
    const textToParse =
      typeof payload === 'string'
        ? payload
        : payload && typeof payload === 'object'
        ? payload.rawText ?? rawOrderInput
        : rawOrderInput;
    const attachments =
      payload && typeof payload === 'object' && Array.isArray(payload.attachments)
        ? payload.attachments
        : [];
    if (!String(textToParse || '').trim() && attachments.length === 0) {
      showToast('Enter an order note, record voice, or attach an order image/PDF first.');
      return null;
    }
    setBusyAction('gemma-parse');
    try {
      const res = await fetch('/api/v1/ai/parse-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: selectedCustomerId,
          rawText: textToParse,
          attachments
        })
      });
      const json = await res.json();
      if (json.aiQuota) {
        setBootData((prev) => (prev ? { ...prev, aiQuota: json.aiQuota } : prev));
      }
      if (!res.ok || json.status === 'error') {
        showToast(json.message || 'Unable to parse order with Order Desk AI.');
        return json;
      }
      if (json.status === 'ok' && Array.isArray(json.parsedItems)) {
        setGemmaLines(json.parsedItems);
        showToast(
          `Order Desk matched ${json.parsedItems.length} item(s) against ${
            bootData?.organization?.name || 'organization'
          } inventory (${json.latencyMs || 0}ms).`
        );
        return json;
      }
      return json;
    } catch (err) {
      console.error(err);
      showToast('Network error while parsing order.');
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSelectDisambiguatedSku(line: ParsedGemmaLine, chosenProd: ProductItem) {
    setGemmaLines((prev) =>
      prev.map((l) =>
        l.id === line.id
          ? {
              ...l,
              selectedSku: chosenProd.sku,
              status: 'RESOLVED_BY_ALIAS'
            }
          : l
      )
    );

    const rawTermToLearn = (line.normalizedTerm || line.rawPhrase || 'small fans')
      .toLowerCase()
      .trim();

    try {
      const res = await fetch('/api/v1/customers/alias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: selectedCustomerId,
          rawTerm: rawTermToLearn,
          resolvedSku: chosenProd.sku
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
      }
    } catch {
      // ignore
    }

    showToast(
      `Locked ${chosenProd.sku} (${chosenProd.title}) for "${rawTermToLearn}" & saved to ${activeCustomer?.name} alias memory.`
    );
  }

  async function handleDeleteAlias(aliasKey: string) {
    try {
      const res = await fetch('/api/v1/customers/alias', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aliasKey })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`Removed learned SKU alias "${aliasKey}".`);
      }
    } catch (err) {
      console.error(err);
    }
  }

  function handlePushGemmaItemsToCart() {
    if (!bootData) return;
    const toAdd: CartLineItem[] = [];
    const tier = activeCustomer?.tier || activeCustomer?.priceTier || 'STANDARD';

    for (const line of gemmaLines) {
      const targetSku = line.selectedSku || line.candidates[0]?.sku;
      if (!targetSku) continue;
      const prod = bootData.products.find((p) => p.sku === targetSku);
      if (!prod) continue;
      const onHand = Number(prod.onHandStockUnits ?? prod.vanStockUnits ?? 0);
      const equiv =
        line.requestedUom === 'CASE'
          ? line.requestedQty * prod.casePackQty
          : line.requestedQty;
      const rawPrice =
        line.requestedUom === 'CASE' ? prod.casePriceTtd : prod.unitPriceTtd;

      toAdd.push({
        id: `cart-gemma-${Date.now()}-${prod.sku}`,
        sku: prod.sku,
        title: prod.title,
        image: prod.image,
        color: prod.colors[0] || 'Standard',
        uom: line.requestedUom,
        qty: line.requestedQty,
        casePackQty: prod.casePackQty,
        unitPriceBaseTtd: getDiscountedPriceTtd(rawPrice, tier),
        holdForCustomer: false,
        requestedWorkflow:
          equiv <= onHand ? 'WF1_ON_HAND_IMMEDIATE' : 'WF2_WAREHOUSE_QUOTE'
      });
    }

    setCartLines(toAdd);
    setRepSubTab('cart');
    showToast(`Pushed ${toAdd.length} verified Gemma 4 items to Hybrid Split Checkout.`);
  }

  // Split Checkout with Strict WF1 Immediate Receipt vs. WF2/WF3 Warehouse Quote Isolation
  async function handleExecuteSplitCheckout(options: {
    paymentMethod: ImmediatePaymentTender;
    paymentReference?: string;
    customerSignatureName: string;
    customerSignatureDataUrl?: string;
    notes: string;
  }) {
    if (cartLines.length === 0) {
      showToast('Add at least one item to the cart first.');
      return;
    }

    const idempotencyKey = generateUuidV7();
    const orgTaxRate = bootData?.organization?.taxRate ?? 0.125;

    if (offlineMode) {
      const queuedEntry: OfflineQueuedOrder = {
        idempotencyKey,
        customerId: selectedCustomerId,
        customerName: activeCustomer?.name || 'Bess Hardware',
        currency,
        createdAt: new Date().toISOString(),
        lines: cartLines,
        paymentMethod: options.paymentMethod,
        paymentReference: options.paymentReference,
        customerSignatureName: options.customerSignatureName,
        customerSignatureDataUrl: options.customerSignatureDataUrl,
        notes: options.notes
      };
      setOfflineOutbox((prev) => [queuedEntry, ...prev]);

      const wf1Lines = liveSplitPreview.WF1_ON_HAND_IMMEDIATE;
      const quoteLines = [
        ...liveSplitPreview.WF2_WAREHOUSE_QUOTE,
        ...liveSplitPreview.WF3_BACKORDER_PO
      ];

      const provisionalQuotes: QuoteRecord[] = [];
      if (quoteLines.length > 0) {
        const quoteSubtotal =
          liveSplitPreview.totalsBaseTtd.WF2_WAREHOUSE_QUOTE +
          liveSplitPreview.totalsBaseTtd.WF3_BACKORDER_PO;
        const quoteVat = computeVatBreakdown(quoteSubtotal, orgTaxRate);
        provisionalQuotes.push({
          id: `OFFLINE-QUO-${Math.floor(100 + offlineOutbox.length)}`,
          idempotencyKey,
          customerId: selectedCustomerId,
          customerName: activeCustomer?.name || 'Bess Hardware',
          repName: currentUser?.name || 'Marcus Gordon (Field Rep)',
          workflow: 'WF2_WAREHOUSE_QUOTE',
          status: 'QUEUED_OFFLINE_OUTBOX',
          createdAt: new Date().toISOString(),
          reservationExpiresAt: new Date(Date.now() + 86400000).toISOString(),
          currency,
          totalBaseTtd: quoteSubtotal,
          taxRate: quoteVat.taxRate,
          vatAmountTtd: quoteVat.vatAmountTtd,
          totalWithVatTtd: quoteVat.totalWithVatTtd,
          settlementTerms: 'NET_TERMS',
          notes: options.notes,
          lines: quoteLines.map((l) => ({
            sku: l.sku,
            title: l.title,
            color: l.color,
            uom: l.uom,
            qty: l.qty,
            unitEquivQty: l.unitEquivalentQty,
            unitPriceBaseTtd: l.unitPriceBaseTtd,
            lineTotalBaseTtd: l.lineTotalBaseTtd
          }))
        });
      }

      if (wf1Lines.length > 0) {
        const rcpSubtotal = liveSplitPreview.totalsBaseTtd.WF1_ON_HAND_IMMEDIATE;
        const rcpVat = computeVatBreakdown(rcpSubtotal, orgTaxRate);
        const provisionalReceipt: OnHandReceiptRecord = {
          id: `OFFLINE-ORD-${Math.floor(100 + offlineOutbox.length)}`,
          idempotencyKey,
          customerId: selectedCustomerId,
          customerName: activeCustomer?.name || 'Bess Hardware',
          repName: currentUser?.name || 'Marcus Gordon (Field Rep)',
          workflow: 'WF1_ON_HAND_IMMEDIATE',
          status: 'QUEUED_OFFLINE_OUTBOX',
          createdAt: new Date().toISOString(),
          currency,
          totalBaseTtd: rcpSubtotal,
          taxRate: rcpVat.taxRate,
          vatAmountTtd: rcpVat.vatAmountTtd,
          totalWithVatTtd: rcpVat.totalWithVatTtd,
          paymentMethod: options.paymentMethod,
          paymentReference: options.paymentReference,
          customerSignatureName: options.customerSignatureName,
          customerSignatureDataUrl: options.customerSignatureDataUrl,
          deliveryNotes: options.notes,
          lines: wf1Lines.map((l) => ({
            sku: l.sku,
            title: l.title,
            color: l.color,
            uom: l.uom,
            qty: l.qty,
            unitEquivQty: l.unitEquivalentQty,
            unitPriceBaseTtd: l.unitPriceBaseTtd,
            lineTotalBaseTtd: l.lineTotalBaseTtd
          }))
        };
        setCompanionQuotesForReceipt(provisionalQuotes);
        setActiveReceiptModal(provisionalReceipt);
      } else if (provisionalQuotes.length > 0) {
        setSubmittedQuotesModal(provisionalQuotes);
      }

      setCartLines([]);
      showToast(
        `Queued order (${idempotencyKey}) in local Offline Outbox. Toggle Online to replay.`
      );
      return;
    }

    setBusyAction('split-checkout');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }

      const res = await fetch('/api/v1/orders/split', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customerId: selectedCustomerId,
          currency,
          idempotencyKey,
          lines: cartLines,
          paymentMethod: options.paymentMethod,
          paymentReference: options.paymentReference,
          customerSignatureName: options.customerSignatureName,
          customerSignatureDataUrl: options.customerSignatureDataUrl,
          notes: options.notes
        })
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok' || !json.data) {
        showToast(json.message || 'Unable to submit order.');
        return;
      }

      setBootData(json.data);
      trackSplitOrderSubmitted({
        idempotencyKey,
        customerId: selectedCustomerId,
        paymentTender: options.paymentMethod,
        wf1OnHandTotal: liveSplitPreview.totalsBaseTtd.WF1_ON_HAND_IMMEDIATE,
        wf2QuoteTotal:
          liveSplitPreview.totalsBaseTtd.WF2_WAREHOUSE_QUOTE +
          liveSplitPreview.totalsBaseTtd.WF3_BACKORDER_PO,
        grandTotal: liveSplitPreview.totalsBaseTtd.grandTotalBaseTtd
      });

      const receiptDoc: OnHandReceiptRecord | null =
        json.createdDocuments?.onHandReceipt || json.createdDocuments?.vanReceipt || null;
      const submittedQuotes: QuoteRecord[] = [
        json.createdDocuments?.warehouseQuote,
        json.createdDocuments?.backorderPoQuote
      ].filter(Boolean);

      setCartLines([]);

      if (receiptDoc) {
        setCompanionQuotesForReceipt(submittedQuotes);
        setActiveReceiptModal(receiptDoc);
      } else if (submittedQuotes.length > 0) {
        setSubmittedQuotesModal(submittedQuotes);
      }

      if (json.notification) {
        setNotifications((prev) => [json.notification, ...prev]);

        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          new Notification(json.notification.title, {
            body: json.notification.body,
            icon: '/assets/brand/meridian-logo-primary.svg'
          });
        }
      }

      const createdSummary = [
        receiptDoc?.id,
        ...submittedQuotes.map((q) => q.id)
      ]
        .filter(Boolean)
        .join(' + ');

      showToast(
        receiptDoc
          ? `Checkout Complete • Tax Receipt Ready (${createdSummary})`
          : `Warehouse Quote Submitted for Admin Approval (${createdSummary})`
      );
    } catch (err) {
      console.error(err);
      showToast('Network error while submitting order.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReplayOfflineOutbox() {
    if (offlineOutbox.length === 0) return;
    setBusyAction('replay-outbox');
    try {
      for (const item of offlineOutbox) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) {
          headers['Authorization'] = `Bearer ${authToken}`;
        }
        const res = await fetch('/api/v1/orders/split', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            customerId: item.customerId,
            currency: item.currency,
            idempotencyKey: item.idempotencyKey,
            lines: item.lines,
            paymentMethod: item.paymentMethod,
            paymentReference: item.paymentReference,
            offlineReplay: true,
            customerSignatureName: item.customerSignatureName,
            customerSignatureDataUrl: item.customerSignatureDataUrl,
            notes: item.notes || 'Replayed from Offline Outbox Queue'
          })
        });
        const json = await res.json();
        if (json.status === 'ok' && json.data) {
          setBootData(json.data);
        }
      }
      const count = offlineOutbox.length;
      setOfflineOutbox([]);
      setOfflineMode(false);
      showToast(`Replayed ${count} queued offline order(s) with UUIDv7 idempotency protection.`);
    } catch (err) {
      console.error(err);
    } finally {
      setBusyAction(null);
    }
  }

  // Rep On-Hand Custody Handlers
  async function handleReceiveInTransit(transferId: string, sku: string) {
    setBusyAction(`receive-${transferId}`);
    try {
      const res = await fetch('/api/v1/inventory/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation: 'RECEIVE_IN_TRANSIT',
          transferId,
          sku
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`Confirmed physical receipt of ${sku} into Items on Hand custody.`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRequestRestock(sku: string, unitQty: number, notes: string) {
    setBusyAction(`restock-${sku}`);
    try {
      const res = await fetch('/api/v1/inventory/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation: 'REQUEST_ON_HAND_RESTOCK',
          sku,
          unitQty,
          notes
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`Submitted restock request for ${unitQty}u of ${sku} to Pt. Lisas Warehouse.`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSubmitCycleCount(
    sku: string,
    actualOnHandUnits: number,
    notes: string
  ) {
    setBusyAction(`cycle-${sku}`);
    try {
      const res = await fetch('/api/v1/inventory/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation: 'ON_HAND_CYCLE_COUNT',
          sku,
          actualOnHandUnits,
          notes
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(
          `Logged physical cycle count for ${sku}: ${actualOnHandUnits} units on hand (Delta: ${
            json.deltaUnits >= 0 ? `+${json.deltaUnits}` : json.deltaUnits
          }).`
        );
      }
    } finally {
      setBusyAction(null);
    }
  }

  // Rep Customer Creation Handler
  async function handleCreateCustomer(payload: {
    name: string;
    tier: string;
    preferredCurrency: CurrencyCode;
    creditLimitTtd: number;
    paymentTerms: string;
    contactPerson: string;
    phone: string;
    address: string;
  }) {
    setBusyAction('create-customer');
    try {
      const res = await fetch('/api/v1/customers/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_CUSTOMER',
          ...payload
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        if (json.customer?.id) {
          setSelectedCustomerId(json.customer.id);
          setCurrency(json.customer.preferredCurrency);
        }
        showToast(`Created B2B account "${payload.name}" & synced Customer record.`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  // Admin Portal Handlers
  async function handleApproveQuote(
    quoteId: string,
    adapter: 'QBO_OAUTH2' | 'QBD_CONDUCTOR',
    updatedLines?: OrderDocumentLine[],
    creditHoldOverride?: boolean,
    settlementTerms?: PaymentMethod
  ) {
    setBusyAction(`approve-${quoteId}`);
    try {
      const res = await fetch('/api/v1/quotes/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteId,
          targetAdapter: adapter,
          updatedLines,
          creditHoldOverride,
          settlementTerms
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(
          `Approved ${quoteId} → Converted to ${json.approvedQuote.poNumber} & pushed to QuickBooks.`
        );
      } else if (json.message) {
        showToast(`⚠️ ${json.message}`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRejectQuote(quoteId: string, rejectionReason: string) {
    setBusyAction(`reject-${quoteId}`);
    try {
      const res = await fetch('/api/v1/quotes/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quoteId, rejectionReason })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`Rejected ${quoteId} & released 24h warehouse soft reservation.`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleTransferInventory(payload: {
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
  }) {
    setBusyAction('transfer-stock');
    try {
      const res = await fetch('/api/v1/inventory/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          pushToQuickBooks: true
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`Inventory ledger updated (${payload.operation}) & synced to QuickBooks.`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUpsertProduct(
    productPayload: Partial<ProductItem> & { sku: string; title: string }
  ) {
    setBusyAction('upsert-product');
    try {
      const res = await fetch('/api/v1/products/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(productPayload)
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`Saved Master Catalog SKU ${productPayload.sku} (${productPayload.title}).`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleManageCustomerCredit(payload: {
    action: 'TOGGLE_CREDIT_HOLD' | 'UPDATE_CREDIT_LIMIT' | 'RECORD_PAYMENT';
    customerId: string;
    creditLimitTtd?: number;
    tier?: string;
    paymentAmountTtd?: number;
  }) {
    setBusyAction('manage-customer');
    try {
      const res = await fetch('/api/v1/customers/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`Updated customer account governance (${payload.action}).`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  // Super Admin Decision Handlers
  async function handleSuperAdminSignupDecision(
    requestId: string,
    decision: 'ACCEPT' | 'DENY',
    assignedRole?: UserRole,
    note?: string
  ) {
    setBusyAction(`decision-${requestId}`);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }
      const res = await fetch('/api/v1/super-admin/signups/decision', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          requestId,
          decision,
          assignedRole,
          decisionReason: note
        })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(
          `Sign-up request ${decision === 'ACCEPT' ? 'ACCEPTED' : 'DENIED'} for ${
            json.reviewedRequest?.email
          }`
        );
      } else {
        showToast(json.message || 'Error updating sign-up decision.');
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSuperAdminUserStatusChange(
    userId: string,
    status: AuthenticatedUser['status']
  ) {
    setBusyAction(`status-${userId}`);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }
      const res = await fetch('/api/v1/super-admin/users/status', {
        method: 'POST',
        headers,
        body: JSON.stringify({ userId, status })
      });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast(`User ${json.user?.email} account status updated to ${status}.`);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function handleMarkNotificationRead(notificationId: string) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }
      await fetch('/api/v1/notifications/read', {
        method: 'POST',
        headers,
        body: JSON.stringify({ notificationId })
      });
      setNotifications((prev) =>
        prev.map((n) =>
          n.id === notificationId
            ? { ...n, readBy: [...n.readBy, currentUser?.email || 'admin'] }
            : n
        )
      );
    } catch {
      // ignore
    }
  }

  function handleLoginSuccess(
    token: string,
    user: AuthenticatedUser,
    freshBootstrapData: MeridianBootstrapData
  ) {
    const prevOrgId = currentUser?.orgId || bootData?.organization?.id;
    setAuthToken(token);
    setCurrentUser(user);
    try {
      localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
      localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user));
      localStorage.setItem('meridian_session_user_v1', JSON.stringify(user));
    } catch {
      // ignore
    }
    if (prevOrgId && prevOrgId !== user.orgId) {
      setCartLines([]);
      setGemmaLines([]);
      setRawOrderInput('');
    }
    if (freshBootstrapData.customers?.length) {
      setSelectedCustomerId(freshBootstrapData.customers[0].id);
    }
    setBootData(freshBootstrapData);
    setNotifications(
      Array.isArray(freshBootstrapData.notifications) ? freshBootstrapData.notifications : []
    );
    setActiveRole(user.role);
    setActiveScreen('WORKSPACE');
    fetchNotifications(token);
    showToast(`Signed in as ${user.name} (${user.role.replace('_', ' ')})`);
  }

  async function handleSwitchRoleWithAuth(targetRole: UserRole) {
    if (targetRole === activeRole && currentUser?.role === targetRole) {
      return;
    }
    if (!ENABLE_DEMO_ROLE_SWITCH) {
      showToast('Role switching is disabled in release builds. Sign out to switch accounts.');
      return;
    }
    const roleCredentials: Record<UserRole, string> = {
      SUPER_ADMIN: 'hello@senmizu.com',
      ADMIN: 'mike190995@gmail.com',
      SALES_REP: 'mikerongordon@gmail.com'
    };
    const targetEmail = roleCredentials[targetRole];
    setBusyAction(`switch-role-${targetRole}`);
    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: targetEmail,
          password: 'mike32550964'
        })
      });
      const json = await res.json();
      if (res.ok && json.status === 'ok') {
        handleLoginSuccess(json.token, json.user, json.data);
        trackEvent('role_switched', { role: targetRole, email: targetEmail });
        return;
      }
      showToast(json.message || 'Unable to authenticate role switch.');
    } catch (err) {
      console.error('Role switch auth error:', err);
      showToast('Network error while switching accounts.');
    } finally {
      setBusyAction(null);
    }
  }

  function handleSignOut() {
    setAuthToken(null);
    setCurrentUser(null);
    setCartLines([]);
    setGemmaLines([]);
    setRawOrderInput('');
    setNotifications([]);
    clearOfflineSession();
    try {
      localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      localStorage.removeItem(AUTH_USER_STORAGE_KEY);
    } catch {
      // ignore
    }
    setActiveScreen('AUTH');
    showToast('Signed out of MERIDIAN Trade OS.');
  }

  async function handleDeleteAccount() {
    if (!authToken) {
      showToast('Sign in first to delete an account.');
      return;
    }
    setBusyAction('delete-account');
    try {
      const res = await fetch('/api/v1/auth/delete-account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        }
      });
      const json = await res.json();
      if (res.ok && json.status === 'ok') {
        setAuthToken(null);
        setCurrentUser(null);
        try {
          localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
          localStorage.removeItem(AUTH_USER_STORAGE_KEY);
        } catch {
          // ignore
        }
        setActiveScreen('AUTH');
        showToast(json.message || 'Account permanently deleted.');
      } else {
        showToast(json.message || 'Unable to delete account.');
      }
    } catch {
      showToast('Network error while contacting account deletion endpoint.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResetDemoDb() {
    setBusyAction('reset');
    try {
      const res = await fetch('/api/v1/reset', { method: 'POST' });
      const json = await res.json();
      if (json.status === 'ok' && json.data) {
        setBootData(json.data);
        showToast('Reset local persistent database to clean initial demo state.');
      }
    } finally {
      setBusyAction(null);
    }
  }

  // Render Privacy Policy Standalone View
  if (activeScreen === 'PRIVACY') {
    return (
      <PrivacyPolicyView
        onBack={() => setActiveScreen(authToken ? 'WORKSPACE' : 'AUTH')}
      />
    );
  }

  // Render Login & Signup Portal View
  if (activeScreen === 'AUTH') {
    return (
      <AuthPortalView
        onLoginSuccess={handleLoginSuccess}
        onOpenPrivacyPolicy={() => setActiveScreen('PRIVACY')}
      />
    );
  }

  if (loading || !bootData) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center p-6 bg-[#F8FAFC]">
        <div className="max-w-md w-full rounded-2xl bg-white border border-[#E2E8F0] shadow-sm p-8 text-center space-y-3 text-[#0F172A]">
          <img
            src="/assets/brand/meridian-logo-primary.svg"
            alt="MERIDIAN"
            className="w-14 h-14 mx-auto animate-pulse"
          />
          <div className="font-display font-extrabold text-lg text-[#0F172A]">
            Loading MERIDIAN Workspace...
          </div>
          <p className="text-xs text-[#475569]">
            Synchronizing catalog, buyer accounts, and custody balances.
          </p>
        </div>
      </div>
    );
  }

  const pendingQuotesCount = bootData.quotes.filter((q) => q.status === 'PENDING_ADMIN').length;
  const pendingSignupsCount = (bootData.signupRequests || []).filter(
    (r) => r.status === 'PENDING_APPROVAL'
  ).length;
  const inTransitCount = (bootData.stockTransfers || []).filter(
    (t) => t.status === 'IN_TRANSIT_TO_REP'
  ).length;
  const unresolvedGemmaCount = gemmaLines.filter(
    (l) => l.status === 'AMBIGUOUS_NEEDS_SELECTION' && !l.selectedSku
  ).length;
  const quarantineCount = (bootData.quarantineRecords || []).filter(
    (r) => r.remainingUnits > 0
  ).length;

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] text-[#0F172A]">
      {/* Toast Notification Pill (positioned clear of mobile bottom navigation dock) */}
      {toastMessage && (
        <div
          className="fixed inset-x-4 md:inset-x-auto md:bottom-5 md:right-5 z-50 max-w-md glass-island rounded-2xl px-4 py-3 border-l-4 border-l-[#0F523E] shadow-xl flex items-center gap-3 pointer-events-none"
          style={{
            bottom: 'calc(5.25rem + var(--meridian-safe-bottom))'
          }}
        >
          <span className="w-6 h-6 rounded-full bevel-emerald text-xs font-bold flex items-center justify-center shrink-0">
            ✓
          </span>
          <span className="text-xs font-bold text-[#0F172A]">{toastMessage}</span>
        </div>
      )}

      {/* Printable 80mm On-Hand Receipt Modal */}
      <PrintableOnHandReceiptModal
        receipt={activeReceiptModal}
        companionQuotes={companionQuotesForReceipt}
        displayCurrency={currency}
        onClose={() => {
          setActiveReceiptModal(null);
          setCompanionQuotesForReceipt([]);
        }}
        onPreviewCompanionQuote={(quote) => setActivePoModal(quote)}
      />

      {/* Warehouse Quote Submitted Confirmation Modal (100% WF2/WF3 Carts) */}
      <QuoteSubmittedModal
        quotes={submittedQuotesModal}
        displayCurrency={currency}
        onClose={() => setSubmittedQuotesModal([])}
        onPreviewQuote={(quote) => setActivePoModal(quote)}
      />

      {/* Printable A4 Formal Purchase Order / Warehouse Quote Modal */}
      <PrintablePurchaseOrderModal
        quote={activePoModal}
        displayCurrency={currency}
        onClose={() => setActivePoModal(null)}
      />

      {/* Cmd+K Global Quick-Jump Command Palette Modal */}
      <CommandPaletteModal
        isOpen={isCmdPaletteOpen}
        data={bootData}
        currency={currency}
        activeRole={activeRole}
        demoRoleSwitchEnabled={ENABLE_DEMO_ROLE_SWITCH}
        onClose={() => setIsCmdPaletteOpen(false)}
        onNavigateRep={(sub) => {
          if (activeRole !== 'SALES_REP') {
            handleSwitchRoleWithAuth('SALES_REP');
          }
          setRepSubTab(sub);
          setIsCmdPaletteOpen(false);
        }}
        onNavigateAdmin={(sub) => {
          if (activeRole !== 'ADMIN') {
            handleSwitchRoleWithAuth('ADMIN');
          }
          setAdminSubTab(sub);
          setIsCmdPaletteOpen(false);
        }}
        onQuickAddProduct={(prod) => {
          handleQuickAddProduct(prod);
          setIsCmdPaletteOpen(false);
        }}
        onFocusProductInCatalog={(sku) => {
          setFocusedSku(sku);
          if (activeRole !== 'SALES_REP') {
            handleSwitchRoleWithAuth('SALES_REP');
          }
          setRepSubTab('catalog');
          setIsCmdPaletteOpen(false);
        }}
        onSelectCustomer={(customerId) => {
          handleSelectCustomer(customerId);
          setIsCmdPaletteOpen(false);
        }}
      />

      {/* App Shell & Role-Isolated Navigation */}
      <NavConceptsSandbox
        activeOption={navConcept}
        onChangeOption={setNavConcept}
        activeRole={activeRole}
        onChangeRole={(role) => {
          handleSwitchRoleWithAuth(role);
        }}
        repSubTab={repSubTab}
        onChangeRepSubTab={setRepSubTab}
        adminSubTab={adminSubTab}
        onChangeAdminSubTab={setAdminSubTab}
        superAdminSubTab={superAdminSubTab}
        onChangeSuperAdminSubTab={setSuperAdminSubTab}
        customers={bootData.customers}
        selectedCustomerId={selectedCustomerId}
        onSelectCustomer={handleSelectCustomer}
        currency={currency}
        onChangeCurrency={setCurrency}
        clientPrivacyMode={clientPrivacyMode}
        onTogglePrivacy={() => setClientPrivacyMode((p) => !p)}
        offlineMode={offlineMode}
        onToggleOffline={() => setOfflineMode((o) => !o)}
        offlineOutboxCount={offlineOutbox.length}
        onReplayOutbox={handleReplayOfflineOutbox}
        onResetDb={handleResetDemoDb}
        onOpenCmdPalette={() => setIsCmdPaletteOpen(true)}
        cartLinesCount={cartLines.length}
        pendingQuotesCount={pendingQuotesCount}
        pendingSignupsCount={pendingSignupsCount}
        inTransitCount={inTransitCount}
        unresolvedGemmaCount={unresolvedGemmaCount}
        quarantineCount={quarantineCount}
        switchingRole={Boolean(busyAction && busyAction.startsWith('switch-role-'))}
        currentUserEmail={
          currentUser?.email ||
          (activeRole === 'SUPER_ADMIN'
            ? 'admin@meridian.app'
            : activeRole === 'ADMIN'
            ? 'mike190995@gmail.com'
            : 'mikerongordon@gmail.com')
        }
        currentUserName={
          currentUser?.name ||
          (activeRole === 'SUPER_ADMIN'
            ? 'Meridian Platform Admin'
            : activeRole === 'ADMIN'
            ? 'Michael Admin'
            : 'Marcus Gordon')
        }
        currentUserOrgName={currentUser?.organizationName || 'CaribTrade Wholesale Ltd.'}
        notifications={notifications}
        onMarkNotificationRead={handleMarkNotificationRead}
        onOpenPrivacyPolicy={() => setActiveScreen('PRIVACY')}
        onSignOut={handleSignOut}
        onDeleteAccount={handleDeleteAccount}
        demoRoleSwitchEnabled={ENABLE_DEMO_ROLE_SWITCH}
      >
        {activeRole === 'SUPER_ADMIN' ? (
          <SuperAdminPortalTab
            signupRequests={bootData.signupRequests || []}
            allUsers={bootData.users || []}
            organizations={bootData.organizations || []}
            auditLogs={bootData.platformAuditLog || []}
            activeSubTab={superAdminSubTab}
            onChangeSubTab={setSuperAdminSubTab}
            onSignupDecision={handleSuperAdminSignupDecision}
            onUserStatusChange={handleSuperAdminUserStatusChange}
          />
        ) : activeRole === 'SALES_REP' ? (
          <>
            {repSubTab === 'catalog' && (
              <RepCatalogView
                products={bootData.products}
                activeCustomer={activeCustomer}
                currency={currency}
                clientPrivacyMode={clientPrivacyMode}
                focusedSku={focusedSku}
                onSelectFocusedSku={setFocusedSku}
                onAddLinesToCart={handleAddLinesToCart}
                onLoadSuggestedReorder={() => handleLoadSuggestedReorderForCustomer()}
              />
            )}

            {repSubTab === 'ai-intake' && (
              <RepAiIntakeView
                activeCustomer={activeCustomer}
                organizationName={bootData.organization.name}
                organizationProductCount={bootData.products.length}
                aiConfigured={bootData.aiConfigured}
                currency={currency}
                offlineMode={offlineMode}
                rawOrderInput={rawOrderInput}
                onChangeRawOrderInput={setRawOrderInput}
                gemmaLines={gemmaLines}
                onUpdateGemmaLines={setGemmaLines}
                skuAliases={bootData.skuAliases}
                busyAction={busyAction}
                onRunGemmaParser={handleRunGemmaParser}
                onSelectDisambiguatedSku={handleSelectDisambiguatedSku}
                onDeleteAlias={handleDeleteAlias}
                onPushVerifiedToCart={handlePushGemmaItemsToCart}
              />
            )}

            {repSubTab === 'on-hand' && (
              <RepOnHandView
                data={bootData}
                currency={currency}
                clientPrivacyMode={clientPrivacyMode}
                busyAction={busyAction}
                onQuickAddProduct={handleQuickAddProduct}
                onReceiveInTransit={handleReceiveInTransit}
                onRequestRestock={handleRequestRestock}
                onSubmitCycleCount={handleSubmitCycleCount}
              />
            )}

            {repSubTab === 'customers' && (
              <RepCustomersView
                mode="SALES_REP"
                data={bootData}
                selectedCustomerId={selectedCustomerId}
                currency={currency}
                busyAction={busyAction}
                onSelectCustomer={handleSelectCustomer}
                onStartReorderForCustomer={(cust) => {
                  if (cust.reorderPrediction) {
                    handleLoadSuggestedReorderForCustomer(cust);
                  } else {
                    handleSelectCustomer(cust.id);
                    setRepSubTab('catalog');
                  }
                }}
                onCreateCustomer={handleCreateCustomer}
                onPreviewReceipt={(rcp) => {
                  setCompanionQuotesForReceipt([]);
                  setActiveReceiptModal(rcp);
                }}
              />
            )}

            {repSubTab === 'cart' && (
              <RepCartAndOrdersView
                bootData={bootData}
                activeCustomer={activeCustomer}
                currency={currency}
                cartLines={cartLines}
                onUpdateCartLines={setCartLines}
                liveSplitPreview={liveSplitPreview}
                offlineMode={offlineMode}
                busyAction={busyAction}
                onExecuteSplitCheckout={handleExecuteSplitCheckout}
                onOpenReceiptModal={(rcp) => {
                  setCompanionQuotesForReceipt([]);
                  setActiveReceiptModal(rcp);
                }}
                onOpenPoModal={(quote) => setActivePoModal(quote)}
                onSwitchToAdminQuotes={() => {
                  handleSwitchRoleWithAuth('ADMIN');
                  setAdminSubTab('quotes');
                }}
                onShowToast={showToast}
              />
            )}
          </>
        ) : (
          <AdminCommandCenterTab
            data={bootData}
            currency={currency}
            activeSubTab={adminSubTab}
            onChangeSubTab={setAdminSubTab}
            busyAction={busyAction}
            offlineMode={offlineMode}
            selectedCustomerId={selectedCustomerId}
            onSelectCustomer={handleSelectCustomer}
            onStartReorderForCustomer={(cust) =>
              handleLoadSuggestedReorderForCustomer(cust)
            }
            onCreateCustomer={handleCreateCustomer}
            onPreviewReceipt={(rcp) => {
              setCompanionQuotesForReceipt([]);
              setActiveReceiptModal(rcp);
            }}
            onApproveQuote={handleApproveQuote}
            onRejectQuote={handleRejectQuote}
            onPreviewPurchaseOrder={(q) => setActivePoModal(q)}
            onTransferInventory={handleTransferInventory}
            onUpsertProduct={handleUpsertProduct}
            onManageCustomerCredit={handleManageCustomerCredit}
            onDataUpdated={(updated, msg) => {
              setBootData(updated);
              showToast(msg);
            }}
            onShowToast={showToast}
          />
        )}
      </NavConceptsSandbox>
    </div>
  );
}
