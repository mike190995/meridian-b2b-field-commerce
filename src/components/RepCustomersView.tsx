import React, { useMemo, useState } from 'react';
import {
  CurrencyCode,
  CustomerAccount,
  MeridianBootstrapData,
  OnHandReceiptRecord
} from '../types';
import {
  formatCurrency,
  getCustomerTierBadgeLabel
} from '../domain/currency-uom.js';
import { useModalBackHandler } from '../hooks/useConnectivityAndIme';

interface RepCustomersViewProps {
  mode?: 'SALES_REP' | 'ADMIN';
  data: MeridianBootstrapData;
  selectedCustomerId: string;
  currency: CurrencyCode;
  busyAction: string | null;
  onSelectCustomer: (customerId: string) => void;
  onStartReorderForCustomer: (customer: CustomerAccount) => void;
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
  onManageCustomerCredit?: (payload: {
    action: 'TOGGLE_CREDIT_HOLD' | 'UPDATE_CREDIT_LIMIT' | 'RECORD_PAYMENT';
    customerId: string;
    creditLimitTtd?: number;
    tier?: string;
    paymentAmountTtd?: number;
  }) => Promise<void>;
}

export const RepCustomersView: React.FC<RepCustomersViewProps> = ({
  mode = 'SALES_REP',
  data,
  selectedCustomerId,
  currency,
  busyAction,
  onSelectCustomer,
  onStartReorderForCustomer,
  onCreateCustomer,
  onPreviewReceipt,
  onManageCustomerCredit
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [tierFilter, setTierFilter] = useState<string>('ALL');
  const [inspectedCustomerId, setInspectedCustomerId] = useState<string>(selectedCustomerId);
  const [isNewCustomerModalOpen, setIsNewCustomerModalOpen] = useState<boolean>(false);
  useModalBackHandler(isNewCustomerModalOpen, () => setIsNewCustomerModalOpen(false));

  // New Customer Form State (Admin Mode)
  const [newName, setNewName] = useState<string>('');
  const [newTier, setNewTier] = useState<string>('TIER_A_WHOLESALE');
  const [newCurrency, setNewCurrency] = useState<CurrencyCode>('TTD');
  const [newCreditLimit, setNewCreditLimit] = useState<number>(85000);
  const [newTerms, setNewTerms] = useState<string>('Net 30 Days');
  const [newContact, setNewContact] = useState<string>('');
  const [newPhone, setNewPhone] = useState<string>('');
  const [newAddress, setNewAddress] = useState<string>('');

  const filteredCustomers = useMemo(() => {
    return data.customers.filter((c) => {
      if (tierFilter === 'CREDIT_HOLD' && !c.creditHold) return false;
      if (tierFilter !== 'ALL' && tierFilter !== 'CREDIT_HOLD' && c.tier !== tierFilter) {
        return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        (c.contactPerson || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
      );
    });
  }, [data.customers, tierFilter, searchQuery]);

  const inspectedCustomer = useMemo(() => {
    return (
      data.customers.find((c) => c.id === inspectedCustomerId) ||
      data.customers.find((c) => c.id === selectedCustomerId) ||
      data.customers[0]
    );
  }, [data.customers, inspectedCustomerId, selectedCustomerId]);

  const customerReceipts = useMemo(() => {
    if (!inspectedCustomer) return [];
    const list = data.onHandReceipts || data.vanReceipts || [];
    return list.filter((r) => r.customerId === inspectedCustomer.id);
  }, [data.onHandReceipts, data.vanReceipts, inspectedCustomer]);

  const customerQuotes = useMemo(() => {
    if (!inspectedCustomer) return [];
    return (data.quotes || []).filter((q) => q.customerId === inspectedCustomer.id);
  }, [data.quotes, inspectedCustomer]);

  async function handleSubmitNewCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !onCreateCustomer) return;
    await onCreateCustomer({
      name: newName.trim(),
      tier: newTier,
      preferredCurrency: newCurrency,
      creditLimitTtd: Number(newCreditLimit) || 50000,
      paymentTerms: newTerms,
      contactPerson: newContact.trim() || 'Purchasing Manager',
      phone: newPhone.trim() || '+1 (868) 555-0140',
      address: newAddress.trim() || 'Industrial Estate, Trinidad'
    });
    setIsNewCustomerModalOpen(false);
    setNewName('');
    setNewContact('');
    setNewPhone('');
    setNewAddress('');
  }

  // ===========================================================================
  // SALES REP VIEW: STREAMLINED CLIENT DIRECTORY
  // ===========================================================================
  if (mode === 'SALES_REP') {
    return (
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="bezel-outer">
          <div className="bezel-inner p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-extrabold text-lg text-[#0F172A]">
                Client Directory ({filteredCustomers.length})
              </h2>
              <p className="text-xs text-[#475569]">
                Select an account to start an order or check contact details and restock cadence.
              </p>
            </div>

            <div className="relative min-w-[260px] flex-1 max-w-md">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search clients by name, contact person, or city..."
                className="w-full min-h-11 px-4 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#0F523E]"
              />
            </div>
          </div>
        </div>

        <div className="space-y-3">
          {filteredCustomers.map((cust) => {
            const isSelected = cust.id === selectedCustomerId;
            const daysSinceLast = cust.reorderPrediction?.daysOverdue ?? 7;

            return (
              <div
                key={cust.id}
                onClick={() => onSelectCustomer(cust.id)}
                className={`bezel-outer cursor-pointer transition-all ${
                  isSelected
                    ? 'ring-2 ring-[#0F523E]'
                    : 'hover:border-[#0F523E]/40'
                }`}
              >
                <div className="bezel-inner p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display font-extrabold text-base text-[#0F172A]">
                        {cust.name}
                      </h3>
                      {isSelected && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#0F523E] text-white font-mono text-[10px] font-extrabold">
                          ACTIVE CLIENT
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#475569]">
                      <span>
                        Contact: <strong className="text-[#0F172A]">{cust.contactPerson || 'Purchasing Desk'}</strong>
                      </span>
                      <span>
                        Phone: <span className="font-mono text-[#0F172A]">{cust.phone || '+1 (868) 665-4410'}</span>
                      </span>
                      <span>{cust.address || 'Trinidad & Tobago'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div className="px-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-right">
                      <div className="text-[10px] font-mono uppercase text-[#475569]">
                        Last Purchase
                      </div>
                      <div
                        className={`font-mono font-extrabold text-xs ${
                          daysSinceLast >= 14 ? 'text-[#B45309]' : 'text-[#0F523E]'
                        }`}
                      >
                        {daysSinceLast} days ago
                      </div>
                    </div>

                    {cust.reorderPrediction ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartReorderForCustomer(cust);
                        }}
                        className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
                      >
                        Start Order →
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectCustomer(cust.id);
                        }}
                        className={`min-h-11 px-4 rounded-xl text-xs font-extrabold cursor-pointer ${
                          isSelected ? 'bevel-dark' : 'bevel-slate'
                        }`}
                      >
                        {isSelected ? '✓ Selected' : 'Select Client'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ===========================================================================
  // ADMIN VIEW: FULL CLIENTS & CREDIT DOSSIER DASHBOARD
  // ===========================================================================
  return (
    <div className="space-y-5">
      {/* New B2B Customer Modal */}
      {isNewCustomerModalOpen && (
        <div
          onClick={() => setIsNewCustomerModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
        >
          <div onClick={(e) => e.stopPropagation()} className="bezel-outer w-full max-w-lg max-h-[88dvh] overflow-y-auto">
            <form onSubmit={handleSubmitNewCustomer} className="bezel-inner p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#0F523E] font-extrabold">
                    NEW B2B ACCOUNT
                  </span>
                  <h3 className="font-display font-extrabold text-lg text-[#0F172A]">
                    Register Wholesale Client
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsNewCustomerModalOpen(false)}
                  className="w-11 h-11 rounded-xl bevel-slate text-xs font-bold cursor-pointer flex items-center justify-center"
                >
                  ✕
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="font-bold text-[#0F172A] block mb-1">
                    Company / Trade Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g., Marabella Industrial Supply Ltd."
                    className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-medium text-[#0F172A]"
                  />
                </div>

                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">Pricing Tier</label>
                  <select
                    value={newTier}
                    onChange={(e) => setNewTier(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-bold text-[#0F172A]"
                  >
                    <option value="TIER_A_WHOLESALE">Tier A Wholesale (-5%)</option>
                    <option value="TIER_B_EXPORT">Tier B Export (-3%)</option>
                    <option value="STANDARD">Standard Trade (Net)</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">
                    Settlement Currency
                  </label>
                  <select
                    value={newCurrency}
                    onChange={(e) => setNewCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold text-[#0F172A]"
                  >
                    <option value="TTD">TTD (Trinidad &amp; Tobago)</option>
                    <option value="USD">USD (US Dollar)</option>
                    <option value="GYD">GYD (Guyana Dollar)</option>
                    <option value="XCD">XCD (Eastern Caribbean)</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">
                    Credit Limit (Base TTD)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={newCreditLimit}
                    onChange={(e) => setNewCreditLimit(Number(e.target.value))}
                    className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono font-bold text-[#0F172A]"
                  />
                </div>

                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">Payment Terms</label>
                  <select
                    value={newTerms}
                    onChange={(e) => setNewTerms(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-bold text-[#0F172A]"
                  >
                    <option value="Net 30 Days">Net 30 Days</option>
                    <option value="Net 15 Export">Net 15 Export</option>
                    <option value="COD / Immediate">COD / Immediate</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">Primary Buyer Contact</label>
                  <input
                    type="text"
                    value={newContact}
                    onChange={(e) => setNewContact(e.target.value)}
                    placeholder="e.g., Anil Ramsingh"
                    className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
                  />
                </div>

                <div>
                  <label className="font-bold text-[#0F172A] block mb-1">Phone / WhatsApp</label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="+1 (868) 658-1920"
                    className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-[#0F172A]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="font-bold text-[#0F172A] block mb-1">
                    Delivery Address
                  </label>
                  <input
                    type="text"
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="Street, Industrial Park, City"
                    className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setIsNewCustomerModalOpen(false)}
                  className="min-h-11 px-4 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyAction === 'create-customer'}
                  className="min-h-11 px-5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
                >
                  {busyAction === 'create-customer' ? 'Creating...' : 'Create B2B Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Search, Tier Filter & New Account Bar */}
      <div className="bezel-outer">
        <div className="bezel-inner p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search accounts by name, contact person, city, or phone..."
              className="w-full min-h-11 px-4 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-medium text-[#0F172A] focus:outline-none focus:border-[#0F523E]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="hardware-trough flex flex-wrap items-center gap-1">
              {[
                { id: 'ALL', label: 'All Accounts' },
                { id: 'TIER_A_WHOLESALE', label: 'Tier A (-5%)' },
                { id: 'TIER_B_EXPORT', label: 'Tier B (-3%)' },
                { id: 'CREDIT_HOLD', label: 'Credit Hold' }
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTierFilter(tab.id)}
                  className={`min-h-9 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                    tierFilter === tab.id ? 'bevel-dark' : 'text-[#475569]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {onCreateCustomer && (
              <button
                type="button"
                onClick={() => setIsNewCustomerModalOpen(true)}
                className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
              >
                + New B2B Account
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Split Layout: Left 7 Cols Account Cards + Right 5 Cols Credit & History Dossier */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-3">
          {filteredCustomers.map((cust) => {
            const isInspected = inspectedCustomer?.id === cust.id;
            const utilizationPct =
              cust.creditLimitTtd > 0
                ? Math.min(100, Math.round((cust.balanceTtd / cust.creditLimitTtd) * 100))
                : 0;
            const daysSinceLast = cust.reorderPrediction?.daysOverdue ?? 7;

            return (
              <div
                key={cust.id}
                onClick={() => setInspectedCustomerId(cust.id)}
                className={`bezel-outer cursor-pointer transition-all ${
                  isInspected
                    ? 'ring-2 ring-[#0F523E]'
                    : 'hover:border-[#0F523E]/40'
                }`}
              >
                <div className="bezel-inner p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display font-extrabold text-base text-[#0F172A]">
                          {cust.name}
                        </h3>
                        <span className="px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#10B981]/30 text-[#065F46] font-mono text-[10px] font-extrabold">
                          {getCustomerTierBadgeLabel(cust.tier)}
                        </span>
                        {cust.creditHold && (
                          <span className="px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#991B1B] border border-[#EF4444]/30 font-mono text-[10px] font-extrabold">
                            CREDIT HOLD
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#475569] mt-1">
                        {cust.contactPerson || 'Purchasing Manager'} • {cust.phone} • Last Purchase:{' '}
                        <strong className="text-[#0F172A]">{daysSinceLast}d ago</strong>
                      </div>
                    </div>

                    {onManageCustomerCredit && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onManageCustomerCredit({
                            action: 'TOGGLE_CREDIT_HOLD',
                            customerId: cust.id
                          });
                        }}
                        className={`min-h-10 px-3.5 rounded-xl text-xs font-extrabold cursor-pointer ${
                          cust.creditHold ? 'bevel-emerald' : 'bevel-slate'
                        }`}
                      >
                        {cust.creditHold ? 'Release Hold' : 'Place Hold'}
                      </button>
                    )}
                  </div>

                  {/* Credit Utilization Bar */}
                  <div className="space-y-1.5 bg-[#F8FAFC] p-3 rounded-xl border border-[#E2E8F0]">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-[#475569]">
                        Balance: <strong className="text-[#0F172A]">{formatCurrency(cust.balanceTtd, currency)}</strong> / Limit:{' '}
                        <strong className="text-[#0F172A]">{formatCurrency(cust.creditLimitTtd, currency)}</strong>
                      </span>
                      <span
                        className={`font-extrabold ${
                          utilizationPct >= 90 ? 'text-red-700' : 'text-[#0F523E]'
                        }`}
                      >
                        {utilizationPct}% Utilized
                      </span>
                    </div>
                    <div className="w-full h-2 bg-[#E2E8F0] rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          utilizationPct >= 90 ? 'bg-red-600' : 'bg-[#0F523E]'
                        }`}
                        style={{ width: `${utilizationPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Right 5 Cols: Client Account Dossier */}
        {inspectedCustomer && (
          <aside className="lg:col-span-5 lg:sticky lg:top-20 bezel-outer">
            <div className="bezel-inner p-5 space-y-4">
              <div className="border-b border-[#E2E8F0] pb-3">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#0F523E] font-extrabold">
                  CLIENT ACCOUNT DOSSIER
                </span>
                <h3 className="font-display font-extrabold text-lg text-[#0F172A]">
                  {inspectedCustomer.name}
                </h3>
                <p className="text-xs text-[#475569] mt-0.5">{inspectedCustomer.address}</p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs font-mono bg-[#F8FAFC] p-3.5 rounded-xl border border-[#E2E8F0]">
                <div>
                  <span className="text-[#475569] block text-[10px]">CONTACT PERSON</span>
                  <strong className="text-[#0F172A]">
                    {inspectedCustomer.contactPerson || 'Purchasing'}
                  </strong>
                </div>
                <div>
                  <span className="text-[#475569] block text-[10px]">PHONE</span>
                  <strong className="text-[#0F172A]">{inspectedCustomer.phone || 'N/A'}</strong>
                </div>
                <div>
                  <span className="text-[#475569] block text-[10px]">PAYMENT TERMS</span>
                  <strong className="text-[#0F172A]">{inspectedCustomer.paymentTerms}</strong>
                </div>
                <div>
                  <span className="text-[#475569] block text-[10px]">PREFERRED FX</span>
                  <strong className="text-[#0F523E]">{inspectedCustomer.preferredCurrency}</strong>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-mono uppercase text-[#475569] font-bold">
                  Account Receipts &amp; Quotes ({customerReceipts.length + customerQuotes.length})
                </div>
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {customerReceipts.map((rcp) => (
                    <div
                      key={rcp.id}
                      className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between text-xs font-mono"
                    >
                      <div>
                        <span className="font-extrabold text-[#0F523E]">{rcp.id}</span>
                        <span className="text-[#475569] block text-[10px]">
                          {new Date(rcp.createdAt).toLocaleDateString()} • {rcp.lines.length} items
                        </span>
                      </div>
                      {onPreviewReceipt && (
                        <button
                          type="button"
                          onClick={() => onPreviewReceipt(rcp)}
                          className="min-h-9 px-3 rounded-lg text-[10px] font-bold bevel-slate cursor-pointer"
                        >
                          Receipt
                        </button>
                      )}
                    </div>
                  ))}
                  {customerQuotes.map((q) => (
                    <div
                      key={q.id}
                      className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between text-xs font-mono"
                    >
                      <div>
                        <span className="font-extrabold text-[#B45309]">{q.id}</span>
                        <span className="text-[#475569] block text-[10px]">
                          {q.status} • {q.lines.length} items
                        </span>
                      </div>
                      <span className="font-bold text-[#0F172A]">
                        {formatCurrency(q.totalWithVatTtd ?? q.totalBaseTtd, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
