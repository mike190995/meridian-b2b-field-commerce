import React, { useState } from 'react';
import {
  AdminSubTab,
  CurrencyCode,
  CustomerAccount,
  OrgPushNotification,
  RepSubTab,
  SuperAdminSubTab,
  UserRole
} from '../types';
import { formatCurrency } from '../domain/currency-uom.js';
import {
  useImeKeyboardState,
  useModalBackHandler,
  useOnlineStatus
} from '../hooks/useConnectivityAndIme';

export type NavConceptOption = 'OPTION_1_LEFT_RAIL' | 'OPTION_2_FLOATING_DOCK' | 'OPTION_3_POS_CAPSULE';

interface AppShellProps {
  activeOption?: NavConceptOption;
  onChangeOption?: (opt: NavConceptOption) => void;
  activeRole: UserRole;
  onChangeRole: (role: UserRole) => void;
  repSubTab: RepSubTab;
  onChangeRepSubTab: (tab: RepSubTab) => void;
  adminSubTab: AdminSubTab;
  onChangeAdminSubTab: (tab: AdminSubTab) => void;
  superAdminSubTab: SuperAdminSubTab;
  onChangeSuperAdminSubTab: (tab: SuperAdminSubTab) => void;
  customers: CustomerAccount[];
  selectedCustomerId: string;
  onSelectCustomer: (id: string) => void;
  currency: CurrencyCode;
  onChangeCurrency: (c: CurrencyCode) => void;
  clientPrivacyMode: boolean;
  onTogglePrivacy: () => void;
  offlineMode: boolean;
  onToggleOffline: () => void;
  offlineOutboxCount: number;
  onReplayOutbox: () => void;
  onResetDb: () => void;
  onOpenCmdPalette: () => void;
  cartLinesCount: number;
  pendingQuotesCount: number;
  pendingSignupsCount?: number;
  inTransitCount: number;
  unresolvedGemmaCount: number;
  quarantineCount?: number;
  switchingRole?: boolean;
  currentUserEmail?: string;
  currentUserName?: string;
  currentUserOrgName?: string;
  notifications?: OrgPushNotification[];
  onMarkNotificationRead?: (id: string) => void;
  onOpenPrivacyPolicy?: () => void;
  onSignOut?: () => void;
  onDeleteAccount?: () => void;
  demoRoleSwitchEnabled?: boolean;
  children: React.ReactNode;
}

const REP_NAV_ITEMS: Array<{
  id: RepSubTab;
  shortLabel: string;
  fullLabel: string;
  iconPath: string;
}> = [
  {
    id: 'catalog',
    shortLabel: 'Catalog',
    fullLabel: 'Product Catalog',
    iconPath: 'M4 4h6v6H4V4zm10 0h6v6h-6V4zM4 14h6v6H4v-6zm10 0h6v6h-6v-6z'
  },
  {
    id: 'ai-intake',
    shortLabel: 'Desk',
    fullLabel: 'Order Desk',
    iconPath: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4'
  },
  {
    id: 'on-hand',
    shortLabel: 'On Hand',
    fullLabel: 'Items on Hand',
    iconPath: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4'
  },
  {
    id: 'customers',
    shortLabel: 'Clients',
    fullLabel: 'Customer Accounts',
    iconPath: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2m8-10a4 4 0 100-8 4 4 0 000 8zm8 2a3 3 0 100-6 3 3 0 000 6z'
  },
  {
    id: 'cart',
    shortLabel: 'Cart',
    fullLabel: 'Cart & Checkout',
    iconPath: 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2 5h12m-9 3a1 1 0 100-2 1 1 0 000 2zm8 0a1 1 0 100-2 1 1 0 000 2z'
  }
];

const ADMIN_NAV_ITEMS: Array<{
  id: AdminSubTab;
  shortLabel: string;
  fullLabel: string;
  iconPath: string;
}> = [
  {
    id: 'overview',
    shortLabel: 'Overview',
    fullLabel: 'Overview',
    iconPath: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z'
  },
  {
    id: 'quotes',
    shortLabel: 'Quotes',
    fullLabel: 'Quote Approvals',
    iconPath: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z'
  },
  {
    id: 'inventory',
    shortLabel: 'Inventory',
    fullLabel: 'Master Inventory',
    iconPath: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4'
  },
  {
    id: 'purchase-intake',
    shortLabel: 'Intake',
    fullLabel: 'Purchase Intake',
    iconPath: 'M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12'
  },
  {
    id: 'accounts-erp',
    shortLabel: 'Accounts',
    fullLabel: 'Accounts & ERP',
    iconPath: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2m8-10a4 4 0 100-8 4 4 0 000 8zm10 3l-3 3m0 0l-1.5-1.5M19 17l3-3'
  }
];

const SUPER_ADMIN_NAV_ITEMS: Array<{
  id: SuperAdminSubTab;
  shortLabel: string;
  fullLabel: string;
  iconPath: string;
}> = [
  {
    id: 'signups',
    shortLabel: 'Sign-Ups',
    fullLabel: 'Sign-Up Approvals',
    iconPath: 'M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z'
  },
  {
    id: 'users',
    shortLabel: 'Accounts',
    fullLabel: 'System Accounts',
    iconPath: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z'
  },
  {
    id: 'organizations',
    shortLabel: 'Tenants',
    fullLabel: 'Organizations',
    iconPath: 'M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4'
  },
  {
    id: 'audit',
    shortLabel: 'Audit Log',
    fullLabel: 'Audit Log',
    iconPath: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z'
  }
];

function NavSvgIcon({ path, className = 'w-4 h-4' }: { path: string; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

function formatRoleLabel(role: UserRole): string {
  if (role === 'SUPER_ADMIN') return 'Platform Admin';
  if (role === 'ADMIN') return 'Org Admin';
  return 'Sales Rep';
}

export function NavConceptsSandbox({
  activeRole,
  onChangeRole,
  repSubTab,
  onChangeRepSubTab,
  adminSubTab,
  onChangeAdminSubTab,
  superAdminSubTab,
  onChangeSuperAdminSubTab,
  customers,
  selectedCustomerId,
  onSelectCustomer,
  currency,
  onChangeCurrency,
  clientPrivacyMode,
  onTogglePrivacy,
  offlineMode,
  onToggleOffline,
  offlineOutboxCount,
  onReplayOutbox,
  onResetDb,
  onOpenCmdPalette,
  cartLinesCount,
  pendingQuotesCount,
  pendingSignupsCount = 0,
  inTransitCount,
  unresolvedGemmaCount,
  quarantineCount = 0,
  switchingRole = false,
  currentUserEmail = '',
  currentUserName = 'Team Member',
  currentUserOrgName = 'Meridian Workspace',
  notifications = [],
  onMarkNotificationRead,
  onOpenPrivacyPolicy,
  onSignOut,
  onDeleteAccount,
  demoRoleSwitchEnabled = false,
  children
}: AppShellProps) {
  const [railHovered, setRailHovered] = useState<boolean>(false);
  const [isWideDesktop, setIsWideDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [utilityDrawerOpen, setUtilityDrawerOpen] = useState<boolean>(false);
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState<boolean>(false);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsWideDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const railExpanded = isWideDesktop || railHovered;

  const isKeyboardOpen = useImeKeyboardState();
  const isBrowserOnline = useOnlineStatus();
  const effectiveOffline = offlineMode || !isBrowserOnline;

  useModalBackHandler(utilityDrawerOpen, () => setUtilityDrawerOpen(false));
  useModalBackHandler(notificationsOpen, () => setNotificationsOpen(false));

  const activeCustomer =
    customers.find((c) => c.id === selectedCustomerId) || customers[0];

  const unreadNotifications = notifications.filter(
    (n) => !n.readBy.includes(currentUserEmail)
  );

  function getBadgeCount(id: string): number {
    if (id === 'cart') return cartLinesCount;
    if (id === 'quotes') return pendingQuotesCount;
    if (id === 'signups') return pendingSignupsCount;
    if (id === 'on-hand') return inTransitCount;
    if (id === 'ai-intake') return unresolvedGemmaCount;
    if (id === 'inventory') return quarantineCount;
    return 0;
  }

  const navItems =
    activeRole === 'SUPER_ADMIN'
      ? SUPER_ADMIN_NAV_ITEMS
      : activeRole === 'ADMIN'
      ? ADMIN_NAV_ITEMS
      : REP_NAV_ITEMS;

  const activeTabId =
    activeRole === 'SUPER_ADMIN'
      ? superAdminSubTab
      : activeRole === 'ADMIN'
      ? adminSubTab
      : repSubTab;

  const activeTabInfo = navItems.find((i) => i.id === activeTabId) || navItems[0];

  function handleSelectTab(id: string) {
    if (activeRole === 'SUPER_ADMIN') {
      onChangeSuperAdminSubTab(id as SuperAdminSubTab);
    } else if (activeRole === 'ADMIN') {
      onChangeAdminSubTab(id as AdminSubTab);
    } else {
      onChangeRepSubTab(id as RepSubTab);
    }
  }

  return (
    <div className="min-h-[100dvh] flex bg-[#F8FAFC] text-[#0F172A]">
      {/* =====================================================================
          DESKTOP (>= 768px): PRECISION LEFT RAIL
          ===================================================================== */}
      <aside
        onMouseEnter={() => setRailHovered(true)}
        onMouseLeave={() => setRailHovered(false)}
        className={`hidden md:flex flex-col justify-between bg-white text-[#0F172A] border-r border-[#E2E8F0] transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] shrink-0 sticky top-0 h-[100dvh] z-30 ${
          railExpanded ? 'w-64 px-3.5 py-4' : 'w-[72px] px-2.5 py-4 items-center'
        }`}
      >
        <div className="space-y-4 w-full">
          <div className="flex items-center gap-3 px-1">
            <div className="w-10 h-10 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center shrink-0">
              <img
                src="/assets/brand/meridian-logo-primary.svg"
                alt="MERIDIAN"
                className="w-6 h-6 object-contain"
              />
            </div>
            {railExpanded && (
              <div className="overflow-hidden whitespace-nowrap min-w-0">
                <div className="font-display font-extrabold text-sm tracking-tight text-[#0F172A]">
                  MERIDIAN
                </div>
                <div className="font-mono text-[10px] font-bold text-[#0F523E] truncate">
                  {formatRoleLabel(activeRole).toUpperCase()}
                </div>
              </div>
            )}
          </div>

          <nav className="space-y-1 pt-3 border-t border-[#E2E8F0]">
            {navItems.map((item) => {
              const isActive = activeTabId === item.id;
              const badge = getBadgeCount(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  title={item.fullLabel}
                  className={`relative w-full min-h-[44px] flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                    isActive
                      ? 'bg-[#0F523E] text-white shadow-xs'
                      : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <NavSvgIcon path={item.iconPath} className="w-4 h-4 shrink-0" />
                    {railExpanded && (
                      <span className="whitespace-nowrap truncate">{item.fullLabel}</span>
                    )}
                  </div>
                  {badge > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] font-extrabold ${
                        !railExpanded ? 'absolute -top-1 -right-1' : ''
                      } ${
                        isActive
                          ? 'bg-white text-[#0F523E]'
                          : item.id === 'inventory'
                          ? 'bg-[#B45309] text-white'
                          : 'bg-[#0F523E] text-white'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 w-full pt-3 border-t border-[#E2E8F0]">
          {railExpanded && (
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-2.5 text-left">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="h-2 w-2 rounded-full bg-[#0F523E] shrink-0" />
                  <span className="text-xs font-bold text-[#0F172A] truncate">
                    {currentUserName.split(' (')[0]}
                  </span>
                </div>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="text-[11px] text-[#B91C1C] hover:underline font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Sign Out
                  </button>
                )}
              </div>
              <div className="mt-1 text-[11px] text-[#475569] truncate">
                {formatRoleLabel(activeRole)} • {currentUserOrgName}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setUtilityDrawerOpen(true)}
            title="Account, Currency & Session Menu"
            className="w-full min-h-[44px] flex items-center justify-center gap-2.5 px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] cursor-pointer"
          >
            <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            {railExpanded && <span className="whitespace-nowrap">Menu &amp; Settings</span>}
          </button>
        </div>
      </aside>

      {/* =====================================================================
          MAIN WORKSPACE COLUMN
          ===================================================================== */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#F8FAFC]">
        {/* Desktop Slim 56px Context Header */}
        <header className="hidden md:flex h-14 px-6 bg-white/95 backdrop-blur-md border-b border-[#E2E8F0] items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display font-extrabold text-base text-[#0F172A] truncate">
              {activeTabInfo?.fullLabel}
            </span>
            {activeRole === 'ADMIN' && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#F1F5F9] border border-[#E2E8F0] text-[#475569] text-xs font-semibold truncate max-w-[240px]">
                {currentUserOrgName}
              </span>
            )}
            {activeRole === 'SUPER_ADMIN' && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#F1F5F9] border border-[#E2E8F0] text-[#475569] text-xs font-semibold">
                Platform Governance
              </span>
            )}
            {activeRole === 'SALES_REP' && activeCustomer?.creditHold && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] font-mono text-[11px] font-bold">
                Credit Hold ({formatCurrency(activeCustomer.balanceTtd, currency)})
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Active Buyer Selector: Strictly Sales Rep Only */}
            {activeRole === 'SALES_REP' && customers.length > 0 && (
              <div className="flex items-center gap-2 bg-[#F8FAFC] px-3 min-h-[40px] rounded-xl border border-[#CBD5E1]">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    effectiveOffline ? 'bg-[#D97706]' : 'bg-[#0F523E]'
                  }`}
                />
                <span className="text-[11px] font-semibold text-[#64748B]">Buyer:</span>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => onSelectCustomer(e.target.value)}
                  aria-label="Active Buyer Account"
                  className="bg-transparent text-xs font-bold text-[#0F172A] focus:outline-none cursor-pointer max-w-[220px] truncate"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Quick Role Switcher Pills (Dev/QA builds only) */}
            {demoRoleSwitchEnabled && (
              <div className="hidden xl:flex items-center gap-1 rounded-xl bg-[#F1F5F9] p-1 border border-[#E2E8F0]">
                {(
                  [
                    { role: 'SALES_REP' as UserRole, label: 'Sales Rep' },
                    { role: 'ADMIN' as UserRole, label: 'Admin' },
                    { role: 'SUPER_ADMIN' as UserRole, label: 'Platform' }
                  ] as const
                ).map(({ role, label }) => {
                  const isCurrent = activeRole === role;
                  return (
                    <button
                      key={role}
                      type="button"
                      disabled={switchingRole}
                      onClick={() => onChangeRole(role)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                        isCurrent
                          ? 'bg-[#0F523E] text-white shadow-2xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {activeRole !== 'SUPER_ADMIN' && (
              <button
                type="button"
                onClick={() => {
                  const order: CurrencyCode[] = ['TTD', 'USD', 'GYD', 'XCD'];
                  const next = order[(order.indexOf(currency) + 1) % order.length];
                  onChangeCurrency(next);
                }}
                title="Cycle display currency (TTD / USD / GYD / XCD)"
                className="min-h-[40px] px-3 rounded-xl bg-[#ECFDF5] border border-[#0F523E]/20 text-[#0F523E] font-mono text-xs font-extrabold cursor-pointer hover:bg-[#D1FAE5]"
              >
                {currency}
              </button>
            )}

            {(activeRole === 'ADMIN' || activeRole === 'SUPER_ADMIN') && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  className="relative w-10 h-10 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#0F172A] cursor-pointer flex items-center justify-center"
                  title="Dispatch Alerts"
                  aria-label="Dispatch Alerts"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                    />
                  </svg>
                  {unreadNotifications.length > 0 && (
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-[#B91C1C] text-[9px] font-bold text-white">
                      {unreadNotifications.length}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xl z-50">
                    <div className="flex items-center justify-between border-b border-[#F1F5F9] pb-2">
                      <span className="font-bold text-xs text-[#0F172A]">
                        Activity Alerts ({unreadNotifications.length} unread)
                      </span>
                      <button
                        type="button"
                        onClick={() => setNotificationsOpen(false)}
                        className="text-xs font-semibold text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                    <div className="mt-2 max-h-64 overflow-y-auto space-y-2">
                      {notifications.length === 0 ? (
                        <p className="text-xs text-[#64748B] py-4 text-center">No alerts yet.</p>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            className={`p-2.5 rounded-xl border text-xs ${
                              n.readBy.includes(currentUserEmail)
                                ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                                : 'bg-[#FFFBEB] border-[#F59E0B]/40 text-[#0F172A]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-bold text-[11px]">{n.title}</span>
                              <span className="text-[10px] text-[#64748B] font-mono shrink-0">
                                {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] leading-snug">{n.body}</p>
                            {!n.readBy.includes(currentUserEmail) && onMarkNotificationRead && (
                              <button
                                type="button"
                                onClick={() => onMarkNotificationRead(n.id)}
                                className="mt-2 text-[11px] font-bold text-[#0F523E] hover:underline cursor-pointer"
                              >
                                Mark Read
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onOpenCmdPalette}
              className="min-h-[40px] px-3 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-xs font-mono font-bold text-[#0F172A] cursor-pointer"
              title="Quick Jump (Ctrl+K)"
            >
              ⌘K
            </button>
          </div>
        </header>

        {/* ===================================================================
            MOBILE (< 768px): CLEAN SINGLE-ROW WHITE POS TOP APP BAR
            Respects Edge-to-Edge Status Bar Insets & 48dp Touch Targets
            =================================================================== */}
        <header
          className="md:hidden sticky top-0 z-30 bg-white/98 backdrop-blur-md border-b border-[#E2E8F0] px-3 pb-2.5 space-y-2"
          style={{
            paddingTop: 'calc(var(--meridian-safe-top) + 0.5rem)'
          }}
        >
          <div className="flex items-center justify-between gap-2 min-h-12">
            {activeRole === 'SALES_REP' && customers.length > 0 ? (
              <div className="flex items-center gap-2 min-w-0 flex-1 bg-[#F8FAFC] rounded-xl px-3 min-h-12 border border-[#CBD5E1]">
                <img
                  src="/assets/brand/meridian-logo-primary.svg"
                  alt="MERIDIAN"
                  className="w-5 h-5 object-contain shrink-0"
                />
                <select
                  value={selectedCustomerId}
                  onChange={(e) => onSelectCustomer(e.target.value)}
                  aria-label="Select Active Buyer"
                  className="bg-transparent text-xs font-bold text-[#0F172A] focus:outline-none cursor-pointer w-full min-w-0 truncate py-1"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center shrink-0">
                  <img
                    src="/assets/brand/meridian-logo-primary.svg"
                    alt="MERIDIAN"
                    className="w-5 h-5 object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <div className="font-display font-extrabold text-sm text-[#0F172A] truncate leading-tight">
                    {activeTabInfo?.fullLabel}
                  </div>
                  <div className="text-[11px] font-medium text-[#64748B] truncate leading-tight">
                    {activeRole === 'SUPER_ADMIN' ? 'Platform Governance' : currentUserOrgName}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center gap-1.5 shrink-0">
              {activeRole !== 'SUPER_ADMIN' && (
                <button
                  type="button"
                  onClick={() => {
                    const order: CurrencyCode[] = ['TTD', 'USD', 'GYD', 'XCD'];
                    const next = order[(order.indexOf(currency) + 1) % order.length];
                    onChangeCurrency(next);
                  }}
                  className="min-h-12 min-w-12 px-2.5 rounded-xl bg-[#ECFDF5] border border-[#0F523E]/20 text-[#0F523E] font-mono text-xs font-extrabold cursor-pointer active:scale-95"
                  aria-label="Switch Currency"
                >
                  {currency}
                </button>
              )}

              {(activeRole === 'ADMIN' || activeRole === 'SUPER_ADMIN') && (
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  className="relative w-12 h-12 rounded-xl bg-white border border-[#CBD5E1] text-[#0F172A] flex items-center justify-center cursor-pointer active:scale-95"
                  aria-label="Activity Alerts"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                    />
                  </svg>
                  {unreadNotifications.length > 0 && (
                    <span className="absolute top-1 right-1 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-[#B91C1C] text-[9px] font-bold text-white">
                      {unreadNotifications.length}
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setUtilityDrawerOpen(true)}
                className="w-12 h-12 rounded-xl bg-white border border-[#CBD5E1] text-[#0F172A] flex items-center justify-center cursor-pointer shrink-0 active:scale-95"
                aria-label="Open Account and Preferences Menu"
                title="Account & Preferences"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            </div>
          </div>

          {effectiveOffline && (
            <div className="rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/50 px-3 py-1.5 flex items-center justify-between text-[11px] font-semibold text-[#92400E]">
              <span>Offline mode active. Cloud AI features pause until reconnected.</span>
              {offlineOutboxCount > 0 && (
                <span className="font-mono font-bold">{offlineOutboxCount} queued</span>
              )}
            </div>
          )}

          {notificationsOpen && (activeRole === 'ADMIN' || activeRole === 'SUPER_ADMIN') && (
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-lg space-y-2">
              <div className="flex items-center justify-between border-b border-[#F1F5F9] pb-2">
                <span className="font-bold text-xs text-[#0F172A]">
                  Activity Alerts ({unreadNotifications.length} unread)
                </span>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  className="min-h-9 px-2.5 rounded-lg text-xs font-bold text-[#475569] cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto space-y-2">
                {notifications.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-2 text-center">No alerts yet.</p>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`p-2.5 rounded-xl border text-xs ${
                        n.readBy.includes(currentUserEmail)
                          ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                          : 'bg-[#FFFBEB] border-[#F59E0B]/40 text-[#0F172A]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-bold text-[11px]">{n.title}</span>
                        <span className="text-[10px] font-mono text-[#64748B] shrink-0">
                          {new Date(n.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug">{n.body}</p>
                      {!n.readBy.includes(currentUserEmail) && onMarkNotificationRead && (
                        <button
                          type="button"
                          onClick={() => onMarkNotificationRead(n.id)}
                          className="mt-2 min-h-9 px-3 rounded-lg bg-[#ECFDF5] text-[11px] font-bold text-[#0F523E] cursor-pointer"
                        >
                          Mark Read
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </header>

        {/* Main Content Area */}
        <main
          className="flex-1 max-w-[1440px] w-full mx-auto px-3.5 sm:px-6 pt-4 md:pb-12"
          style={{
            paddingBottom: isKeyboardOpen
              ? '1.25rem'
              : 'calc(6.5rem + var(--meridian-safe-bottom))'
          }}
        >
          {children}
        </main>
      </div>

      {/* =====================================================================
          MOBILE (< 768px): 5-TAB ERGONOMIC BOTTOM DOCK (48dp+ Targets, IME-Safe)
          ===================================================================== */}
      <nav
        aria-label="Primary Workspace Navigation"
        className={`md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/98 backdrop-blur-xl border-t border-[#E2E8F0] px-2 pt-1.5 shadow-[0_-6px_20px_rgba(15,23,42,0.05)] transition-all duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
          isKeyboardOpen ? 'ime-dock-hidden' : ''
        }`}
        style={{
          paddingBottom: 'max(var(--meridian-safe-bottom), 0.5rem)'
        }}
      >
        <div
          className="grid gap-1 max-w-lg mx-auto"
          style={{
            gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))`
          }}
        >
          {navItems.map((item) => {
            const isActive = activeTabId === item.id;
            const badge = getBadgeCount(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`relative min-h-[52px] pt-1.5 pb-1.5 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 cursor-pointer select-none transition-all active:scale-95 ${
                  isActive
                    ? 'bg-[#ECFDF5] text-[#0F523E] font-extrabold ring-1 ring-[#0F523E]/20'
                    : 'text-[#475569] hover:text-[#0F172A] font-semibold'
                }`}
              >
                <div className="relative flex items-center justify-center">
                  <NavSvgIcon path={item.iconPath} className="w-5 h-5 shrink-0" />
                  {badge > 0 && (
                    <span
                      className={`absolute -top-1.5 -right-3 min-w-[16px] h-4 px-1 rounded-full font-mono text-[9px] font-extrabold flex items-center justify-center ${
                        item.id === 'inventory'
                          ? 'bg-[#D97706] text-white'
                          : 'bg-[#0F523E] text-white'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </div>
                <span className="text-[11px] leading-[1.3] tracking-tight whitespace-nowrap">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* =====================================================================
          SLIDE-OVER MENU DRAWER (Account, Role QA, Currency, Offline, Privacy)
          ===================================================================== */}
      {utilityDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex justify-end"
          onClick={() => setUtilityDrawerOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white h-full px-5 sm:px-6 border-l border-[#E2E8F0] shadow-2xl flex flex-col justify-between overflow-y-auto"
            style={{
              paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
              paddingBottom: 'calc(var(--meridian-safe-bottom) + 1.25rem)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                    WORKSPACE MENU
                  </span>
                  <h3 className="font-display font-extrabold text-lg text-[#0F172A]">
                    Account &amp; Preferences
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setUtilityDrawerOpen(false)}
                  className="w-12 h-12 rounded-xl bevel-slate font-mono text-sm font-bold cursor-pointer flex items-center justify-center"
                  aria-label="Close menu"
                >
                  ✕
                </button>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#0F172A] truncate">
                    {currentUserName}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#0F523E] font-mono text-[10px] font-extrabold">
                    {formatRoleLabel(activeRole)}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[#64748B] truncate">
                  {currentUserEmail}
                </div>
                <div className="text-[11px] text-[#475569] truncate">
                  {currentUserOrgName}
                </div>
              </div>

              {demoRoleSwitchEnabled && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#0F172A] block">
                    Switch Role (QA Mode):
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
                    {(
                      [
                        { role: 'SALES_REP' as UserRole, label: 'Sales Rep' },
                        { role: 'ADMIN' as UserRole, label: 'Admin' },
                        { role: 'SUPER_ADMIN' as UserRole, label: 'Platform' }
                      ] as const
                    ).map(({ role, label }) => (
                      <button
                        key={role}
                        type="button"
                        disabled={switchingRole}
                        onClick={() => {
                          onChangeRole(role);
                          setUtilityDrawerOpen(false);
                        }}
                        className={`min-h-11 rounded-lg text-xs font-bold cursor-pointer transition ${
                          activeRole === role
                            ? 'bg-[#0F523E] text-white shadow-2xs'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeRole === 'SALES_REP' && customers.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#0F172A] block">
                    Active Buyer Account:
                  </label>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => onSelectCustomer(e.target.value)}
                    className="w-full min-h-12 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-bold text-[#0F172A]"
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.preferredCurrency})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {activeRole !== 'SUPER_ADMIN' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#0F172A] block">
                    Display Currency:
                  </label>
                  <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
                    {(['TTD', 'USD', 'GYD', 'XCD'] as CurrencyCode[]).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => onChangeCurrency(code)}
                        className={`min-h-11 rounded-lg font-mono text-xs font-extrabold cursor-pointer transition ${
                          currency === code
                            ? 'bg-[#0F523E] text-white shadow-2xs'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
                {activeRole === 'SALES_REP' && (
                  <button
                    type="button"
                    onClick={onTogglePrivacy}
                    className="w-full min-h-12 px-4 rounded-xl text-xs font-bold bevel-slate flex items-center justify-between cursor-pointer"
                  >
                    <span>Buyer Presentation Mode</span>
                    <span className="font-mono text-[11px] text-[#0F523E]">
                      {clientPrivacyMode ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onToggleOffline}
                  className={`w-full min-h-12 px-4 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer ${
                    effectiveOffline ? 'bevel-terracotta' : 'bevel-slate'
                  }`}
                >
                  <span>Offline Order Queue</span>
                  <span className="font-mono text-[11px]">
                    {effectiveOffline ? 'Offline Active' : 'Online'}
                  </span>
                </button>

                {offlineOutboxCount > 0 && (
                  <button
                    type="button"
                    onClick={onReplayOutbox}
                    className="w-full min-h-12 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
                  >
                    Sync {offlineOutboxCount} Queued Order(s)
                  </button>
                )}
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-[#E2E8F0] space-y-2">
              {onOpenPrivacyPolicy && (
                <button
                  type="button"
                  onClick={() => {
                    setUtilityDrawerOpen(false);
                    onOpenPrivacyPolicy();
                  }}
                  className="w-full min-h-12 rounded-xl text-xs font-bold bevel-slate cursor-pointer"
                >
                  Privacy Policy
                </button>
              )}

              {demoRoleSwitchEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setUtilityDrawerOpen(false);
                    onResetDb();
                  }}
                  className="w-full min-h-12 rounded-xl text-xs font-mono font-bold bevel-slate cursor-pointer"
                >
                  Reset Demo Data
                </button>
              )}

              {onSignOut && (
                <button
                  type="button"
                  onClick={() => {
                    setUtilityDrawerOpen(false);
                    onSignOut();
                  }}
                  className="w-full min-h-12 rounded-xl text-xs font-extrabold bevel-dark cursor-pointer"
                >
                  Sign Out
                </button>
              )}

              {onDeleteAccount && (
                <div className="pt-2 border-t border-[#E2E8F0]">
                  {!confirmDeleteOpen ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(true)}
                      className="w-full min-h-12 rounded-xl text-xs font-bold border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
                    >
                      Delete Account
                    </button>
                  ) : (
                    <div className="p-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] space-y-2.5">
                      <p className="text-xs font-semibold text-[#991B1B] leading-snug">
                        Permanently delete <span className="font-mono">{currentUserEmail}</span> and revoke access?
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteOpen(false)}
                          className="min-h-11 rounded-lg bg-white border border-[#CBD5E1] text-xs font-bold text-[#475569] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteOpen(false);
                            setUtilityDrawerOpen(false);
                            onDeleteAccount();
                          }}
                          className="min-h-11 rounded-lg bg-[#B91C1C] text-white text-xs font-extrabold cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
