import React, { useState } from 'react';
import { AuthenticatedUser, MeridianBootstrapData } from '../types';
import { ensureApiHostReady } from '../config/api';

const SHOW_QA_ACCOUNTS =
  import.meta.env.DEV || import.meta.env.VITE_SHOW_QA_ACCOUNTS === 'true';

interface AuthPortalViewProps {
  onLoginSuccess: (
    token: string,
    user: AuthenticatedUser,
    bootstrapData: MeridianBootstrapData
  ) => void;
  onOpenPrivacyPolicy: () => void;
}

export const AuthPortalView: React.FC<AuthPortalViewProps> = ({
  onLoginSuccess,
  onOpenPrivacyPolicy
}) => {
  const [mode, setMode] = useState<'LOGIN' | 'SIGNUP'>('LOGIN');

  const [loginEmail, setLoginEmail] = useState<string>(
    SHOW_QA_ACCOUNTS ? 'mikerongordon@gmail.com' : ''
  );
  const [loginPassword, setLoginPassword] = useState<string>(
    SHOW_QA_ACCOUNTS ? 'mike32550964' : ''
  );
  const [showPassword, setShowPassword] = useState<boolean>(false);

  const [signupName, setSignupName] = useState<string>('');
  const [signupEmail, setSignupEmail] = useState<string>('');
  const [signupPassword, setSignupPassword] = useState<string>('');
  const [signupRole, setSignupRole] = useState<'SALES_REP' | 'ADMIN'>('SALES_REP');
  const [signupOrgName, setSignupOrgName] = useState<string>('CaribTrade Wholesale Ltd.');
  const [signupPhone, setSignupPhone] = useState<string>('');
  const [signupNotes, setSignupNotes] = useState<string>('');
  const [acceptedPrivacy, setAcceptedPrivacy] = useState<boolean>(true);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  async function executeLogin(emailToUse: string, passwordToUse: string) {
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await ensureApiHostReady();
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailToUse.trim(),
          password: passwordToUse
        })
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok') {
        setErrorMessage(json.message || 'Authentication failed. Check your credentials.');
        return;
      }
      onLoginSuccess(json.token, json.user, json.data);
    } catch (err) {
      console.error('[MERIDIAN Auth Error]', err);
      try {
        const { handleOfflineApiRequest } = await import('../lib/offline-client');
        const fallbackRes = await handleOfflineApiRequest('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: emailToUse.trim(),
            password: passwordToUse
          })
        });
        if (fallbackRes) {
          const fallbackJson = await fallbackRes.json();
          if (fallbackJson.status === 'ok') {
            onLoginSuccess(fallbackJson.token, fallbackJson.user, fallbackJson.data);
            return;
          }
        }
      } catch (fallbackErr) {
        console.error('[MERIDIAN Offline Auth Fallback Error]', fallbackErr);
      }
      setErrorMessage(
        'Unable to reach the MERIDIAN authentication service. Verify your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    await executeLogin(loginEmail, loginPassword);
  }

  async function handleSignupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await ensureApiHostReady();
      const res = await fetch('/api/v1/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: signupName,
          email: signupEmail,
          password: signupPassword,
          requestedRole: signupRole,
          organizationName: signupOrgName,
          phone: signupPhone,
          notes: signupNotes,
          acceptedPrivacyPolicy: acceptedPrivacy
        })
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok') {
        setErrorMessage(json.message || 'Unable to submit sign-up request.');
        return;
      }
      setSuccessMessage(
        `Access request (${json.signupRequest?.id}) submitted for ${signupEmail}. Platform administrators review new requests before activation.`
      );
      setSignupName('');
      setSignupEmail('');
      setSignupPassword('');
      setSignupPhone('');
      setSignupNotes('');
    } catch {
      setErrorMessage('Network error while submitting sign-up request.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="min-h-[100dvh] bg-[#F8FAFC] text-[#0F172A] flex flex-col justify-between px-4 sm:px-8"
      style={{
        paddingTop: 'calc(var(--meridian-safe-top) + 1rem)',
        paddingBottom: 'calc(var(--meridian-safe-bottom) + 1.5rem)'
      }}
    >
      {/* Top Bar */}
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center shadow-2xs shrink-0">
            <img
              src="/assets/brand/meridian-logo-primary.svg"
              alt="MERIDIAN"
              className="w-5 h-5 object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="font-display font-extrabold text-base sm:text-lg tracking-tight text-[#0F172A] leading-tight">
              MERIDIAN
            </div>
            <div className="text-[11px] text-[#475569] truncate">
              B2B Wholesale &amp; Field POS
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenPrivacyPolicy}
          className="min-h-10 px-3 py-1.5 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] cursor-pointer shrink-0 whitespace-nowrap"
        >
          Privacy Policy
        </button>
      </header>

      {/* Main Split Content (Sign-In First Above-the-Fold on Mobile, Split on Desktop) */}
      <main className="max-w-6xl w-full mx-auto my-4 sm:my-10 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-start">
        {/* Left Column on Desktop / Below Sign-In on Mobile */}
        <div className="order-2 lg:order-1 lg:col-span-6 space-y-5">
          <div className="space-y-2.5">
            <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#0F523E]/20 text-[#0F523E] font-mono text-[10px] font-extrabold">
              WHOLESALE POS &amp; WAREHOUSE OPERATIONS
            </span>
            <h1 className="font-display font-extrabold text-xl sm:text-4xl text-[#0F172A] leading-tight">
              Field Sales, Warehouse Stock, and Order Settlement in One Workspace.
            </h1>
            <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
              Sign in with your organization credentials to manage on-hand deliveries, approve warehouse quotes, or receive supplier purchase invoices.
            </p>
          </div>

          {SHOW_QA_ACCOUNTS ? (
            <div className="bezel-outer">
              <div className="bezel-inner p-5 space-y-3.5">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2.5">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                    QA TEST ACCOUNTS
                  </span>
                  <span className="font-mono text-[10px] text-[#64748B]">One-Tap Sign In</span>
                </div>

                <div className="space-y-2.5">
                  <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-[#0F523E] text-white font-mono text-[10px] font-extrabold">
                          SALES REP
                        </span>
                        <span className="font-mono font-bold text-xs text-[#0F172A] truncate">
                          mikerongordon@gmail.com
                        </span>
                      </div>
                      <p className="text-xs text-[#475569] mt-1">
                        Catalog, Order Desk, Items on Hand, and split checkout.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setMode('LOGIN');
                        setLoginEmail('mikerongordon@gmail.com');
                        setLoginPassword('mike32550964');
                        executeLogin('mikerongordon@gmail.com', 'mike32550964');
                      }}
                      className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer shrink-0"
                    >
                      Sign In as Rep
                    </button>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-[#0F172A] text-white font-mono text-[10px] font-extrabold">
                          ORG ADMIN
                        </span>
                        <span className="font-mono font-bold text-xs text-[#0F172A] truncate">
                          mike190995@gmail.com
                        </span>
                      </div>
                      <p className="text-xs text-[#475569] mt-1">
                        Overview, Quote Approvals, Master Inventory, Purchase Intake, and ERP.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setMode('LOGIN');
                        setLoginEmail('mike190995@gmail.com');
                        setLoginPassword('mike32550964');
                        executeLogin('mike190995@gmail.com', 'mike32550964');
                      }}
                      className="min-h-11 px-4 rounded-xl text-xs font-extrabold bevel-dark cursor-pointer shrink-0"
                    >
                      Sign In as Admin
                    </button>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-[#475569] text-white font-mono text-[10px] font-extrabold">
                          PLATFORM
                        </span>
                        <span className="font-mono font-bold text-xs text-[#0F172A] truncate">
                          hello@senmizu.com
                        </span>
                      </div>
                      <p className="text-xs text-[#475569] mt-1">
                        Sign-up approvals, organization directory, and security audit trail.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setMode('LOGIN');
                        setLoginEmail('hello@senmizu.com');
                        setLoginPassword('mike32550964');
                        executeLogin('hello@senmizu.com', 'mike32550964');
                      }}
                      className="min-h-11 px-4 rounded-xl text-xs font-bold bevel-slate cursor-pointer shrink-0"
                    >
                      Sign In as Platform
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="bezel-outer">
              <div className="bezel-inner p-5 space-y-3">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#0F523E] font-extrabold">
                  ROLE-BASED ACCESS
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="font-bold text-[#0F172A]">Sales Rep</div>
                    <div className="text-[#475569] mt-1">Catalog, on-hand stock, and instant customer receipts.</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="font-bold text-[#0F172A]">Org Admin</div>
                    <div className="text-[#475569] mt-1">Quote approvals, supplier receipt intake, and QuickBooks sync.</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="font-bold text-[#0F172A]">Governance</div>
                    <div className="text-[#475569] mt-1">Organization onboarding and role-isolated audit trails.</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Column on Desktop / Primary Above-the-Fold Card on Mobile */}
        <div className="order-1 lg:order-2 lg:col-span-6 bezel-outer">
          <div className="bezel-inner p-5 sm:p-8 space-y-4">
            <div className="hardware-trough grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMode('LOGIN');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`min-h-11 rounded-full text-xs font-extrabold cursor-pointer transition-all ${
                  mode === 'LOGIN' ? 'bevel-emerald' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('SIGNUP');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`min-h-11 rounded-full text-xs font-extrabold cursor-pointer transition-all ${
                  mode === 'SIGNUP' ? 'bevel-dark' : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Request Access
              </button>
            </div>

            {errorMessage && (
              <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-bold text-[#991B1B]">
                {errorMessage}
              </div>
            )}

            {successMessage && (
              <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-bold text-[#065F46]">
                {successMessage}
              </div>
            )}

            {mode === 'LOGIN' ? (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <h2 className="font-display font-extrabold text-xl text-[#0F172A]">
                    Sign In
                  </h2>
                  <p className="text-xs text-[#475569] mt-0.5">
                    Enter your registered work email and password.
                  </p>
                </div>

                <div className="space-y-3.5 text-xs">
                  <div>
                    <label
                      htmlFor="login-email-input"
                      className="font-bold text-[#0F172A] block mb-1.5"
                    >
                      Work Email
                    </label>
                    <input
                      id="login-email-input"
                      type="email"
                      required
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full min-h-12 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-xs text-[#0F172A] focus:outline-none focus:border-[#0F523E]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="login-password-input"
                        className="font-bold text-[#0F172A]"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        className="font-mono text-[11px] font-bold text-[#0F523E] hover:underline cursor-pointer"
                      >
                        {showPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                    <input
                      id="login-password-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full min-h-12 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono text-xs text-[#0F172A] focus:outline-none focus:border-[#0F523E]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-12 px-5 rounded-xl text-xs font-extrabold bevel-emerald cursor-pointer"
                >
                  {submitting ? 'Signing In...' : 'Sign In to MERIDIAN'}
                </button>

                <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#475569]">
                  <span>New to MERIDIAN?</span>
                  <button
                    type="button"
                    onClick={() => setMode('SIGNUP')}
                    className="font-bold text-[#0F523E] hover:underline cursor-pointer"
                  >
                    Request Access
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSignupSubmit} className="space-y-4">
                <div>
                  <h2 className="font-display font-extrabold text-xl text-[#0F172A]">
                    Request Organization Access
                  </h2>
                  <p className="text-xs text-[#475569] mt-0.5">
                    Submitted requests are verified by platform governance before activation.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={signupName}
                      onChange={(e) => setSignupName(e.target.value)}
                      placeholder="Devon Maharaj"
                      className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1]"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">Work Email *</label>
                    <input
                      type="email"
                      required
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      placeholder="devon@company.com"
                      className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">Password *</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="Min. 6 characters"
                      className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">Role *</label>
                    <select
                      value={signupRole}
                      onChange={(e) => setSignupRole(e.target.value as 'SALES_REP' | 'ADMIN')}
                      className="w-full min-h-11 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-bold"
                    >
                      <option value="SALES_REP">Field Sales Rep</option>
                      <option value="ADMIN">Organization Admin</option>
                    </select>
                  </div>

                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">
                      Organization *
                    </label>
                    <input
                      type="text"
                      required
                      value={signupOrgName}
                      onChange={(e) => setSignupOrgName(e.target.value)}
                      placeholder="CaribTrade Wholesale Ltd."
                      className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1]"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-[#0F172A] block mb-1">
                      Phone / WhatsApp
                    </label>
                    <input
                      type="text"
                      value={signupPhone}
                      onChange={(e) => setSignupPhone(e.target.value)}
                      placeholder="+1 (868) 600-0000"
                      className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] font-mono"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="font-bold text-[#0F172A] block mb-1">
                      Notes
                    </label>
                    <input
                      type="text"
                      value={signupNotes}
                      onChange={(e) => setSignupNotes(e.target.value)}
                      placeholder="Territory or department details"
                      className="w-full min-h-11 px-3.5 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1]"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-[#475569] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acceptedPrivacy}
                    onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#0F523E]"
                  />
                  <span>
                    I agree to the{' '}
                    <button
                      type="button"
                      onClick={onOpenPrivacyPolicy}
                      className="font-bold text-[#0F523E] underline cursor-pointer"
                    >
                      MERIDIAN Privacy Policy
                    </button>
                    .
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-12 px-5 rounded-xl text-xs font-extrabold bevel-dark cursor-pointer"
                >
                  {submitting ? 'Submitting Request...' : 'Submit Access Request'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="max-w-6xl w-full mx-auto pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-4 text-xs text-[#64748B]">
        <div>© 2026 MERIDIAN Wholesale &amp; Field Inventory</div>
        <button
          type="button"
          onClick={onOpenPrivacyPolicy}
          className="font-bold text-[#0F172A] hover:underline cursor-pointer"
        >
          Privacy &amp; Data Protection
        </button>
      </footer>
    </div>
  );
};
