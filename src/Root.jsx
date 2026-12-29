import { useEffect, useState, useCallback, useRef, lazy, Suspense } from 'react';
import { Loader2, X, Download, Share } from 'lucide-react';
import { hasSupabaseConfig,initialAuthRedirect } from './lib/supabase';
import PasswordRecoveryPage from './PasswordRecoveryPage';
import {clearRecoveryMarker,getRecoveryMarker,rememberRecovery} from './utils/authRecovery';
import { getSession, onAuthChange, fetchMemberships, signIn, signOut as endAuthSession } from './services/authService';
import {useToast} from './lib/toast.jsx';
import {useFinanceAccess} from './FinanceControls';
import {chooseWorkspace,workspacePages} from './utils/workspaceAccess';
import {NivaLogo} from './components/NivaLogo';
import {Btn} from './components/ui';
import App from './App.jsx';
import AuthPage from './AuthPage.jsx';
const OnboardingPage = lazy(() => import('./OnboardingPage.jsx'));
const LandingPage = lazy(() => import('./LandingPage.jsx'));
const WaitlistPage = lazy(() => import('./WaitlistPage.jsx'));
const AdminPage = lazy(() => import('./AdminPage.jsx'));
const ListingPage = lazy(() => import('./ListingPage.jsx'));
import TenantIdLinkPage, { linkedTenantId } from './TenantIdLinkPage.jsx';
import RentDraftPage, { linkedRentDraft } from './RentDraftPage.jsx';
import RentBillPage, { linkedRentBill } from './RentBillPage.jsx';

function InstallBanner() {
  const [state, setState] = useState(null); // 'android' | 'ios' | null
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [step, setStep] = useState('banner'); // 'banner' | 'ios-guide'

  useEffect(() => {
    const dismissed = localStorage.getItem('pwa-install-dismissed');
    if (dismissed) return;

    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches
      || window.navigator.standalone;

    if (isStandalone) return; // already installed

    if (isIOS) {
      setState('ios');
      return;
    }

    const handler = e => {
      e.preventDefault();
      setDeferredPrompt(e);
      setState('android');
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const dismiss = () => {
    localStorage.setItem('pwa-install-dismissed', '1');
    setState(null);
  };

  const install = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') setState(null);
      else dismiss();
    }
  };

  if (!state) return null;

  if (state === 'ios' && step === 'ios-guide') {
    return (
      <div className="fixed bottom-20 left-3 right-3 z-[80] bg-ink text-white rounded-2xl p-4 shadow-xl">
        <button onClick={dismiss} className="absolute top-3 right-3 text-white/60 hover:text-white"><X size={16} /></button>
        <p className="font-semibold mb-3 text-sm">Install NivaOps</p>
        <ol className="text-sm text-white/80 space-y-2">
          <li className="flex items-center gap-2">
            <span className="bg-white/20 rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shrink-0">1</span>
            Tap the <Share size={14} className="inline mx-1" /> <strong>Share</strong> button in Safari
          </li>
          <li className="flex items-center gap-2">
            <span className="bg-white/20 rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shrink-0">2</span>
            Scroll down and tap <strong>"Add to Home Screen"</strong>
          </li>
          <li className="flex items-center gap-2">
            <span className="bg-white/20 rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shrink-0">3</span>
            Tap <strong>"Add"</strong> — done!
          </li>
        </ol>
      </div>
    );
  }

  return (
    <div className="fixed bottom-20 left-3 right-3 z-[80] bg-ink text-white rounded-2xl p-4 shadow-xl flex items-center gap-3">
      <div className="w-10 h-10 rounded-xl bg-leaf flex items-center justify-center shrink-0">
        <Download size={18} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-sm">Install NivaOps</p>
        <p className="text-xs text-white/70">Quick access from your home screen</p>
      </div>
      <div className="flex gap-2 shrink-0">
        <button
          onClick={state === 'android' ? install : () => setStep('ios-guide')}
          className="bg-leaf text-white text-xs font-semibold px-3 py-1.5 rounded-lg"
        >
          Install
        </button>
        <button onClick={dismiss} className="text-white/60 hover:text-white"><X size={16} /></button>
      </div>
    </div>
  );
}

const ADMIN_UID = '06d41f5f-07c6-4922-9456-3e935eef72e7';

function FullScreenLoader() {
  return (
    <div className="min-h-screen bg-mist flex items-center justify-center">
      <Loader2 className="h-6 w-6 animate-spin text-slate2" />
    </div>
  );
}

function usePgListingRoute() {
  const match = /^\/pg\/?([^/]*)/.exec(window.location.pathname);
  if (!match) return null;
  return match[1] ? decodeURIComponent(match[1]) : '';
}

export default function Root() {
  return <Suspense fallback={<FullScreenLoader />}><RootContent /></Suspense>;
}

function MemberWorkspaceGate({organizationId,role,children,onSignOut}) {
  const {access,reload}=useFinanceAccess(organizationId,true,true);
  const allowed=access&&!access.error&&workspacePages(role,access.rights||[]).length>0;
  useEffect(()=>{const refresh=()=>{if(document.visibilityState==='visible')reload();};window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  if(!access)return <FullScreenLoader/>;
  if(allowed)return children(access.rights||[]);
  return <div className="min-h-screen today-deck grid place-items-center p-5"><div className="w-full max-w-sm rounded-[22px] border border-border bg-white p-6 space-y-4 text-center">
    <NivaLogo size={48} className="mx-auto"/><h1 className="font-display text-2xl font-bold">{access.error?'Access unavailable':'Access pending'}</h1>
    <p className="text-sm text-slate2">{access.error?'We could not verify your workspace access. Retry before continuing.':'Ask your workspace owner to assign permissions. Your account is signed in, but cannot view workspace data yet.'}</p>
    <Btn className="w-full justify-center" onClick={reload}>Check access</Btn><Btn variant="secondary" className="w-full justify-center" onClick={onSignOut}>Sign out</Btn>
  </div></div>;
}

function RootContent() {
  const pgCity = usePgListingRoute();
  const tenantId = linkedTenantId();
  const rentDraft = linkedRentDraft();
  const rentBill = linkedRentBill();
  const [session, setSession] = useState(undefined);
  const authUserId = useRef(null);
  const [memberships, setMemberships] = useState(undefined);
  const [membershipError, setMembershipError] = useState('');
  const [showAuth, setShowAuth] = useState(true);
  const [adminMode, setAdminMode] = useState(false);
  const [selectedOrg,setSelectedOrg]=useState(null);
  const toast=useToast();
  const signOutRunning=useRef(false);
  const [recoveryUser,setRecoveryUser]=useState(getRecoveryMarker);
  const [recoveryPending,setRecoveryPending]=useState(()=>initialAuthRedirect.recovery&&!getRecoveryMarker());
  const [recoveryProblem,setRecoveryProblem]=useState(false);
  const [authNotice,setAuthNotice]=useState(()=>initialAuthRedirect.linkError?'This sign-in or recovery link is no longer valid. Please request another one.':'');

  const [demoLoading, setDemoLoading] = useState(false);

  const handleTryDemo = async () => {
    setDemoLoading(true);
    try {
      const s = await signIn('demo@stayops.com', 'demo2026');
      setSession(s);
    } catch (e) {
      console.error('Failed to launch demo:', e);
    } finally {
      setDemoLoading(false);
    }
  };

  const loadMemberships = useCallback(async () => {
    const userId = authUserId.current;
    setMembershipError('');
    try {
      const m = await fetchMemberships(userId);
      if (authUserId.current === userId) setMemberships(m);
    } catch (e) {
      if (authUserId.current !== userId) return;
      setMembershipError(e.message || 'Could not load your workspace.');
      setMemberships([]);
    }
  }, []);

  useEffect(() => {
    if (!hasSupabaseConfig) return;
    let active = true;
    let receivedAuthEvent = false;
    function applySession(nextSession,event) {
      const nextUserId = nextSession?.user?.id ?? null;
      if(nextUserId&&(event==='PASSWORD_RECOVERY'||initialAuthRedirect.matchesRecoverySession(nextSession))){
        rememberRecovery(nextUserId);setRecoveryUser(nextUserId);setRecoveryPending(false);setRecoveryProblem(false);setMemberships(undefined);
      }else if(event==='SIGNED_OUT'){
        clearRecoveryMarker();setRecoveryUser(null);setRecoveryPending(false);setRecoveryProblem(false);
      }else if(getRecoveryMarker()&&getRecoveryMarker()!==nextUserId){
        clearRecoveryMarker();setRecoveryUser(null);setRecoveryPending(false);setRecoveryProblem(true);
      }
      if (authUserId.current !== nextUserId) {
        authUserId.current = nextUserId;
        setMemberships(undefined);
        setSelectedOrg(null);
        setMembershipError('');
      }
      setSession(nextSession);
    }

    getSession()
      .then(s => { if (active && !receivedAuthEvent) applySession(s); })
      .catch(() => { if (active && !receivedAuthEvent) applySession(null); });
    const unsub = onAuthChange((s,event) => {
      if (!active) return;
      receivedAuthEvent = true;
      applySession(s,event);
    });
    return () => { active = false; unsub(); };
  }, []);

  useEffect(() => {
    if (!hasSupabaseConfig) return;
    if (session && memberships === undefined&&!recoveryPending&&!recoveryUser&&!recoveryProblem) loadMemberships();
  }, [session, memberships, loadMemberships,recoveryPending,recoveryUser,recoveryProblem]);

  useEffect(()=>{if(!session?.user?.id||recoveryPending||recoveryUser||recoveryProblem)return;const check=()=>{if(document.visibilityState==='visible')loadMemberships();};window.addEventListener('focus',check);return()=>window.removeEventListener('focus',check);},[session?.user?.id,loadMemberships,recoveryPending,recoveryUser,recoveryProblem]);
  useEffect(()=>{if(!recoveryPending||session===undefined)return;const timer=setTimeout(()=>{setRecoveryPending(false);setRecoveryProblem(true);},3000);return()=>clearTimeout(timer);},[recoveryPending,session]);
  const signOut = async ({allDevices=false}={}) => { if(signOutRunning.current)return false;signOutRunning.current=true;try { await endAuthSession({scope:allDevices?'global':'local'}); authUserId.current=null;clearRecoveryMarker();setRecoveryUser(null);setRecoveryPending(false);setRecoveryProblem(false);setSession(null);setMemberships(undefined);setSelectedOrg(null);setShowAuth(true);setAdminMode(false);return true; } catch(e) { toast.error('Could not sign out. Please retry.');return false; } finally {signOutRunning.current=false;} };
  const finishReset=async()=>{if(await signOut({allDevices:true}))setAuthNotice('Password updated. Sign in with your new password.');};
  const closeFailedRecovery=async()=>{if(session){await signOut();}else{clearRecoveryMarker();setRecoveryUser(null);setRecoveryPending(false);setRecoveryProblem(false);setShowAuth(true);}setAuthNotice('Request a new password reset link from the sign-in screen.');};

  if (pgCity !== null) {
    return <ListingPage city={pgCity} />;
  }

  if (!hasSupabaseConfig) return <App />;

  if (session === undefined||recoveryPending) return <FullScreenLoader />;
  if(recoveryProblem||(recoveryUser&&session?.user?.id!==recoveryUser)) return <div className="min-h-screen today-deck grid place-items-center p-4"><div className="w-full max-w-sm rounded-[22px] border border-border bg-white p-6 space-y-3 text-center"><NivaLogo size={48} className="mx-auto"/><h1 className="text-xl font-bold">Reset link unavailable</h1><p className="text-sm text-slate2">The password recovery session could not be verified. Please request a new link.</p><Btn className="w-full justify-center" onClick={closeFailedRecovery}>Back to sign in</Btn></div></div>;
  if(recoveryUser&&session?.user?.id===recoveryUser)return <PasswordRecoveryPage email={session.user.email} onFinish={finishReset} onCancel={()=>signOut()}/>;

  // ── Not signed in ──────────────────────────────────────────────────────────
  if (!session) {
    if (showAuth) {
      return (
        <AuthPage
          onAuthed={setSession}
          notice={authNotice}
          onBack={() => setShowAuth(false)}
        />
      );
    }
    return (
      <LandingPage
        onShowAuth={() => setShowAuth(true)}
        onTryDemo={handleTryDemo}
        demoLoading={demoLoading}
      />
    );
  }

  // ── Signed in — loading memberships ────────────────────────────────────────
  if (memberships === undefined) return <FullScreenLoader />;


  if (rentBill) return <RentBillPage key={session.user.id + rentBill} id={rentBill} />;
  if (rentDraft) return <RentDraftPage key={session.user.id + rentDraft} id={rentDraft} />;
  if (tenantId) return <TenantIdLinkPage key={session.user.id + tenantId} tenantId={tenantId} userId={session.user.id} />;

  if(membershipError)return <div className="min-h-screen today-deck grid place-items-center p-5"><div className="w-full max-w-sm rounded-[22px] border bg-white p-6 space-y-3"><h1 className="text-xl font-bold">Could not load workspace</h1><p className="text-sm text-slate2">Retry to confirm your existing workspace access.</p><Btn onClick={()=>{setMemberships(undefined);loadMemberships();}}>Retry</Btn><Btn variant="secondary" onClick={signOut}>Sign out</Btn></div></div>;

  // ── Admin (check before org — admin has no org membership) ────────────────
  if (session.user?.id === ADMIN_UID && (adminMode || (memberships.length === 0 && !membershipError))) {
    return <AdminPage onSignOut={signOut} onOpenApp={() => setAdminMode(false)} />;
  }

  // ── No org yet → onboarding ────────────────────────────────────────────────
  if (memberships.length === 0) {
    return (
      <OnboardingPage
        email={session.user?.email}
        onCreated={loadMemberships}
        onSignOut={signOut}
      />
    );
  }

  const activeOrg=chooseWorkspace(memberships,selectedOrg);
  const workspaces=memberships.filter(org=>org.approved);
  const switchWorkspace=id=>{if(workspaces.some(w=>w.organizationId===id))setSelectedOrg(id);};

  // ── Org not approved → waitlist ────────────────────────────────────────────
  if (!activeOrg.approved) {
    return (
      <WaitlistPage
        email={session.user?.email}
        onSignOut={signOut}
      />
    );
  }

  // Scope every session to the selected approved organization. Do not reuse a previous organization's UI state.
  const renderApp=rights=><App key={session.user.id+activeOrg.organizationId+JSON.stringify(rights)}
        session={session} organizationName={activeOrg.name} organizationId={activeOrg.organizationId}
        role={activeOrg.role} plan={activeOrg.plan??'starter'} workspaceRights={rights}
        workspaces={workspaces} onWorkspaceChange={switchWorkspace}
        onSignOut={signOut} isAdmin={session.user?.id===ADMIN_UID} onOpenAdmin={()=>setAdminMode(true)}/>;
  return <>
    {activeOrg.role==='owner'?renderApp([]):<MemberWorkspaceGate key={session.user.id+activeOrg.organizationId} organizationId={activeOrg.organizationId} role={activeOrg.role} onSignOut={signOut}>{renderApp}</MemberWorkspaceGate>}
    <InstallBanner />
  </>;
}
