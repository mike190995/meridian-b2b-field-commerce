import React from 'react';

interface PrivacyPolicyViewProps {
  onBack: () => void;
  backLabel?: string;
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({
  onBack,
  backLabel = 'Back to MERIDIAN'
}) => {
  return (
    <div
      className="min-h-[100dvh] bg-[#F8FAFC] text-[#0F172A] px-4 sm:px-6"
      style={{
        paddingTop: 'calc(var(--meridian-safe-top) + 1.25rem)',
        paddingBottom: 'calc(var(--meridian-safe-bottom) + 2rem)'
      }}
    >
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center shrink-0">
              <img
                src="/assets/brand/meridian-logo-primary.svg"
                alt="MERIDIAN"
                className="w-6 h-6 object-contain"
              />
            </div>
            <div>
              <div className="font-display font-extrabold text-base tracking-tight text-[#0F172A]">
                MERIDIAN Privacy &amp; Data Protection
              </div>
              <div className="font-mono text-xs text-[#64748B]">
                Effective Date: November 2026
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onBack}
            className="min-h-11 px-4 py-2.5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
          >
            {backLabel}
          </button>
        </div>

        <div className="bezel-outer">
          <div className="bezel-inner p-6 sm:p-10 space-y-6">
            <div className="border-b border-[#E2E8F0] pb-5 space-y-2">
              <span className="px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#0F523E] font-mono text-[11px] font-extrabold">
                LEGAL &amp; DATA GOVERNANCE
              </span>
              <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#0F172A]">
                Privacy Policy &amp; Multi-Tenant Data Protection Notice
              </h1>
              <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
                This Privacy Policy describes how MERIDIAN and participating wholesale organizations collect, process, isolate, and safeguard personal and commercial B2B records across Trinidad &amp; Tobago (<span className="font-mono">TTD</span>), Guyana (<span className="font-mono">GYD</span>), the Eastern Caribbean (<span className="font-mono">XCD</span>), and USD trade corridors.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
                <div className="font-mono text-[11px] uppercase text-[#0F523E] font-extrabold">
                  1. Encryption
                </div>
                <div className="font-display font-bold text-sm text-[#0F172A]">TLS 1.3 &amp; AES-256</div>
                <p className="text-xs text-[#475569]">
                  All commercial records, catalog media, and session tokens are encrypted in transit and at rest.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
                <div className="font-mono text-[11px] uppercase text-[#0F523E] font-extrabold">
                  2. Role Isolation
                </div>
                <div className="font-display font-bold text-sm text-[#0F172A]">Tenant-Scoped Access</div>
                <p className="text-xs text-[#475569]">
                  Server-enforced session claims isolate Platform Admin, Org Admin, and Field Sales Rep views.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
                <div className="font-mono text-[11px] uppercase text-[#0F523E] font-extrabold">
                  3. Document Privacy
                </div>
                <div className="font-display font-bold text-sm text-[#0F172A]">No Cross-Tenant Sharing</div>
                <p className="text-xs text-[#475569]">
                  Supplier invoices, product photos, and QuickBooks synchronization payloads remain scoped to your organization.
                </p>
              </div>
            </div>

            <div className="space-y-5 text-xs sm:text-sm text-[#0F172A] leading-relaxed">
              <section className="space-y-1.5">
                <h2 className="font-display font-extrabold text-base text-[#0F172A]">
                  1. Information Collected
                </h2>
                <ul className="list-disc pl-5 space-y-1 text-[#475569]">
                  <li>
                    <strong className="text-[#0F172A]">Identity &amp; Access Data:</strong> Name, work email, phone number, organization membership, and scrypt-hashed password credentials.
                  </li>
                  <li>
                    <strong className="text-[#0F172A]">Commercial Order &amp; Custody Data:</strong> Buyer trade names, delivery addresses, receiver signatures, tax receipts, and inventory ledger events.
                  </li>
                  <li>
                    <strong className="text-[#0F172A]">Catalog Photos &amp; Purchase Documents:</strong> Product WebP thumbnails and supplier invoices voluntarily selected via your device photo picker or camera for stock intake.
                  </li>
                </ul>
              </section>

              <section className="space-y-1.5">
                <h2 className="font-display font-extrabold text-base text-[#0F172A]">
                  2. Offline Storage &amp; Account Deletion
                </h2>
                <p className="text-[#475569]">
                  MERIDIAN caches catalog metadata and queued offline orders locally on your device so field reps can operate in low-signal zones. Signing out clears active credentials immediately. Users can delete their account directly from the Workspace Menu (<strong className="text-[#0F172A]">Menu &rarr; Delete Account</strong>) or by contacting{' '}
                  <a
                    href="mailto:hello@senmizu.com"
                    className="font-mono font-bold text-[#0F523E] underline"
                  >
                    hello@senmizu.com
                  </a>
                  .
                </p>
              </section>
            </div>

            <div className="pt-5 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-xs text-[#64748B]">
                Document Ref: MERIDIAN-PRIV-2026-V3
              </span>
              <button
                type="button"
                onClick={onBack}
                className="min-h-11 px-5 py-2.5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
              >
                {backLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
