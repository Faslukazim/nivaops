import { useState } from 'react';
import { Loader2, ArrowRight, CheckCircle2 } from 'lucide-react';
import { createOrganization, signOut } from './services/authService';
import { SignOutBtn } from './components/ui';
import { NivaLogo } from './components/NivaLogo';

export default function OnboardingPage({ email, onCreated, onSignOut }) {
  const [step, setStep] = useState(1); // 1 = business name, 2 = first property
  const [orgName, setOrgName]         = useState('');
  const [propertyName, setPropertyName] = useState('');
  const [totalBeds, setTotalBeds]     = useState('');
  const [error, setError]             = useState('');
  const [busy, setBusy]               = useState(false);

  const inputCls = 'w-full rounded-xl border border-border bg-white px-4 py-3 text-base text-ink placeholder:text-slate2/60 focus:outline-none focus:ring-2 focus:ring-green/30 focus:border-green transition-all';

  async function handleSignOut() {
    try { await signOut(); } finally { onSignOut?.(); }
  }

  function handleStep1(e) {
    e.preventDefault();
    setError('');
    if (!orgName.trim()) { setError('What should we call your business?'); return; }
    setStep(2);
  }

  async function handleStep2(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await createOrganization({
        orgName: orgName.trim(),
        propertyName: propertyName.trim() || null,
        totalBeds: Number(totalBeds) || 0,
      });
      onCreated?.();
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen today-deck flex flex-col">

      {/* Top bar */}
      <div
        className="flex items-center justify-between px-5 pb-2"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 1.25rem)' }}
      >
        <div className="flex items-center gap-2">
          <NivaLogo size={28} />
          <span className="text-sm font-bold text-ink tracking-tight">NivaOps</span>
        </div>
        <SignOutBtn onSignOut={handleSignOut} />
      </div>

      {/* Progress dots */}
      <div className="flex items-center justify-center gap-2 mt-6">
        <div className={`h-2 rounded-full transition-all duration-300 ${step >= 1 ? 'w-8 bg-green' : 'w-2 bg-border'}`} />
        <div className={`h-2 rounded-full transition-all duration-300 ${step >= 2 ? 'w-8 bg-green' : 'w-2 bg-border'}`} />
      </div>

      {/* Content */}
      <div className="flex-1 flex flex-col items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm">

          {step === 1 && (
            <form onSubmit={handleStep1} className="flex flex-col gap-6">
              <div>
                <h1 className="font-display text-[28px] font-bold leading-tight tracking-tight text-ink">
                  What's your business called?
                </h1>
                <p className="mt-2 text-sm text-slate2">
                  This is your private workspace — just for you and your team.
                </p>
              </div>

              {error && (
                <p className="text-sm text-coral">{error}</p>
              )}

              <input
                autoFocus
                required
                value={orgName}
                onChange={e => setOrgName(e.target.value)}
                className={inputCls}
                placeholder="e.g. StayB Hostels"
              />

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-green hover:bg-green-hover text-white py-3.5 text-sm font-bold active:scale-[0.98] transition-all"
              >
                Continue
                <ArrowRight className="h-4 w-4" />
              </button>

              <p className="text-center text-xs text-slate2">
                Signed in as <span className="font-semibold text-ink">{email}</span>
              </p>
            </form>
          )}

          {step === 2 && (
            <form onSubmit={handleStep2} className="flex flex-col gap-6">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-leaf mb-3">
                  <CheckCircle2 className="h-4 w-4" />
                  {orgName}
                </div>
                <h1 className="font-display text-[28px] font-bold leading-tight tracking-tight text-ink">
                  Tell us about your first property
                </h1>
                <p className="mt-2 text-sm text-slate2">
                  You can add more properties, rooms, and beds after you're in.
                </p>
              </div>

              {error && (
                <p className="text-sm text-coral">{error}</p>
              )}

              <div className="flex flex-col gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate2 mb-1.5">Property name</label>
                  <input
                    autoFocus
                    value={propertyName}
                    onChange={e => setPropertyName(e.target.value)}
                    className={inputCls}
                    placeholder="e.g. StayB Main Branch"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate2 mb-1.5">
                    How many beds? <span className="font-normal text-slate2/70">(approx. is fine)</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={totalBeds}
                    onChange={e => setTotalBeds(e.target.value)}
                    className={inputCls}
                    placeholder="e.g. 24"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-green hover:bg-green-hover text-white py-3.5 text-sm font-bold active:scale-[0.98] transition-all disabled:opacity-60"
                >
                  {busy
                    ? <Loader2 className="h-4 w-4 animate-spin" />
                    : <ArrowRight className="h-4 w-4" />}
                  Open NivaOps
                </button>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs text-slate2 hover:text-ink transition-colors py-1"
                >
                  Back
                </button>
              </div>
            </form>
          )}

        </div>
      </div>
    </div>
  );
}
