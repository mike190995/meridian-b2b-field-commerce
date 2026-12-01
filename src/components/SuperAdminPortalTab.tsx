import React, { useState } from 'react';
import type {
  SignupRequestRecord,
  AuthenticatedUser,
  TenantOrganizationSummary,
  PlatformAuditEntry,
  SuperAdminSubTab,
  UserRole
} from '../types';

interface SuperAdminPortalTabProps {
  signupRequests: SignupRequestRecord[];
  allUsers: AuthenticatedUser[];
  organizations: TenantOrganizationSummary[];
  auditLogs: PlatformAuditEntry[];
  activeSubTab?: SuperAdminSubTab;
  onChangeSubTab?: (tab: SuperAdminSubTab) => void;
  onSignupDecision: (
    requestId: string,
    decision: 'ACCEPT' | 'DENY',
    assignedRole?: UserRole,
    note?: string
  ) => Promise<void>;
  onUserStatusChange: (userId: string, status: AuthenticatedUser['status']) => Promise<void>;
  firestoreStatus?: { configured?: boolean; databaseId?: string; collectionCount?: number };
}

export const SuperAdminPortalTab: React.FC<SuperAdminPortalTabProps> = ({
  signupRequests,
  allUsers,
  organizations,
  auditLogs,
  activeSubTab: controlledSubTab = 'signups',
  onSignupDecision,
  onUserStatusChange
}) => {
  const activeSubTab = controlledSubTab;
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<
    'ALL' | 'PENDING_APPROVAL' | 'APPROVED' | 'DENIED'
  >('PENDING_APPROVAL');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [roleOverrides, setRoleOverrides] = useState<Record<string, 'SALES_REP' | 'ADMIN'>>({});

  const pendingCount = signupRequests.filter((r) => r.status === 'PENDING_APPROVAL').length;

  const handleDecision = async (id: string, decision: 'ACCEPT' | 'DENY') => {
    try {
      setProcessingId(id);
      const assignedRole = roleOverrides[id];
      const note =
        decisionNotes[id] ||
        (decision === 'ACCEPT' ? 'Approved by Platform Governance' : 'Declined per access review');
      await onSignupDecision(id, decision, assignedRole, note);
    } finally {
      setProcessingId(null);
    }
  };

  const filteredSignups = signupRequests.filter((req) => {
    if (filterStatus !== 'ALL' && req.status !== filterStatus) return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      req.email.toLowerCase().includes(term) ||
      req.name.toLowerCase().includes(term) ||
      req.organizationName.toLowerCase().includes(term)
    );
  });

  const filteredUsers = allUsers.filter((u) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      u.email.toLowerCase().includes(term) ||
      u.name.toLowerCase().includes(term) ||
      u.role.toLowerCase().includes(term) ||
      u.organizationName.toLowerCase().includes(term)
    );
  });

  const sectionMeta: Record<SuperAdminSubTab, { title: string; subtitle: string }> = {
    signups: {
      title: 'Sign-Up Approvals',
      subtitle: 'Review pending organization access requests and assign verified roles.'
    },
    users: {
      title: 'System Accounts',
      subtitle: 'Manage active users and role assignments across organizations.'
    },
    organizations: {
      title: 'Organizations',
      subtitle: 'Provisioned wholesale tenants, settlement currencies, and VAT schedules.'
    },
    audit: {
      title: 'Security Audit Trail',
      subtitle: 'Chronological record of authentication, role, and governance actions.'
    }
  };

  const currentMeta = sectionMeta[activeSubTab] || sectionMeta.signups;

  return (
    <div className="space-y-3.5">
      {/* Compact Governance KPI Strip (Zero Duplicate Mobile Hero Banner) */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="hidden lg:block min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-display font-extrabold text-xl text-[#0F172A] truncate">
              {currentMeta.title}
            </h1>
            {pendingCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E] font-mono text-[10px] font-extrabold whitespace-nowrap">
                {pendingCount} Pending
              </span>
            )}
          </div>
          <p className="text-xs text-[#64748B] mt-0.5">{currentMeta.subtitle}</p>
        </div>

        <div className="grid grid-cols-3 gap-2 w-full sm:w-auto sm:min-w-[270px] shrink-0">
          <div className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] flex flex-col items-center justify-center">
            <div className={`font-mono text-base font-extrabold tabular-nums leading-tight ${pendingCount > 0 ? 'text-[#B45309]' : 'text-[#0F172A]'}`}>
              {pendingCount}
            </div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mt-0.5">
              Pending
            </div>
          </div>
          <div className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] flex flex-col items-center justify-center">
            <div className="font-mono text-base font-extrabold tabular-nums leading-tight text-[#0F172A]">
              {allUsers.length}
            </div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mt-0.5">
              Users
            </div>
          </div>
          <div className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] flex flex-col items-center justify-center">
            <div className="font-mono text-base font-extrabold tabular-nums leading-tight text-[#0F172A]">
              {organizations.length}
            </div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mt-0.5">
              Tenants
            </div>
          </div>
        </div>
      </div>

      {/* SUB-TAB 1: SIGN-UP APPROVALS */}
      {activeSubTab === 'signups' && (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="grid grid-cols-4 sm:flex sm:flex-wrap items-center gap-1.5">
              {(['PENDING_APPROVAL', 'APPROVED', 'DENIED', 'ALL'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilterStatus(st)}
                  className={`min-h-10 rounded-xl px-2.5 sm:px-3 py-1.5 text-xs font-bold cursor-pointer transition whitespace-nowrap ${
                    filterStatus === st
                      ? 'bg-[#0F523E] text-white'
                      : 'bg-white border border-[#CBD5E1] text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {st === 'PENDING_APPROVAL'
                    ? 'Pending'
                    : st === 'APPROVED'
                    ? 'Approved'
                    : st === 'DENIED'
                    ? 'Denied'
                    : 'All'}
                </button>
              ))}
            </div>

            <input
              type="text"
              placeholder="Search name, email, or organization..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full sm:w-72 min-h-10 rounded-xl border border-[#CBD5E1] bg-white px-3.5 text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#0F523E] focus:outline-none"
            />
          </div>

          {filteredSignups.length === 0 ? (
            <div className="bezel-outer">
              <div className="bezel-inner p-8 text-center space-y-1">
                <h3 className="text-sm font-bold text-[#0F172A]">No matching requests</h3>
                <p className="text-xs text-[#64748B]">
                  No sign-up requests match the selected status filter.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid gap-3">
              {filteredSignups.map((req) => (
                <div key={req.id} className="bezel-outer">
                  <div className="bezel-inner p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-2 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-extrabold text-[#0F172A] leading-tight">
                            {req.name}
                          </h3>
                          <span className="text-[11px] font-mono text-[#64748B] block truncate mt-0.5">
                            {req.email}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap shrink-0 ${
                            req.status === 'PENDING_APPROVAL'
                              ? 'bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/40'
                              : req.status === 'APPROVED'
                              ? 'bg-[#ECFDF5] text-[#065F46] border border-[#10B981]/30'
                              : 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]'
                          }`}
                        >
                          {req.status === 'PENDING_APPROVAL'
                            ? 'Pending Approval'
                            : req.status === 'APPROVED'
                            ? 'Approved'
                            : 'Denied'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1 text-xs text-[#475569]">
                        <div className="min-w-0">
                          <span className="text-[#64748B]">Role: </span>
                          <span className="font-bold text-[#0F172A]">
                            {req.requestedRole === 'ADMIN' ? 'Org Admin' : 'Sales Rep'}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="text-[#64748B]">Submitted: </span>
                          <span className="font-mono tabular-nums">
                            {new Date(req.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <div className="col-span-2 sm:col-span-1 min-w-0 truncate">
                          <span className="text-[#64748B]">Organization: </span>
                          <span className="font-bold text-[#0F172A]">{req.organizationName}</span>
                        </div>
                      </div>

                      {req.notes && (
                        <div className="rounded-xl bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569] border border-[#E2E8F0] leading-snug">
                          <span className="font-bold text-[#0F172A]">Note: </span>
                          {req.notes}
                        </div>
                      )}

                      {req.reviewedBy && (
                        <p className="text-[11px] text-[#64748B]">
                          Reviewed by <span className="font-mono text-[#0F172A]">{req.reviewedBy}</span>:{' '}
                          <span>{req.decisionReason}</span>
                        </p>
                      )}
                    </div>

                    {req.status === 'PENDING_APPROVAL' && (
                      <div className="flex flex-col gap-2 lg:w-72 shrink-0 border-t border-[#E2E8F0] pt-3 lg:border-t-0 lg:pt-0">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-[#475569] whitespace-nowrap">
                            Assign Role
                          </label>
                          <select
                            value={roleOverrides[req.id] || req.requestedRole}
                            onChange={(e) =>
                              setRoleOverrides({
                                ...roleOverrides,
                                [req.id]: e.target.value as 'SALES_REP' | 'ADMIN'
                              })
                            }
                            className="min-h-10 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] pl-3 pr-8 text-xs font-bold text-[#0F172A] focus:outline-none"
                          >
                            <option value="SALES_REP">Sales Rep</option>
                            <option value="ADMIN">Org Admin</option>
                          </select>
                        </div>

                        <input
                          type="text"
                          placeholder="Optional decision note..."
                          value={decisionNotes[req.id] || ''}
                          onChange={(e) =>
                            setDecisionNotes({
                              ...decisionNotes,
                              [req.id]: e.target.value
                            })
                          }
                          className="min-h-10 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs text-[#0F172A] placeholder-[#64748B] focus:outline-none"
                        />

                        <div className="grid grid-cols-2 gap-2 pt-0.5">
                          <button
                            type="button"
                            disabled={processingId === req.id}
                            onClick={() => handleDecision(req.id, 'ACCEPT')}
                            className="min-h-12 rounded-xl bevel-emerald text-xs font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={processingId === req.id}
                            onClick={() => handleDecision(req.id, 'DENY')}
                            className="min-h-12 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2] text-xs font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: SYSTEM ACCOUNTS */}
      {activeSubTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs font-semibold text-[#475569]">
              Showing {filteredUsers.length} account{filteredUsers.length === 1 ? '' : 's'}
            </span>
            <input
              type="text"
              placeholder="Search accounts..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full sm:w-72 min-h-11 rounded-xl border border-[#CBD5E1] bg-white px-3.5 text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#0F523E] focus:outline-none"
            />
          </div>

          <div className="grid gap-3">
            {filteredUsers.map((user) => (
              <div key={user.id} className="bezel-outer">
                <div className="bezel-inner p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#0F172A]">{user.name}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${
                          user.role === 'SUPER_ADMIN'
                            ? 'bg-[#0F172A] text-white'
                            : user.role === 'ADMIN'
                            ? 'bg-[#ECFDF5] text-[#0F523E] border border-[#0F523E]/20'
                            : 'bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1]'
                        }`}
                      >
                        {user.role === 'SUPER_ADMIN'
                          ? 'Platform Admin'
                          : user.role === 'ADMIN'
                          ? 'Org Admin'
                          : 'Sales Rep'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                          user.status === 'ACTIVE'
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#FEF2F2] text-[#991B1B]'
                        }`}
                      >
                        {user.status === 'ACTIVE' ? 'Active' : 'Suspended'}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-[#64748B] truncate">{user.email}</div>
                    <div className="text-xs text-[#475569]">
                      {user.organizationName} • Last sign-in:{' '}
                      <span className="font-mono">
                        {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleDateString() : 'Never'}
                      </span>
                    </div>
                  </div>

                  {user.role !== 'SUPER_ADMIN' && (
                    <button
                      type="button"
                      onClick={() =>
                        onUserStatusChange(
                          user.id,
                          user.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'
                        )
                      }
                      className={`min-h-11 px-4 rounded-xl text-xs font-extrabold cursor-pointer shrink-0 ${
                        user.status === 'ACTIVE'
                          ? 'border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]'
                          : 'bevel-emerald'
                      }`}
                    >
                      {user.status === 'ACTIVE' ? 'Suspend Account' : 'Reactivate'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: TENANT ORGANIZATIONS */}
      {activeSubTab === 'organizations' && (
        <div className="grid gap-4 sm:grid-cols-2">
          {organizations.map((org) => (
            <div key={org.id} className="bezel-outer">
              <div className="bezel-inner p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-extrabold text-[#0F172A] truncate">{org.name}</h3>
                    <p className="text-xs text-[#64748B] mt-0.5">{org.quickbooksCompanyName}</p>
                  </div>
                  <span className="rounded-full bg-[#ECFDF5] border border-[#0F523E]/20 px-2.5 py-0.5 font-mono text-xs font-extrabold text-[#0F523E] shrink-0">
                    {org.homeCurrency} • {(org.taxRate * 100).toFixed(1)}% VAT
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
                  <div>
                    <p className="text-[#64748B] font-medium">Active Users</p>
                    <p className="text-base font-mono font-extrabold text-[#0F172A] mt-0.5">
                      {org.activeUsersCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#64748B] font-medium">Catalog SKUs</p>
                    <p className="text-base font-mono font-extrabold text-[#0F172A] mt-0.5">
                      {org.productsCount}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                  <span>Provisioned: {new Date(org.createdAt).toLocaleDateString()}</span>
                  <span className="font-bold text-[#0F523E]">Active Tenant</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* SUB-TAB 4: SECURITY AUDIT TRAIL */}
      {activeSubTab === 'audit' && (
        <div className="bezel-outer">
          <div className="bezel-inner p-5 space-y-3">
            {auditLogs.length === 0 ? (
              <p className="text-xs text-[#64748B] py-6 text-center">No audit events recorded.</p>
            ) : (
              auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-white border border-[#CBD5E1] font-mono text-[10px] font-bold text-[#0F172A]">
                        {log.action.replace(/_/g, ' ')}
                      </span>
                      <span className="font-bold text-[#0F172A]">{log.actorEmail}</span>
                    </div>
                    <p className="text-[#475569]">{log.details}</p>
                  </div>
                  <div className="text-[11px] text-[#64748B] font-mono shrink-0">
                    {new Date(log.timestamp).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
