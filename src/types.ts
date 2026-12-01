export type CurrencyCode = 'TTD' | 'USD' | 'GYD' | 'XCD';
export type UomType = 'UNIT' | 'CASE';
export type WorkflowRoute =
  | 'WF1_ON_HAND_IMMEDIATE'
  | 'WF1_VAN_IMMEDIATE'
  | 'WF2_WAREHOUSE_QUOTE'
  | 'WF3_BACKORDER_PO';

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'SALES_REP';
export type RepSubTab = 'catalog' | 'ai-intake' | 'on-hand' | 'customers' | 'cart';
export type AdminSubTab = 'overview' | 'quotes' | 'inventory' | 'purchase-intake' | 'accounts-erp';
export type SuperAdminSubTab = 'signups' | 'users' | 'organizations' | 'audit';

export type ImmediatePaymentTender =
  | 'CASH_ON_DELIVERY'
  | 'COMPANY_CHEQUE'
  | 'BANK_WIRE_TRANSFER'
  | 'LINX_CARD';

export type PaymentMethod = ImmediatePaymentTender | 'NET_TERMS';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  orgId: string;
  organizationName: string;
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'DENIED' | 'SUSPENDED';
  assignedLocationId?: string;
  phone?: string;
  createdAt: string;
  lastLoginAt?: string;
}

export interface SignupRequestRecord {
  id: string;
  name: string;
  email: string;
  requestedRole: 'ADMIN' | 'SALES_REP';
  orgId: string;
  organizationName: string;
  phone: string;
  notes?: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'DENIED';
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  decisionReason?: string;
}

export interface OrgPushNotification {
  id: string;
  orgId: string;
  organizationName: string;
  targetRole: 'ADMIN';
  targetAdminEmails: string[];
  type: 'ORDER_CHECKOUT_SUBMITTED' | 'QUOTE_APPROVAL_REQUIRED' | 'RESTOCK_REQUESTED';
  title: string;
  body: string;
  createdAt: string;
  readBy: string[];
  orderSummary?: {
    receiptId?: string | null;
    quoteId?: string | null;
    backorderPoId?: string | null;
    customerId: string;
    customerName: string;
    repEmail: string;
    repName: string;
    totalBaseTtd: number;
    currency: CurrencyCode;
    requiresAdminApproval: boolean;
  };
}

export interface TenantOrganizationSummary {
  id: string;
  name: string;
  homeCurrency: CurrencyCode;
  taxRate: number;
  quickbooksCompanyName: string;
  status: 'ACTIVE' | 'PROVISIONING';
  activeUsersCount: number;
  productsCount: number;
  createdAt: string;
}

export interface PlatformAuditEntry {
  id: string;
  timestamp: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  target: string;
  details: string;
}

export interface ProductItem {
  sku: string;
  title: string;
  category: string;
  image: string;
  unitPriceTtd: number;
  casePriceTtd: number;
  costPriceTtd?: number; // Strictly stripped for SALES_REP role
  casePackQty: number;
  moqUnits: number;
  colors: string[];
  dimensions: string;
  weightKg: string;
  specs: string;
  onHandStockUnits: number;
  vanStockUnits: number; // mirrored alias for backward compatibility
  warehouseStockUnits: number;
  reservedWarehouseUnits: number;
  damagedStockUnits?: number; // Strictly stripped for SALES_REP role
  reorderPointUnits?: number;
  keywords?: string[];
}

export interface CustomerAccount {
  id: string;
  name: string;
  tier: string;
  priceTier?: string;
  preferredCurrency: CurrencyCode;
  creditLimitTtd: number;
  balanceTtd: number;
  creditHold: boolean;
  paymentTerms: string;
  contactPerson?: string;
  phone?: string;
  address?: string;
  reorderPrediction?: {
    daysOverdue: number;
    summary: string;
    suggestedItems: Array<{ sku: string; uom: UomType; qty: number }>;
  };
}

export interface CartLineItem {
  id: string;
  sku: string;
  title: string;
  image: string;
  color: string;
  uom: UomType;
  qty: number;
  casePackQty: number;
  unitPriceBaseTtd: number;
  holdForCustomer: boolean;
  requestedWorkflow?: WorkflowRoute;
}

export interface OrderDocumentLine {
  sku: string;
  title: string;
  color?: string;
  uom: UomType;
  qty: number;
  unitEquivQty: number;
  unitPriceBaseTtd: number;
  lineTotalBaseTtd: number;
}

export interface QuoteRecord {
  id: string;
  orgId?: string;
  idempotencyKey?: string;
  customerId: string;
  customerName: string;
  repName: string;
  repEmail?: string;
  workflow: WorkflowRoute;
  status:
    | 'PENDING_ADMIN'
    | 'APPROVED_PO_SENT'
    | 'APPROVED_CONVERTED_TO_PO'
    | 'REJECTED'
    | 'QUEUED_OFFLINE_OUTBOX';
  createdAt: string;
  reservationExpiresAt: string;
  expiresAt?: string;
  approvedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  poNumber?: string;
  quickbooksDocId?: string;
  paymentTerms?: string;
  settlementTerms?: PaymentMethod;
  creditHoldOverride?: boolean;
  currency: CurrencyCode;
  totalBaseTtd: number;
  taxRate?: number;
  vatAmountTtd?: number;
  totalWithVatTtd?: number;
  notes: string;
  lines: OrderDocumentLine[];
}

export interface OnHandReceiptRecord {
  id: string;
  orgId?: string;
  idempotencyKey: string;
  customerId: string;
  customerName: string;
  repName: string;
  repEmail?: string;
  workflow: 'WF1_ON_HAND_IMMEDIATE' | 'WF1_VAN_IMMEDIATE';
  status: string;
  createdAt: string;
  currency: CurrencyCode;
  totalBaseTtd: number;
  taxRate?: number;
  vatAmountTtd?: number;
  totalWithVatTtd?: number;
  totalDisplay?: number;
  paymentMethod?: PaymentMethod | string;
  paymentReference?: string;
  coercedFromOfflineNetTerms?: boolean;
  customerSignatureName?: string;
  customerSignatureDataUrl?: string;
  deliveryNotes?: string;
  lines: OrderDocumentLine[];
}

export type VanReceiptRecord = OnHandReceiptRecord;

export interface QuickBooksSyncEntry {
  id: string;
  entityType: string;
  sourceRef: string;
  customerName: string;
  targetSystem: 'QBO_OAUTH2' | 'QBD_CONDUCTOR';
  qbDocNumber: string;
  amountBaseTtd: number;
  status: string;
  syncedAt: string;
  latencyMs: number;
}

export interface StagedSpecItem {
  sku: string;
  title: string;
  category: string;
  unitPriceTtd: number;
  casePriceTtd: number;
  casePackQty: number;
  moqUnits: number;
  dimensions: string;
  weightKg: string;
  specs: string;
  confidence: number;
  imported: boolean;
  onHandStockUnits?: number;
  warehouseStockUnits?: number;
}

export interface InventoryLedgerEntry {
  id: string;
  idempotencyKey: string;
  sku: string;
  productTitle: string;
  eventType:
    | 'SALE_ON_HAND'
    | 'QUOTE_RESERVE'
    | 'QUOTE_RELEASE'
    | 'PO_COMMIT'
    | 'WAREHOUSE_TO_ON_HAND'
    | 'ON_HAND_RETURN_WAREHOUSE'
    | 'SUPPLIER_INTAKE_WAREHOUSE'
    | 'ON_HAND_CYCLE_COUNT'
    | 'PURCHASE_INTAKE_GOOD'
    | 'PURCHASE_INTAKE_DAMAGED'
    | 'QUARANTINE_RESTORE_SELLABLE'
    | 'QUARANTINE_WRITE_OFF';
  deltaOnHandUnits: number;
  deltaWarehouseUnits: number;
  deltaReservedUnits: number;
  deltaDamagedUnits?: number;
  actorName: string;
  referenceId: string;
  createdAt: string;
  notes?: string;
}

export interface QuarantineRecord {
  id: string;
  orgId: string;
  sku: string;
  productTitle: string;
  supplierName: string;
  invoiceNumber: string;
  receivedAt: string;
  initialDamagedUnits: number;
  remainingUnits: number;
  unitCostBaseTtd: number;
  conditionNotes: string;
  status: 'OPEN' | 'RESOLVED_RESTORED' | 'RESOLVED_WRITTEN_OFF' | 'PARTIAL';
  resolutions: Array<{
    id: string;
    idempotencyKey?: string;
    action: 'RESTORE_SELLABLE' | 'WRITE_OFF_CLAIM';
    qtyUnits: number;
    notes: string;
    actorEmail: string;
    resolvedAt: string;
  }>;
}

export interface StagedPurchaseLine {
  lineId: string;
  matchType: 'EXISTING_SKU' | 'NEW_SKU';
  matchedSku: string;
  title: string;
  category: string;
  uom: UomType;
  casePackQty: number;
  billedQty: number;
  goodReceivedQty: number;
  damagedReceivedQty: number;
  damageConditionNotes: string;
  unitCostBaseTtd: number;
  suggestedUnitPriceTtd: number;
  confidence: number;
  selected: boolean;
}

export interface PhotoMatchProposal {
  photoIndex: number;
  fileName: string;
  previewDataUrl: string;
  matchedSku: string | null;
  matchedBy: 'FILENAME_LOCAL' | 'GEMINI_VISION' | 'MANUAL';
  confidence: number;
  approved: boolean;
}

export interface AiQuotaInfo {
  month: string;
  used: number;
  limit: number;
  remaining: number;
}

export interface StockTransferRequest {
  id: string;
  sku: string;
  productTitle: string;
  requestedByRep: string;
  unitQty: number;
  direction: 'WAREHOUSE_TO_ON_HAND' | 'ON_HAND_RETURN_WAREHOUSE';
  status: 'REQUESTED_BY_REP' | 'IN_TRANSIT_TO_REP' | 'COMPLETED';
  createdAt: string;
  updatedAt: string;
  notes?: string;
}

export interface MeridianBootstrapData {
  organization: {
    id: string;
    name: string;
    repName?: string;
    repVehicle?: string;
    homeCurrency: CurrencyCode;
    taxRate: number;
    quickbooksMode: string;
    quickbooksCompanyName: string;
    lastCatalogWatermark: string;
  };
  viewerRole?: UserRole;
  locations: Array<{ id: string; name: string; type: string; code: string }>;
  customers: CustomerAccount[];
  skuAliases: Record<string, string>;
  products: ProductItem[];
  quotes: QuoteRecord[];
  onHandReceipts: OnHandReceiptRecord[];
  vanReceipts: OnHandReceiptRecord[];
  quickbooksSyncLog: QuickBooksSyncEntry[];
  stagedSpecItems: StagedSpecItem[];
  inventoryLedger: InventoryLedgerEntry[];
  stockTransfers: StockTransferRequest[];
  quarantineRecords?: QuarantineRecord[];
  aiConfigured?: boolean;
  driveConfigured?: boolean;
  aiQuota?: AiQuotaInfo;
  notifications?: OrgPushNotification[];
  signupRequests?: SignupRequestRecord[];
  users?: AuthenticatedUser[];
  organizations?: TenantOrganizationSummary[];
  platformAuditLog?: PlatformAuditEntry[];
  firestoreMetadata?: {
    projectId?: string;
    databaseId?: string;
    status: string;
    lastCloudSyncAt: string | null;
  };
}

export interface OrderDeskAttachmentInput {
  id?: string;
  name: string;
  mimeType: string;
  dataUrl?: string;
  textContent?: string;
  sizeBytes?: number;
  durationSec?: number;
  sourceKind?: 'CAMERA' | 'IMAGE' | 'PDF' | 'VOICE_RECORDING' | 'AUDIO_FILE' | 'TEXT_FILE';
}

export interface OrderDeskParsedLine {
  id: string;
  rawPhrase: string;
  normalizedTerm: string;
  requestedQty: number;
  requestedUom: UomType;
  status: 'AMBIGUOUS_NEEDS_SELECTION' | 'VERIFIED_HIGH_CONFIDENCE' | 'RESOLVED_BY_ALIAS';
  selectedSku: string | null;
  candidates: ProductItem[];
}

export interface OrderDeskParseResponse {
  ok?: boolean;
  status: string;
  modelUsed?: string;
  latencyMs?: number;
  transcript?: string;
  parsedItems: OrderDeskParsedLine[];
  unmatchedPhrases?: string[];
  orgScoped?: {
    orgId?: string;
    orgName?: string;
    catalogCount?: number;
  };
  aiQuota?: AiQuotaInfo;
  message?: string;
  code?: string;
}

export type FolderImportFileKind = 'image' | 'pdf' | 'audio' | 'text';

export interface DriveEntryItem {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  sizeBytes?: number;
  modifiedTime?: string;
  kind?: FolderImportFileKind;
}

export interface DriveConnectionStatus {
  configured: boolean;
  connected: boolean;
  email?: string;
  reason?: string;
}
