import GoodwillRefundPanel from './components/GoodwillRefundPanel';
import RentCycleReview from './components/RentCycleReview';
import {StaffPermissionEditor,useFinanceAccess} from './FinanceControls';
import {hasWorkspaceRight,workspacePages} from './utils/workspaceAccess';
import {temporaryPassword,NEW_PASSWORD_MIN} from './utils/authRecovery';
import { nextTenantPanel } from './utils/tenantPanels';
import { payee, number } from './utils/staybMessage';
import ShortStayRelocation from './components/ShortStayRelocation';
import HomeMoveOuts from './components/HomeMoveOuts';
import { ReturningTenant, useStayLookup } from './components/ReturningTenant';
import { checkInStatus } from './utils/checkInStatus';
import { ReceiptFields } from './components/ui';
import { MessageDialog, stayBOrg } from './BookingWhatsApp'
import MealAdmin from './MealAdmin'
import AnnouncementAdmin from './AnnouncementAdmin'
import EnquiryPushSettings, {disableEnquiryPushOnSignOut} from './components/EnquiryPushSettings'
import MenuAction from './components/MenuAction';
import { FormHeading, FormSection } from './components/FormHeading';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from './lib/toast.jsx';
import {
  BarChart2, BedDouble, Camera, CheckCircle2, ChevronDown, ChevronRight, Eye, EyeOff,
  DoorOpen, Home, Loader2, LogOut, MessageCircle, MoreHorizontal, MoreVertical, Pencil, Plus, ReceiptText, RotateCcw, Save, Search, ShieldCheck, Sparkles, Trash2, UserPlus, Users, X,
} from 'lucide-react';
import { createTenant, moveTenant, vacateTenant, giveVacateNotice, cancelVacateNotice, undoVacate, fetchTenants, fetchVacatedTenants, fetchMovedOutThisMonth, forfeitDeposit, returnDeposit, updateTenant, fetchDepositSettlementsForMonth } from './services/tenantService';
import { matchesResident, restoreBlock, nextRenewal, incoming } from './utils/stayReview';
import { addIncomeRecord, attachTenantId, fetchIncomeRecords } from './services/incomeService';
import { ensurePaymentRecords, fetchPaymentRecords, fetchRentReceipts } from './services/paymentService';
import { logActivity, fetchRecentActivity } from './services/activityService';
import { fetchProperties, fetchRoomsWithBeds, fetchRoomsWithOccupants, updatePropertyUpiId, updatePropertyName, createProperty, archiveProperty, fetchPropertyArchiveCounts } from './services/propertyService';
import { fetchExpenses, fetchCommonExpenses } from './services/financeService';
import { seedSampleWorkspace, clearSampleWorkspace } from './services/seedService';
import { dateInIndia } from './utils/receiptDate';
import Bookings from './Bookings'
import { CalendarDays as BookingIcon } from 'lucide-react'
import { Requests } from './BookingPortal'
import { supportsStayBEnquiries } from './utils/enquiryMatches';
import { fetchBookings, saveFutureBooking } from './services/bookingService';
import { hasSupabaseConfig, supabase } from './lib/supabase';
import { periodTotals } from './utils/periodTotals';
import { STATUS, computeRecordStatus, computeTenantStatus } from './utils/paymentStatus';
import { isAcRoom, defaultMonthlyRent } from './utils/roomPricing';
import { monthlyAdmissionPrefill } from './utils/monthlyAdmission';
import { calculateMoveInFinancials, isBusinessExpense } from './utils/financialEngine';
import RoomsPage from './RoomsPage';
import { WorkspaceSearch, DailyAttention } from './components/DailyWorkspace';
import { TodayBoard, useTodayRooms } from './components/TodayBoard';
import FinancePage from './FinancePage';
import {ResidentInviteButton} from './ResidentPortalAdmin';
import ExpenseBreakdown from './components/ExpenseBreakdown';
import TenantProfile, { TenantRentStatus, StayHistory } from './TenantProfile';
import { NivaLogo } from './components/NivaLogo';
import {
  fmt, Label, Card, SectionHeader, Btn, IconBtn,
  StatusBadge, PageLoader, StatStrip, ConfirmInline, EmptyState,
  MoneyInput, normalizePhone, isValidPhone, SignOutBtn, VacateModal,
} from './components/ui';



export function ArchivePropertyModal({ property, onConfirm, onClose, busy, countProperty = fetchPropertyArchiveCounts }) {
  const [counts, setCounts] = useState(null);
  const [name, setName] = useState('');
  useEffect(() => {
    let current = true;
    countProperty(property.id)
      .then(result => { if (current) setCounts(result); })
      .catch(() => { if (current) setCounts(false); });
    return () => { current = false; };
  }, [countProperty, property.id]);
  const canArchive = !busy && Boolean(counts) && name.trim() === property.name;
  const close = () => { if (!busy) onClose(); };
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4" onClick={close}
      onKeyDown={e => { if (e.key === 'Escape') close(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="archive-title"
        className="w-full max-w-xs rounded-2xl border border-border bg-white p-6" onClick={e => e.stopPropagation()}>
        <h2 id="archive-title" className="break-words text-lg font-bold text-ink">Archive {property.name}?</h2>
        <p className="mt-2 text-sm text-slate2">This removes the property from active views. Its records are kept.</p>
        <p className="mt-2 text-sm" role="status">{counts === false ? 'Could not verify the counts. Close this dialog and try again.'
          : counts ? `${counts.tenants} active ${counts.tenants === 1 ? 'tenant' : 'tenants'} · ${counts.rooms} ${counts.rooms === 1 ? 'room' : 'rooms'}`
          : 'Checking this property…'}</p>
        <form className="mt-4 space-y-4" onSubmit={e => { e.preventDefault(); if (canArchive) onConfirm(); }}>
          <label className="block break-words text-sm text-ink">Type <strong>{property.name}</strong> to confirm
            <input className="mt-2 block w-full rounded-xl border border-border p-2.5" value={name}
              onChange={e => setName(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
          </label>
          <div className="flex gap-2">
            <Btn type="button" variant="secondary" className="min-h-11 flex-1" autoFocus disabled={busy} onClick={close}>Cancel</Btn>
            <Btn type="submit" variant="destructive" className="min-h-11 flex-1" disabled={!canArchive}>{busy ? 'Archiving…' : 'Archive'}</Btn>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

function RenamePropertyModal({ currentName, onSave, onClose }) {
  const [name, setName] = useState(currentName);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === currentName) { onClose(); return; }
    setBusy(true);
    try { await onSave(trimmed); onClose(); }
    finally { setBusy(false); }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/30 "
      onClick={onClose}>
      <div className="w-full max-w-xs rounded-2xl bg-white border border-black/[0.08] shadow-2xl p-6"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-xl font-bold tracking-tight text-ink">Rename property</h2>
          <button onClick={onClose} className="text-slate2 hover:text-ink"><X className="h-4 w-4" /></button>
        </div>
        <form onSubmit={handleSubmit} className="entry-form flex flex-col gap-3">
          <input
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            className="w-full rounded-xl border border-border px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green/30 focus:border-green"
          />
          <button type="submit" disabled={busy || !name.trim()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-green text-white py-2.5 text-sm font-bold hover:bg-green-hover shadow-sm transition-colors disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
}

function PropertyPill({ properties, selectedId, onChange, loading, canAddProperty, onAddProperty, onArchiveProperty, onRenameProperty, fullWidth, compact = false, isOwner = true }) {
  const [showRename, setShowRename] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const menuRef = useRef(null);
  const selectedProperty = properties.find(p => p.id === selectedId);

  useEffect(() => {
    if (!showMenu) return;
    function onClickOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setShowMenu(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [showMenu]);

  if (loading) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-slate2">
        <Loader2 className="h-3 w-3 animate-spin" />Loading…
      </div>
    );
  }
  return (
    <div className={`flex min-w-0 items-center gap-1.5 ${fullWidth ? 'w-full' : ''}`}>
      {properties.length > 0 && (
        <div className={`relative ${fullWidth ? 'flex-1 min-w-0' : ''}`}>
          <select
            aria-label="Property"
            value={selectedId}
            onChange={e => onChange(e.target.value)}
            className={`appearance-none truncate rounded-[14px] bg-white shadow-card pl-3.5 pr-8 ${compact ? 'min-h-11 text-sm' : 'py-1.5 text-xs'} font-semibold text-ink border border-black/[0.06] hover:border-black/[0.15] focus:outline-none focus:ring-2 focus:ring-tint/20 cursor-pointer transition-colors ${fullWidth ? 'w-full' : ''}`}
          >
            {properties.map(p => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate2" />
        </div>
      )}
      {!compact && canAddProperty && isOwner && (
        <button
          type="button"
          onClick={onAddProperty}
          title="Add property"
          className="inline-flex items-center justify-center rounded-full bg-[#F5F5F7] border border-black/[0.06] p-1.5 text-slate2 hover:bg-black/[0.05] hover:text-ink transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      )}
      {!compact && isOwner && selectedId && properties.length > 0 && (
        <div className="relative" ref={menuRef} onKeyDown={event => {
          if (showMenu && event.key === 'Escape') {
            setShowMenu(false);
            event.currentTarget.querySelector('button').focus();
          }
        }}>
          <button
            type="button"
            onClick={() => setShowMenu(v => !v)}
            aria-label="Property actions" aria-expanded={showMenu}
            className="inline-flex items-center justify-center rounded-full bg-[#F5F5F7] border border-black/[0.06] p-1.5 text-slate2 hover:bg-black/[0.05] hover:text-ink transition-colors"
          >
            <MoreVertical className="h-3.5 w-3.5" />
          </button>
          {showMenu && (
            <div className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-[18px] border border-border bg-white shadow-lift">
              <p className="today-deck break-words px-4 py-3 font-display font-bold text-ink">{selectedProperty?.name}</p>
              <div className="p-2">
                <MenuAction icon={Pencil} onClick={() => { setShowRename(true); setShowMenu(false); }}>Rename</MenuAction>
                <MenuAction icon={Trash2} danger onClick={() => { setShowMenu(false); onArchiveProperty(selectedProperty); }}>Archive property</MenuAction>
              </div>
            </div>
          )}
        </div>
      )}
      {showRename && selectedProperty && (
        <RenamePropertyModal
          currentName={selectedProperty.name}
          onSave={onRenameProperty}
          onClose={() => setShowRename(false)}
        />
      )}
    </div>
  );
}

function AddPropertyModal({ organizationId, onCreated, onClose }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const prop = await createProperty(organizationId, name);
      onCreated(prop);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/30 "
      onClick={onClose}>
      <div className="w-full max-w-xs rounded-2xl bg-white border border-black/[0.08] shadow-2xl p-6"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-xl font-bold tracking-tight text-ink">Add property</h2>
          <button onClick={onClose} className="text-slate2 hover:text-ink"><X className="h-4 w-4" /></button>
        </div>
        {error && <p className="text-xs text-coral mb-3">{error}</p>}
        <form onSubmit={handleSubmit} className="entry-form flex flex-col gap-3">
          <input
            autoFocus
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Property name"
            className="w-full rounded-xl border border-border px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green/30 focus:border-green"
          />
          <button type="submit" disabled={busy || !name.trim()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-green text-white py-2.5 text-sm font-bold hover:bg-green-hover shadow-sm transition-colors disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Create property
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
}

// ─── header ──────────────────────────────────────────────────────────────────

function UpdateAppButton({ className = '' } = {}) {
  const toast = useToast();
  const [updating, setUpdating] = useState(false);

  const [updatePending, setUpdatePending] = useState(false);

  useEffect(() => {
    const entry = [...document.scripts].find(script =>
      script.type === 'module' && new URL(script.src, location.href).pathname.startsWith('/assets/')
    );
    if (!entry) return;

    let active = true;
    let checking = false;
    async function checkVersion() {
      if (checking || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const response = await fetch(window.location.href, {
          cache: 'no-store',
          signal: AbortSignal.timeout(12000),
        });
        if (!response.ok) return;
        const html = new DOMParser().parseFromString(await response.text(), 'text/html');
        const latest = [...html.scripts].find(script =>
          script.type === 'module' &&
          new URL(script.getAttribute('src') || '', response.url).pathname.startsWith('/assets/')
        );
        if (active && latest) {
          setUpdatePending(new URL(latest.getAttribute('src'), response.url).pathname !== new URL(entry.src).pathname);
        }
      } catch {
        // Keep the last known status when offline.
      } finally {
        checking = false;
      }
    }

    checkVersion();
    document.addEventListener('visibilitychange', checkVersion);
    const timer = window.setInterval(checkVersion, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkVersion);
    };
  }, []);

  async function updateApp() {
    setUpdating(true);
    try {
      const response = await fetch(window.location.href, {
        cache: 'no-store',
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error('App download unavailable');
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration) await registration.update();
      window.location.reload();
    } catch {
      setUpdating(false);
      toast.error('Could not update NivaOps. Check your connection and try again.');
    }
  }

  return (
    <Btn variant="secondary" size="sm" className={`min-h-11 shrink-0 ${className}`} disabled={updating} onClick={updateApp}>
      {updating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
      {updating ? 'Updating…' : updatePending ? 'Update available' : 'Reload app'}
    </Btn>
  );
}

function orgInitials(name) {
  const caps = String(name || '').match(/[A-Z]/g)?.join('') ?? '';
  return (caps.length >= 2 ? caps : String(name || 'N').replace(/\s+/g, '')).slice(0, 2).toUpperCase();
}

export function Header({ organizationName, properties, selectedPropertyId, onPropertyChange, onOpenPropertyRooms, loadingProperties, onSignOut, isAdmin, onOpenAdmin, canAddProperty, onAddProperty, onArchiveProperty, onRenameProperty, onGoHome, showProperty = true, isOwner = true, canManagePush = false, canMeals=true, canResidentAccess=true, canOpenRooms=true, roleLabel, workspaces=[], currentWorkspaceId, onWorkspaceChange, onOpenTeam, search, pageTitle, scrolled }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const menuDialog = useRef(null);
  const menuTrigger = useRef(null);
  const selected = properties.find(p => p.id === selectedPropertyId);
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const dialog = menuDialog.current;
    dialog.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { if (dialog.open) dialog.close(); document.body.style.overflow = previous; };
  }, [mobileMenuOpen]);
  function closeMenu() { setMobileMenuOpen(false); }
  function runMenuAction(action) { closeMenu(); action?.(); }
  const handleLogoClick = onGoHome;

  const actions = (
    <>
      {showProperty && <PropertyPill
        properties={properties}
        selectedId={selectedPropertyId}
        onChange={onPropertyChange}
        loading={loadingProperties}
        canAddProperty={canAddProperty}
        onAddProperty={onAddProperty}
        onArchiveProperty={onArchiveProperty}
        onRenameProperty={onRenameProperty}
        isOwner={isOwner}
      />}
      {isAdmin && (
        <button
          type="button"
          onClick={onOpenAdmin}
          title="Admin panel"
          className="inline-flex items-center justify-center rounded-lg bg-mist p-2 text-slate2 border border-border hover:bg-border hover:text-ink transition-colors"
        >
          <ShieldCheck className="h-4 w-4" />
        </button>
      )}
      <UpdateAppButton />
      {onSignOut && <SignOutBtn onSignOut={onSignOut} />}
    </>
  );

  return (
    <header className={`sticky top-0 z-40 border-b px-4 py-2.5 transition-[background-color,border-color] duration-200 sm:px-6 ${scrolled ? 'border-black/[0.07] bg-white/80 backdrop-blur-xl backdrop-saturate-150' : 'border-transparent bg-light'}`} style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.625rem)' }}>
      <div className="mx-auto max-w-5xl">
        <div className="flex items-center justify-between gap-2 sm:gap-3">
          <button type="button" onClick={handleLogoClick} className={`flex min-h-11 min-w-0 items-center gap-2.5 text-left lg:hidden ${showProperty ? 'shrink-0' : 'flex-1'}`} aria-label={`${organizationName || 'NivaOps'} home`}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-[#0F1412] font-display text-[13px] font-bold text-white shadow-[inset_0_0_0_1.5px_rgba(43,212,125,.55)]">{orgInitials(organizationName)}</span>
            {!showProperty && <span className="min-w-0">
              <span key={scrolled ? 't' : 'o'} className="animate-fade-in block truncate text-[16px] font-bold leading-tight text-ink">{scrolled && pageTitle ? pageTitle : organizationName || 'NivaOps'}</span>
              <span className="block truncate text-xs text-slate2">{scrolled && pageTitle ? organizationName : properties.length > 1 ? 'All properties' : selected?.name ?? ''}</span>
            </span>}
          </button>
          <div className="hidden sm:flex items-center gap-2 lg:ml-auto">{actions}</div>
          <div className="min-w-0 max-w-64 flex-1 sm:hidden">
            {showProperty && (
            <PropertyPill
              properties={properties}
              selectedId={selectedPropertyId}
              onChange={onPropertyChange}
              loading={loadingProperties}
              fullWidth
              compact
            />)}
          </div>
          {search}
          <button
            type="button"
            ref={menuTrigger}
            onClick={() => setMobileMenuOpen(true)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-white shadow-card text-slate2 transition-colors hover:bg-ink/[0.09] hover:text-ink"
            aria-label="Workspace menu"
            aria-haspopup="dialog"
            aria-expanded={mobileMenuOpen}
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
        </div>
      </div>

      {mobileMenuOpen && createPortal(
        <dialog ref={menuDialog} aria-label="Workspace menu" onCancel={e => { e.preventDefault(); closeMenu(); }} onClick={e => { if (e.target === e.currentTarget) closeMenu(); }}
          className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto overscroll-contain [scrollbar-gutter:auto] rounded-t-[24px] border-0 bg-mist p-0 text-ink shadow-lift backdrop:bg-ink/40 sm:inset-0 sm:m-auto sm:max-w-md sm:rounded-[22px]">
          <div className="pb-[max(1rem,env(safe-area-inset-bottom))]">
            <header className="today-deck p-4">
              <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-ink/15" aria-hidden="true" />
              <div className="flex items-center gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-white shadow-card"><NivaLogo size={24} /></div>
                <div className="min-w-0 flex-1">
                  <h2 className="break-words font-display text-[22px] font-bold leading-tight tracking-tight">{organizationName || 'Workspace'}</h2>
                  <p className="text-[13px] text-slate2">{roleLabel||(isOwner ? 'Owner' : 'Workspace member')}</p>
                </div>
                <IconBtn aria-label="Close menu" onClick={closeMenu} className="min-h-11 min-w-11 bg-white shadow-card"><X size={18} /></IconBtn>
              </div>
            </header>
            <div className="space-y-4 px-4 pt-4">
              {workspaces.length>1&&<section><label className="block text-xs font-semibold text-slate2">Switch workspace<select aria-label="Switch workspace" className="mt-2 min-h-11 w-full rounded-xl border border-border bg-white px-3 text-sm" value={currentWorkspaceId||''} onChange={e=>runMenuAction(()=>onWorkspaceChange?.(e.target.value))}>{workspaces.map(w=><option key={w.organizationId} value={w.organizationId}>{w.name} · {w.role}</option>)}</select></label></section>}
              {canOpenRooms&&<section>
                <h3 className="mb-2 px-1 text-[13px] font-semibold text-slate2">Open Rooms</h3>
                <div className="space-y-1 rounded-[18px] bg-white p-2 shadow-card">
                  {loadingProperties ? <p className="p-3 text-sm text-slate2">Loading properties…</p> : properties.map(p => (
                    <button key={p.id} type="button" aria-label={`Open Rooms for ${p.name}`} onClick={() => runMenuAction(() => onOpenPropertyRooms(p.id))}
                      className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-mist">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-tint/[0.08] text-tint"><BedDouble size={17} /></span>
                      <span className="min-w-0 flex-1 break-words text-sm font-semibold">{p.name}</span>
                      <ChevronRight size={16} className="shrink-0 text-slate2" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>}
              {isOwner && (selected || canAddProperty) && <details className="group rounded-[18px] bg-white px-2 py-1 shadow-card">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                  Property settings
                  <ChevronDown size={16} className="text-slate2 group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="pb-1">
                  {canAddProperty && <MenuAction icon={Plus} onClick={() => runMenuAction(onAddProperty)}>Add property</MenuAction>}
                  {selected && <>
                    <p className="break-words px-2 pt-2 text-xs font-semibold text-slate2">{selected.name}</p>
                    <MenuAction icon={Pencil} onClick={() => runMenuAction(() => setRenameOpen(true))}>Rename property</MenuAction>
                    <MenuAction icon={Trash2} danger onClick={() => runMenuAction(() => onArchiveProperty(selected))}>Archive property</MenuAction>
                  </>}
                </div>
              </details>}
              <section>
                <h3 className="mb-2 px-1 text-[13px] font-semibold text-slate2">App & account</h3>
                <div className="rounded-[18px] bg-white p-2 shadow-card">
                  <UpdateAppButton className="w-full !justify-start !gap-3 !border-0 !px-2 !text-sm [&>svg]:h-8 [&>svg]:w-8 [&>svg]:rounded-[10px] [&>svg]:bg-tint/10 [&>svg]:p-2 [&>svg]:text-tint" />
                  {canManagePush && <EnquiryPushSettings/>}
                  {onOpenTeam&&<MenuAction icon={Users} onClick={()=>runMenuAction(onOpenTeam)}>Team & access</MenuAction>}
                  {(canMeals||canResidentAccess||isOwner)&&<MealAdmin key={selectedPropertyId} propertyId={selectedPropertyId} inMenu canManageWelcome={isOwner} canMeals={canMeals} canResidentAccess={canResidentAccess}/>}
                  {isAdmin && <MenuAction icon={ShieldCheck} onClick={() => runMenuAction(onOpenAdmin)}>Admin panel</MenuAction>}
                  {onSignOut && <MenuAction icon={LogOut} danger onClick={() => runMenuAction(() => setSignOutOpen(true))}>Sign out</MenuAction>}
                </div>
              </section>
            </div>
          </div>
        </dialog>, document.body
      )}
      {renameOpen && selected && <RenamePropertyModal currentName={selected.name} onSave={onRenameProperty} onClose={() => setRenameOpen(false)} />}
      {signOutOpen && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4" onClick={() => setSignOutOpen(false)}>
        <div role="dialog" aria-modal="true" aria-label="Confirm sign out" className="w-full max-w-xs rounded-2xl bg-white p-5 shadow-lift" onClick={e => e.stopPropagation()}>
          <h2 className="font-semibold">Sign out?</h2><p className="mt-2 text-sm text-slate2">You'll need to sign in again to access your workspace.</p><div className="mt-4 flex gap-2"><Btn variant="secondary" className="min-h-11 flex-1" onClick={() => setSignOutOpen(false)}>Cancel</Btn><Btn variant="destructive" className="min-h-11 flex-1" onClick={() => { setSignOutOpen(false); onSignOut(); }}>Sign out</Btn></div>
        </div></div>, document.body)}

    </header>
  );
}

// ─── nav ─────────────────────────────────────────────────────────────────────

const PAGES = [
  { id: 'dashboard', label: 'Home',     icon: Home },
  { id: 'rooms',     label: 'Rooms',    icon: BedDouble },
  { id: 'bookings', label: 'Bookings', icon: BookingIcon },
  { id: 'tenants',   label: 'Tenants',  icon: Users },
  { id: 'finance',   label: 'Finance',  icon: BarChart2 },
];

function NavigationItems({ active, onChange, layout, allowedPages=PAGES.map(p=>p.id) }) {
  const mobile = layout === 'mobile';
  const sidebar = layout === 'sidebar';
  return PAGES.filter(p=>allowedPages.includes(p.id)).map(({ id, label, icon: Icon }) => {
    const selected = active === id;
    const arrangement = mobile ? 'min-w-0 flex-col gap-0.5 py-1' : sidebar ? 'w-full gap-3 px-3 py-2.5' : 'flex-1 justify-center gap-2 py-1.5';
    return (
      <button key={id} type="button" onClick={() => onChange(id)} aria-current={selected ? 'page' : undefined}
        className={`flex min-h-11 items-center rounded-[14px] font-medium transition-colors focus-visible:outline-tint ${arrangement} ${mobile ? 'text-[11px]' : 'text-sm'} ${selected ? 'font-semibold text-tint' : 'text-slate2 hover:bg-mist hover:text-ink'} ${selected && !mobile ? 'bg-tint/[0.08]' : ''}`}>
        <span className={`grid shrink-0 place-items-center rounded-[11px] ${mobile ? 'h-8 w-12' : 'h-8 w-8'} ${selected ? 'bg-tint text-white shadow-card' : ''}`}>
          <Icon size={mobile ? 20 : 18} aria-hidden="true" />
        </span>
        {label}
        {sidebar && selected && <span aria-hidden="true" className="ml-auto h-1.5 w-1.5 rounded-full bg-tint" />}
      </button>
    );
  });
}

function BottomNav(props) {
  return (
    <nav aria-label="Main navigation" className="fixed inset-x-0 bottom-0 z-50 grid border-t border-border bg-white px-2 pt-1 shadow-[0_-4px_20px_rgba(15,23,42,0.04)] sm:hidden"
      style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 8px)',gridTemplateColumns:`repeat(${Math.max(1,props.allowedPages?.length||5)}, minmax(0,1fr))` }}>
      <NavigationItems {...props} layout="mobile" />
    </nav>
  );
}

function Sidebar({ active, onChange, allowedPages }) {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col overflow-y-auto border-r border-border bg-white lg:flex" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      <button type="button" onClick={() => onChange('dashboard')} className="today-deck flex h-20 shrink-0 items-center gap-2.5 px-5 text-left">
        <span className="grid h-10 w-10 place-items-center rounded-[13px] bg-white shadow-card"><NivaLogo size={24} /></span>
        <span className="font-display text-xl font-bold tracking-tight text-ink">Niva<span className="text-tint">Ops</span></span>
      </button>
      <nav aria-label="Main navigation" className="flex flex-col gap-1.5 px-3 py-5">
        <NavigationItems active={active} onChange={onChange} layout="sidebar" allowedPages={allowedPages} />
      </nav>
    </aside>
  );
}

function TopNav(props) {
  return (
    <nav aria-label="Main navigation" className="mx-6 hidden gap-1 rounded-[18px] bg-white p-1 shadow-card sm:flex lg:hidden">
      <NavigationItems {...props} layout="tablet" />
    </nav>
  );
}

// ─── bed selector ────────────────────────────────────────────────────────────

function BedSelector({ rooms, loadingRooms, properties, propertyId, roomId, bedId, onPropertyChange, onRoomChange, onBedChange, editingBedId, reservedBedId, bookingMode, joinDate }) {
  const selectedRoom = rooms.find(r => r.id === roomId);
  const notice = b => b?.status==='occupied' && b.occupancy?.notice_end_date;
  const departure = notice(selectedRoom?.beds.find(b=>b.id===bedId));
  const shortUntil=b=>b?.status==='occupied'&&!b.occupancy&&!b.tenant&&b.shortStay?.expected_checkout;
  const shortEligible=b=>Boolean(shortUntil(b)&&!b.booking);
  const selectedShort=shortUntil(selectedRoom?.beds.find(b=>b.id===bedId));
  const isSelectableBed = b =>
    (b.status === 'available' && !b.booking) ||
    (bookingMode && notice(b) && !b.booking) || shortEligible(b) ||
    b.id === editingBedId ||
    b.id === reservedBedId ||
    b.id === bedId;

  const availableBeds = selectedRoom?.beds?.filter(isSelectableBed) ?? [];

  const selectCls = 'w-full appearance-none rounded-lg border border-border bg-white px-3 py-2.5 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink disabled:bg-mist disabled:text-slate2';

  const fields = [
    {
      label: 'Property', value: propertyId,
      onChange: e => { onPropertyChange(e.target.value); onRoomChange(''); onBedChange(''); },
      disabled: false,
      options: properties.map(p => ({ value: p.id, label: p.name })),
      placeholder: 'Select property',
    },
    {
      label: 'Room', value: roomId,
      onChange: e => { onRoomChange(e.target.value); onBedChange(''); },
      disabled: !propertyId || loadingRooms,
      options: rooms.map(r => {
        const free = r.beds?.filter(isSelectableBed).length ?? 0;
        const leaving = r.beds.filter(b=>isSelectableBed(b) && notice(b)).length;
        const gaps=r.beds.filter(shortEligible).length;
        return { value: r.id, label: `Room ${r.room_number}${isAcRoom(r.id) ? ' · AC · ₹9,000' : ''} (${free-leaving-gaps} free${leaving?' · '+leaving+' on notice':''}${gaps?' · '+gaps+' short stay':''})`, disabled: free === 0 };
      }).sort((a,b)=>Number(a.disabled)-Number(b.disabled)),
      placeholder: loadingRooms ? 'Loading…' : 'Select room',
    },
    {
      label: 'Bed', value: bedId,
      onChange: e => onBedChange(e.target.value),
      disabled: !roomId,
      options: availableBeds.map(b => ({
        value: b.id,
        label: shortUntil(b) ? `Bed ${b.bed_number} · Short stay until ${shortUntil(b).slice(0,10)}` : notice(b) ? `Bed ${b.bed_number} · Vacating ${notice(b)}` : b.status === 'reserved' ? `Bed ${b.bed_number} (Reserved)` : `Bed ${b.bed_number}`,
      })),
      placeholder: 'Select bed',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      {fields.map(field => (
        <label key={field.label} className={field.label === 'Property' ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
          <Label>{field.label}</Label>
          <div className="relative mt-1.5">
            <select
              required
              value={field.value}
              onChange={field.onChange}
              disabled={field.disabled}
              className={selectCls}
            >
              <option value="">{field.placeholder}</option>
              {field.options.map(o => (
                <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate2" />
          </div>
        </label>
      ))}
      {selectedShort&&<p role="status" className="sm:col-span-2 rounded-lg border border-border p-3 text-sm text-slate2">Short stay until {selectedShort.slice(0,10)}. Monthly booking takes priority. Relocate the guest before actual monthly check-in.</p>}
      {departure && !editingBedId && <p role="status" className="sm:col-span-2 rounded-xl bg-violet-50 p-3 text-sm text-violet-900">
        {bookingMode ? (joinDate<departure ? 'Choose a joining date on or after '+departure+'.' : 'On notice until '+departure+'. The current tenant stays active until checkout.') : 'Complete the current tenant’s checkout before check-in.'}
      </p>}
    </div>
  );
}

// ─── tenant form ─────────────────────────────────────────────────────────────

const emptyForm = {
  name: '', phone: '', propertyId: '', roomId: '', bedId: '',
  monthlyRent: String(defaultMonthlyRent()),
  admissionFee: '500', depositAmount: '500', moveInCollection: String(defaultMonthlyRent() + 1000),
};

function newStay() {
  const joinDate = dateInIndia();
  return { ...emptyForm, joinDate, rentDueDay: String(Math.min(Number(joinDate.slice(-2)), 30)) };
}

function newDayGuest() {
  return { name: '', phone: '', daily_rate: '', days: '1', date: dateInIndia() };
}

function TenantForm({ initialTenant, properties, defaultPropertyId, prefill, onSubmit, onCancel, saving, onAddDayGuest, canRecordMoveIn, onShortMove, canReviewCycle, onRentCycleApplied }) {
  const admissionRequest = useRef(null);
  const dirty=useRef(false);
  useEffect(()=>{
    function warn(e) { if(dirty.current){ e.preventDefault(); e.returnValue=''; } }
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[]);
  const closeDraft=()=>{ if (!saving && (!dirty.current || window.confirm('Discard unsaved changes?'))) onCancel(); };
  const [form, setForm] = useState(newStay);
  const fullPhone = form.phone;
  const [payment, setPayment] = useState('');
  const [receipt, setReceipt] = useState({method:'UPI',reference:''});
  const [checkIn, setCheckIn] = useState(false);
  const [roomData, setRoomData] = useState(null);
  const [roomRevision,setRoomRevision]=useState(0),[relocating,setRelocating]=useState(false);
  const propertyId = form.propertyId;
  const bookingId = prefill?.bookingId;
  const [bookingMessageId, setBookingMessageId] = useState(null);
  const canOpenBookingMessage = Boolean(bookingId && !initialTenant && !checkIn &&
    prefill.prefillPhone && properties.some(p => p.id === prefill.propertyId && p.organization_id === stayBOrg));
  useEffect(() => {
    let active = true;
    setRoomData(null);
    if (!propertyId) return;
    fetchRoomsWithOccupants(propertyId)
      .then(rooms => { if (active) setRoomData({ propertyId, rooms }); })
      .catch(() => { if (active) setRoomData({ propertyId, rooms: [], error: true }); });
    return () => { active = false; };
  }, [propertyId, bookingId,roomRevision]);
  const loadingRooms = !!propertyId && roomData?.propertyId !== propertyId;
  const rooms = loadingRooms ? [] : roomData?.rooms ?? [];
  const selectedBed = rooms.find(r => r.id === form.roomId)?.beds.find(b => b.id === form.bedId);
  useEffect(()=>setRelocating(false),[form.bedId]);
  const readiness = loadingRooms ? 'Checking availability…' :
    prefill?.holdUntil || prefill?.submission ? 'Verify advance first' :
    checkInStatus(selectedBed, bookingId, prefill?.originalArrival || form.joinDate, dateInIndia());
  const blocked = !!bookingId && readiness !== 'Ready to check in';
  const bookingMode = !initialTenant && !prefill?.monthlyAdmissionId && (prefill?.bookingOnly || form.joinDate > dateInIndia()
    || (prefill?.bookingId && !checkIn) || Number(payment) > 0);
  const todayForMoveIn = dateInIndia();
  const directMoveIn = hasSupabaseConfig && canRecordMoveIn && !initialTenant && !bookingMode
    && form.joinDate <= todayForMoveIn && form.joinDate.slice(0, 7) === todayForMoveIn.slice(0, 7);
  const [recordMoveIn, setRecordMoveIn] = useState(false);
  const [reason,setReason]=useState('');
  const [verified,setVerified]=useState(false);
  const [promise,setPromise]=useState('');
  const [moveInAmount, setMoveInAmount] = useState('');
  const [moveInReceipt, setMoveInReceipt] = useState(() => ({ method:'', reference:'', date:dateInIndia() }));
  const collectAtAdmission = directMoveIn && recordMoveIn;
  const checkPhone=!initialTenant || normalizePhone(initialTenant.phone || '')!==normalizePhone(fullPhone || '');
  const result=useStayLookup(checkPhone && hasSupabaseConfig && (propertyId || properties[0]?.id),fullPhone);
  const lookup=initialTenant ? {...result,rows:result.rows.filter(r=>r.current_stay && r.stay_id!==initialTenant.occupancyId)} : result;
  const [returning, setReturning] = useState(null);
  const previousStay = lookup.rows.find(row => row.stay_id === returning?.id && !row.current_stay);
  const admissionIssue = bookingMode ? '' :
    lookup.loading ? 'Checking past stays…' :
    lookup.error ? 'Retry the phone check before admission.' :
    lookup.rows.some(row => row.current_stay) ? 'This phone belongs to a current tenant.' :
    returning && !previousStay ? 'Check the returning tenant again.' :
    previousStay && form.joinDate < previousStay.left_on ? 'Joining date must be on or after the previous checkout.' : '';
  const submitLabel = bookingMode && !canRecordMoveIn && Number(payment)>0?'Submit for verification':initialTenant ? 'Save changes' : bookingMode ? 'Save booking' : previousStay ? 'Confirm readmission' : prefill?.bookingId ? 'Confirm check-in' : collectAtAdmission ? 'Assign & record payment' : directMoveIn ? 'Assign without payment' : 'Add tenant';
  const [phoneError, setPhoneError] = useState('');
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(initialTenant?.idPhotoUrl ?? null);
  const [dayGuestMode, setDayGuestMode] = useState(false);
  const [guestForm, setGuestForm] = useState(newDayGuest);
  const [guestSaving, setGuestSaving] = useState(false);
  const [guestError, setGuestError] = useState('');
  const [guestPhotoFile, setGuestPhotoFile] = useState(null);
  const [guestPhotoPreview, setGuestPhotoPreview] = useState(null);
  const rentEdited = useRef(false);
  const [advanceAlreadyPaid, setAdvanceAlreadyPaid] = useState(0);

  useEffect(() => {
    rentEdited.current = false;
    admissionRequest.current = null;
    dirty.current=false;
    setReturning(prefill?.previousStayId ? {id:prefill.previousStayId,name:prefill.prefillName,original:''} : null);
    setPayment(prefill?.submission?.amount??'');
    setReason('');setVerified(false);setPromise('');
    setRecordMoveIn(false);
    setMoveInAmount('');
    setMoveInReceipt({method:'',reference:'',date:dateInIndia()});
    setReceipt({method:prefill?.submission?.method||'UPI',reference:prefill?.submission?.reference||''});
    setCheckIn(Boolean(prefill?.convert && prefill.joinDate <= dateInIndia()));
    setDayGuestMode(false);
    setPhotoFile(null);
    setPhotoPreview(initialTenant?.idPhotoUrl ?? null);
    const rawPhone = initialTenant?.phone ?? prefill?.prefillPhone ?? '';
    const parsedPhone = parsePhoneNumberFromString(normalizePhone(rawPhone) || rawPhone, 'IN');
    const localPhone = parsedPhone?.number ?? rawPhone;
    if (initialTenant) {
      setPhoneError('');
      setAdvanceAlreadyPaid(0);
      setForm({
        name: initialTenant.name,
        phone: localPhone,
        propertyId: initialTenant.propertyId ?? defaultPropertyId ?? '',
        roomId: initialTenant.roomId ?? '',
        bedId: initialTenant.bedId ?? '',
        monthlyRent: initialTenant.monthlyRent,
        joinDate: initialTenant.joinDate,
        rentDueDay: String(
          initialTenant.rentDueDay
            ?? (initialTenant.joinDate ? Number(initialTenant.joinDate.slice(8, 10)) : 1)
        ),
        admissionFee: initialTenant.admissionFee ?? '500',
        depositAmount: initialTenant.depositAmount ?? '',
        moveInCollection: initialTenant.moveInCollection ?? '',
      });
    } else if (prefill) {
      setPhoneError('');
      setForm({
        ...emptyForm,
        propertyId: prefill.propertyId ?? defaultPropertyId ?? '',
        roomId: prefill.roomId ?? '',
        monthlyRent: String(defaultMonthlyRent(prefill.roomId, prefill.plan)),
        bedId: prefill.bedId ?? '',
        admissionDetails:Object.fromEntries(Object.entries(prefill.details||{}).filter(([k,v])=>typeof v==='string' && ['Email','Permanent address','Emergency contact','Emergency phone','Relationship','Work or study','Company or institute','Job title or course','Office phone','Emergency contact company or institute'].includes(k))),
        name: prefill.prefillName ?? '',
        phone: localPhone,
        joinDate: prefill.joinDate ?? dateInIndia(),
        bookingId: prefill.bookingId ?? null,
        rentDueDay: String(Math.min(Number((prefill.joinDate || dateInIndia()).slice(-2)), 30)),
        ...prefill.terms,
      });
      setAdvanceAlreadyPaid(Number(prefill.advanceAmount || 0));
    } else {
      setAdvanceAlreadyPaid(0);
      setForm({ ...newStay(), propertyId: defaultPropertyId ?? '' });
    }
  }, [initialTenant, defaultPropertyId, prefill]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  useEffect(() => {
    const rent = Number(form.monthlyRent || 0);
    const fee = Number(form.admissionFee || 0);
    const dep = Number(form.depositAmount || 0);
    const totalCharges = rent + fee + dep;
    setForm(f => ({ ...f, moveInCollection: String(totalCharges) }));
  }, [form.monthlyRent, form.admissionFee, form.depositAmount]);

  function handlePhotoChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  }

  function handleGuestPhotoChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setGuestPhotoFile(file);
    setGuestPhotoPreview(URL.createObjectURL(file));
  }

  async function handleAddDayGuest(e) {
    e.preventDefault();
    if (!guestForm.name || !guestForm.daily_rate) return;
    setGuestSaving(true); setGuestError('');
    try {
      await onAddDayGuest({ ...guestForm, photoFile: guestPhotoFile });
      setGuestForm(newDayGuest());
      setGuestPhotoFile(null);
      setGuestPhotoPreview(null);
    } catch (err) { setGuestError(err.message); }
    finally { setGuestSaving(false); }
  }

  const BLOCKED_NAMES = ['test', 'demo', 'sample', 'john doe', 'jane doe', 'tenant', 'example', 'dummy', 'fake', 'abc', 'xyz'];

  async function handleSubmit(e) {
    e.preventDefault();
    if (admissionIssue) return;
    const nameLower = form.name.trim().toLowerCase();
    if (BLOCKED_NAMES.some(b => nameLower === b || nameLower.startsWith(b + ' '))) {
      setPhoneError('Please enter the tenant\'s real name.');
      return;
    }
    if (!isValidPhone(fullPhone)) {
      setPhoneError('Enter a valid Indian mobile number or include the international country code.');
      return;
    }
    if (!form.propertyId || !form.roomId || !form.bedId) {
      setPhoneError('Please select a property, room, and bed before continuing.');
      return;
    }
    const rent = Number(form.monthlyRent);
    if (!rent || rent <= 0) {
      setPhoneError('Monthly rent must be greater than 0');
      return;
    }
    const today = dateInIndia();
    if ((initialTenant || prefill?.monthlyAdmissionId) && form.joinDate > today) {
      setPhoneError('Join date cannot be in the future');
      return;
    }
    if(!bookingMode&&selectedBed?.shortStay){
      setPhoneError('Relocate the short-stay guest before assigning the monthly tenant.');return;
    }
    if (!bookingMode && blocked) {
      setPhoneError(readiness);
      return;
    }
    if (!bookingMode && prefill?.bookingId && form.bedId !== prefill.bedId) {
      setPhoneError('Check in to the reserved bed first, then use Move to switch beds.');
      return;
    }
    if (prefill?.plan && (prefill.plan === 'ac') !== isAcRoom(form.roomId)) {
      setPhoneError('Select a room matching the requested AC preference.');
      return;
    }
    const dueDay = Number(form.rentDueDay);
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 30) { setPhoneError('Choose a rent due day between 1 and 30.'); return; }
    const fee = Number(form.admissionFee || 0);
    const dep = Number(form.depositAmount || 0);
    const totalCharges = rent + fee + dep;
    if(bookingMode && bookingId && (form.bedId!==prefill.bedId || form.joinDate!==prefill.originalArrival || form.name!==prefill.prefillName || normalizePhone(fullPhone)!==normalizePhone(prefill.prefillPhone)) && !reason.trim()) return setPhoneError('Enter a reason for changing the booking.');
    if (bookingMode && !bookingId && payment==='') return setPhoneError('Enter an advance or zero for a hold.');
    if (bookingMode && !bookingId && (!Number(payment)||!canRecordMoveIn) && !reason.trim()) return setPhoneError('Give a reason for the hold.');
    if (bookingMode && Number(payment)>0 && canRecordMoveIn && !verified) return setPhoneError('Verify payment first.');
    if (bookingMode && bookingId && reason.trim() && !window.confirm('Confirm these changes and retain the original advance?')) return;
    if (collectAtAdmission && (!moveInReceipt.method || !moveInReceipt.date || moveInReceipt.date > today ||
      !(Number(moveInAmount) > 0) || Number(moveInAmount) > totalCharges-advanceAlreadyPaid ||
      !/^\d+(?:\.\d{1,2})?$/.test(moveInAmount))) {
      setPhoneError('Enter the amount received, payment method and receipt date.');
      return;
    }
    if(prefill?.monthlyAdmissionId && form.phone && normalizePhone(form.phone)!==normalizePhone(prefill.prefillPhone)){
      setPhoneError('The phone must match the submitted admission.');return;
    }
    setPhoneError('');
    admissionRequest.current ??= prefill?.monthlyAdmissionId || prefill?.sourceRequest || crypto.randomUUID();
    try {
      await onSubmit({
        ...form,
        requestId: admissionRequest.current,
        ...(prefill?.monthlyAdmissionId && { monthlyAdmissionId:prefill.monthlyAdmissionId }),
        ...(!bookingMode && previousStay && { previousStayId: previousStay.stay_id }),
        saveAsBooking: Boolean(bookingMode),
        admissionDetails:bookingId && (normalizePhone(prefill.prefillPhone)!==normalizePhone(fullPhone)||prefill.prefillName!==form.name)?{}:form.admissionDetails,
        promisedOn:collectAtAdmission && Number(moveInAmount)<totalCharges-advanceAlreadyPaid?promise:null,
        ...(bookingMode && { payment: Number(payment), receipt, reason, verified, submissionAt:prefill?.submission?.at, submitPayment:!canRecordMoveIn && Number(payment)>0,history:prefill?.history||[] }),
        originalBed: prefill?.bookingId ? prefill.bedId : null,
        phone: normalizePhone(fullPhone),
        monthlyRent: rent,
        rentDueDay: dueDay,
        admissionFee: fee,
        depositAmount: dep,
        moveInCollection: totalCharges,
        ...(collectAtAdmission && { moveInReceipt: {...moveInReceipt,amount:Number(moveInAmount)} }),
        advanceAmount: advanceAlreadyPaid,
        bookingAdvance: advanceAlreadyPaid,
        bookingId: form.bookingId || prefill?.bookingId || null,
        _photoFile: photoFile,
      });
    } catch {
      // The save handler reports the error. Keep the draft available for retry.
    }
  }

  const inputCls = 'mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink';

  const inputCls2 = 'w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink';

  return (
    <div className="entry-form min-w-0 space-y-3">
      <header className="today-deck flex flex-wrap items-center justify-between gap-3 rounded-[22px] p-4 sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-tint text-white">
            {initialTenant ? <Pencil size={20} /> : <UserPlus size={21} />}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-slate2">{properties.find(p => p.id === form.propertyId)?.name || 'Tenants'}</p>
            <h2 className="font-display text-[26px] font-bold leading-tight tracking-tight text-ink">
              {initialTenant ? 'Edit tenant' : dayGuestMode ? 'Add day guest' : prefill?.bookingId ? (checkIn ? 'Convert to tenant' : 'Booking details') : bookingMode ? 'Add booking' : 'Add tenant'}
            </h2>
          </div>
        </div>
        <IconBtn variant="ghost" onClick={closeDraft} aria-label="Close form" className="order-2 bg-white shadow-card"><X size={18} /></IconBtn>
        {canOpenBookingMessage && !dayGuestMode && (
          <div className="order-3 w-full">
            <button type="button" disabled={saving}
              onClick={() => setBookingMessageId(bookingId)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-white px-3 text-sm font-semibold text-ink hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-50">
              <MessageCircle size={17} aria-hidden="true" />WhatsApp confirmation
            </button>
          </div>
        )}
        {!initialTenant && !prefill?.bookingId && !prefill?.bookingOnly && !prefill?.sourceRequest && (
          <div role="group" aria-label="Stay type" className="order-3 grid w-full grid-cols-2 rounded-[14px] bg-ink/[0.05] p-0.5 sm:order-1 sm:ml-auto sm:w-auto">
            {['Monthly', 'Day guest'].map((label, index) => (
              <button key={label} type="button" aria-pressed={dayGuestMode === Boolean(index)} onClick={() => setDayGuestMode(Boolean(index))}
                className="min-h-11 rounded-xl px-4 text-[13px] font-semibold text-slate2 aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-card">{label}</button>
            ))}
          </div>
        )}
      </header>
      {bookingMessageId && bookingMessageId === bookingId && <MessageDialog id={bookingMessageId} close={() => setBookingMessageId(null)} />}
      {dayGuestMode && !initialTenant ? (
        <form onChangeCapture={()=>{dirty.current=true;}} onSubmit={handleAddDayGuest} className="flex flex-col gap-4 rounded-[18px] bg-white p-4 shadow-card sm:p-5">
          <FormHeading kind="person" compact>Guest details</FormHeading>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <Label>Name</Label>
              <input required type="text" value={guestForm.name} onChange={e => setGuestForm(f => ({ ...f, name: e.target.value }))} className={`mt-1.5 ${inputCls2}`} placeholder="Guest name" />
            </label>
            <label className="block">
              <Label>Phone <span className="text-slate2 font-normal">(optional)</span></Label>
              <input type="tel" value={guestForm.phone} onChange={e => setGuestForm(f => ({ ...f, phone: e.target.value }))} className={`mt-1.5 ${inputCls2}`} placeholder="10-digit mobile number" inputMode="tel" />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block">
              <Label>Daily Rate (₹)</Label>
              <input required type="number" min="1" value={guestForm.daily_rate} onChange={e => setGuestForm(f => ({ ...f, daily_rate: e.target.value }))} className={`mt-1.5 ${inputCls2}`} placeholder="300" />
            </label>
            <label className="block">
              <Label>No. of Days</Label>
              <input required type="number" min="1" value={guestForm.days} onChange={e => setGuestForm(f => ({ ...f, days: e.target.value }))} className={`mt-1.5 ${inputCls2}`} />
            </label>
            <label className="block">
              <Label>Date</Label>
              <input required type="date" value={guestForm.date} onChange={e => setGuestForm(f => ({ ...f, date: e.target.value }))} className={`mt-1.5 ${inputCls2}`} />
            </label>
          </div>
          {guestForm.daily_rate && guestForm.days && (
            <div className="today-deck rounded-2xl p-4 flex items-center justify-between">
              <Label>Total</Label>
              <span className="font-display text-2xl font-bold text-ink tabular-nums">{fmt(Number(guestForm.daily_rate) * Number(guestForm.days))}</span>
            </div>
          )}
          <div>
            <Label>ID Photo</Label>
            <div className="mt-1.5 flex items-center gap-3">
              <label className="id-capture">
                <Camera className="h-4 w-4" />
                {guestPhotoPreview ? 'Retake' : 'Capture ID'}
                <input type="file" accept="image/*" capture="environment" onChange={handleGuestPhotoChange} className="sr-only" />
              </label>
              {guestPhotoPreview && <img src={guestPhotoPreview} alt="ID" className="h-12 w-16 rounded-lg object-cover border border-border" />}
            </div>
          </div>
          {guestError && <p className="text-xs text-coral">{guestError}</p>}
          <Btn variant="primary" disabled={guestSaving} className="w-full py-3 justify-center" {...{ type: 'submit' }}>
            {guestSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Add Day Guest
          </Btn>
        </form>
      ) : (
        <form onChangeCapture={()=>{dirty.current=true;}} onSubmit={handleSubmit} className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(300px,34%)]">
          <div className="min-w-0 space-y-3">
            <FormSection kind="person" title="Contact details">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label>Phone</Label>
                  <input aria-label="Phone number" type="tel" required autoComplete="tel" inputMode="tel"
                    value={form.phone}
                    className={inputCls}
                    placeholder="Mobile number or +91 number"
                    onChange={e => {
                      if (returning && form.name === returning.name) set('name', returning.original);
                      setReturning(null);
                      set('phone', e.target.value);
                      setPhoneError('');
                    }} />
                  <p className="mt-1 text-xs text-slate2">Include the country code for international numbers.</p>
                  {phoneError && <p className="mt-1 text-xs text-coral">{phoneError}</p>}
                </div>
                <label className="block">
                  <Label>Name</Label>
                  <input
                    required
                    value={form.name}
                    onChange={e => set('name', e.target.value)}
                    className={inputCls}
                    placeholder="Full name"
                  />
                </label>
              </div>
              {Object.keys(form.admissionDetails||{}).length>0 && <details className="mt-3 rounded-xl border p-3"><summary>Review admission details</summary>
                {Object.entries(form.admissionDetails).map(([k,v])=><label key={k} className="block mt-2 text-sm">{k}<input className={inputCls} value={v} onChange={e=>set('admissionDetails',{...form.admissionDetails,[k]:e.target.value})}/></label>)}
              </details>}
              <ReturningTenant lookup={lookup} selected={returning?.id} bookingMode={bookingMode}
                onSelect={row => {
                  setPhoneError('');
                  setReturning(row ? { id: row.stay_id, name: row.resident_name, original: form.name } : null);
                  set('name', row?.resident_name ?? returning?.original ?? '');
                }} />
            </FormSection>
            <FormSection kind="room" title="Room assignment">
              {prefill?.monthlyAdmissionId&&<p className="mb-2 text-sm text-slate2">Submitted room: {prefill.requestedMonthlyRoom || 'Not specified'}. Confirm the property, room and bed.</p>}
              {initialTenant ? <p className="text-sm">Room {initialTenant.roomNumber} · Bed {initialTenant.bedNumber}. Use Move bed in the tenant profile to change the assignment.</p> :
              <BedSelector rooms={rooms} loadingRooms={loadingRooms}
                bookingMode={bookingMode}
                joinDate={form.joinDate}
                properties={properties}
                propertyId={form.propertyId}
                roomId={form.roomId}
                bedId={form.bedId}
                onPropertyChange={v => set('propertyId', v)}
                onRoomChange={v => setForm(f => ({
                  ...f, roomId: v,
                  monthlyRent: initialTenant || prefill?.terms?.monthlyRent != null || rentEdited.current
                    ? f.monthlyRent : String(defaultMonthlyRent(v, prefill?.plan)),
                }))}
                onBedChange={v => set('bedId', v)}
                editingBedId={initialTenant?.bedId}
                reservedBedId={prefill?.bedId}
              />}
              {!initialTenant&&selectedBed?.shortStay&&canRecordMoveIn&&(!bookingId||prefill?.originalArrival<=dateInIndia())&&
                <div className="mt-2">
                  {!relocating?<button type="button" className="min-h-11 font-semibold text-tint" onClick={()=>setRelocating(true)}>Move short stay / release bed</button>:
                    <ShortStayRelocation stay={selectedBed.shortStay} fromBed={selectedBed.id} onCancel={()=>setRelocating(false)} onDone={()=>{setRelocating(false);setPhoneError('');setRoomRevision(v=>v+1);onShortMove?.();}}/>}
                </div>}
            </FormSection>
            <FormSection kind="rent" title="Rent and fees">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <Label>Monthly rent{isAcRoom(form.roomId) ? ' · AC standard ₹9,000' : ''}</Label>
                  <MoneyInput value={form.monthlyRent} onChange={v => { rentEdited.current = true; set('monthlyRent', v); }} className="mt-1.5" />
                </label>
                <label className="block">
                  <Label>{checkIn?'Rent start date':'Join date'}</Label>
                  <input
                    required
                    type="date"
                    value={form.joinDate}
                    max={initialTenant || prefill?.monthlyAdmissionId || (prefill?.sourceRequest && !prefill.bookingOnly) ? dateInIndia() : undefined}
                    min={bookingMode ? (prefill?.submission && prefill.originalArrival<dateInIndia()?prefill.originalArrival:dateInIndia()) : undefined}
                    readOnly={bookingMode&&!!prefill?.submission}
                    onChange={e => {
                      const d = e.target.value;
                      set('joinDate', d);
                      if(!bookingId)setCheckIn(false);
                      if (!initialTenant && d) set('rentDueDay', String(Math.min(Number(d.slice(8, 10)), 30)));
                    }}
                    className={inputCls}
                  />
                </label>
                <label className="block">
                  {prefill?.requestedRentDate&&<p className="mb-1 text-xs text-slate2">Submitted rent date: {prefill.requestedRentDate}. Review the billing day.</p>}
                  <Label>Rent due day <span className="text-slate2 font-normal">(1–30)</span></Label>
                  <input
                    required
                    type="number"
                    min="1"
                    max="30"
                    value={form.rentDueDay}
                    onChange={e => set('rentDueDay', e.target.value)}
                    className={`mt-1.5 ${inputCls}`}
                    placeholder="e.g. 5"
                  />
                  <p className="mt-1 text-xs text-slate2">Repeats monthly; in shorter months, due on the last day{initialTenant && canReviewCycle ? ". For changes involving payments, use the verified review below." : ""}</p>
                </label>
              </div>

              {initialTenant?.occupancyId && canReviewCycle && properties.some(p=>p.id===initialTenant.propertyId && p.organization_id===stayBOrg && !p.is_demo) && <RentCycleReview key={initialTenant.occupancyId} tenant={initialTenant} onApplied={onRentCycleApplied}/>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <Label>Admission fee <span className="text-slate2 font-normal">(one-time)</span></Label>
                  <MoneyInput value={form.admissionFee} onChange={v => set('admissionFee', v)} className="mt-1.5" />
                  {initialTenant && <p className="mt-1 text-xs text-slate2">One-time, already collected — for records only</p>}
                </label>
                <label className="block">
                  <Label>Security deposit <span className="text-slate2 font-normal">(refundable)</span></Label>
                  <MoneyInput value={form.depositAmount} onChange={v => set('depositAmount', v)} className="mt-1.5" />
                </label>
              </div>
            </FormSection>
          </div>
          <div className="min-w-0 space-y-3 lg:sticky lg:top-24">
            {!initialTenant && (() => {
              const currentMonth = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
              if (!bookingMode && form.joinDate && form.joinDate.slice(0, 7) < currentMonth) {
                return (
                  <div className="today-deck rounded-[18px] p-5">
                    <Label>Monthly rent</Label>
                    <p className="font-display text-[30px] font-bold text-ink">{fmt(Number(form.monthlyRent) || 0)}</p>
                    <p className="mt-1 text-xs text-slate2">Existing tenant. Record this month’s rent when paid. Admission and deposit belong to the original move-in.</p>
                  </div>
                );
              }
              const fin = calculateMoveInFinancials({
                monthlyRent: form.monthlyRent,
                admissionFee: form.admissionFee,
                depositAmount: form.depositAmount,
                bookingAdvance: advanceAlreadyPaid + Number(payment),
              });
              const afterReceipt = calculateMoveInFinancials({
                monthlyRent: form.monthlyRent, admissionFee: form.admissionFee,
                depositAmount: form.depositAmount, bookingAdvance: advanceAlreadyPaid,
                amountCollected: moveInAmount,
              });
              const dueBeforeReceipt = Math.max(0, fin.totalCharges - advanceAlreadyPaid);
              return (
                <div className="today-deck flex flex-col gap-4 rounded-[20px] p-4 sm:p-5">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-tint">
                      <ReceiptText size={17} aria-hidden="true" /> Move-in total
                    </div>
                    <p className="mt-1 break-words font-display text-[32px] font-bold leading-tight tracking-tight tabular-nums text-ink">{fmt(fin.totalCharges)}</p>
                  </div>
                  <dl className="space-y-2.5 border-t border-dashed border-ink/20 pt-3 text-[13px] text-slate2">
                    {[['Monthly rent', fin.breakdown.rent], ['Admission fee', fin.breakdown.admissionFee], ['Security deposit', fin.breakdown.depositAmount]].map(([label, amount]) => (
                      <div className="flex flex-wrap justify-between gap-1" key={label}>
                        <dt>{label}</dt><dd className="font-semibold tabular-nums text-ink">{fmt(amount)}</dd>
                      </div>
                    ))}
                  </dl>
                  {prefill?.advanceHistory?.length > 0 && (
                    <div className="border-t border-border pt-3 text-sm">
                      <h3 className="font-semibold text-ink">Payment history</h3>
                      {prefill.advanceHistory.map((entry, i) => (
                        <div key={i} className="mt-1 flex justify-between text-slate2">
                          <span>{entry.opening ? 'Opening balance' : entry.method || 'Recorded'} {entry.reference || ''} · {dateInIndia(new Date(entry.recorded_at))}</span>
                          <span>{fmt(entry.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {bookingMode && (
                    <label className="block">
                      <Label>{advanceAlreadyPaid ? 'Additional payment (₹)' : 'Booking advance (₹)'}</Label>
                      <input type="number" inputMode="numeric" min="0" step="1"
                        max={Math.max(0, fin.totalCharges - advanceAlreadyPaid)} placeholder="0"
                        value={payment} readOnly={!!prefill?.submission} onChange={e => {setVerified(false);setPayment(e.target.value);setReceipt({...receipt,accepted:false});}} className={inputCls} />
                      <span className="mt-1 block text-xs text-slate2">{!advanceAlreadyPaid && <>Suggested {fmt(Math.ceil(fin.totalCharges/2))}. </>}Enter the new payment only. Use 0 for no payment.</span>
                    </label>
                  )}
                  {bookingMode && Number(payment)>0 && <>
                    {prefill?.submission?<div className="space-y-1 text-sm"><p className="font-medium">Submitted payment · {receipt.method}{receipt.reference?' · '+receipt.reference:''}</p><p className="text-xs text-slate2">Verify this payment first; room, joining date and other booking changes can be made separately afterward.</p></div>:<ReceiptFields value={receipt} onChange={v=>{setVerified(false);setReceipt(v)}} />}
                    {canRecordMoveIn ? <label className="flex gap-2 text-sm"><input type="checkbox" required checked={verified} onChange={e=>setVerified(e.target.checked)}/>I verified receipt of this payment</label> : <p>Submit for manager verification. No credit until verified.</p>}
                    {fin.bookingAdvance < Math.ceil(fin.totalCharges/2) &&
                      <label className="flex items-start gap-2 text-sm text-ink">
                        <input type="checkbox" className="mt-1" checked={!!receipt.accepted}
                          onChange={e=>setReceipt({...receipt,accepted:e.target.checked})} />
                        Accept this advance and collect the rest at check-in
                      </label>}
                  </>}
                  {bookingMode && <label className="block text-sm">{bookingId?'Reason for transfer or rescheduling':'Hold reason (required for unpaid holds)'}
                    {bookingId&&advanceAlreadyPaid>0&&form.bedId!==prefill.bedId&&<span className="block text-sm">Advance retained · {fmt(advanceAlreadyPaid)}. Top up by {fmt(Math.max(0,Math.ceil(fin.totalCharges/2)-advanceAlreadyPaid))} now or leave it for check-in.</span>}
                    <input className={inputCls} value={reason} onChange={e=>setReason(e.target.value)}/>
                    {!advanceAlreadyPaid && (!Number(payment)||!canRecordMoveIn) && <span>{prefill?.submission||Number(payment)>0&&!canRecordMoveIn?'Submitted payments retain the reservation until reviewed.':'Unpaid holds without payment proof expire after 24 hours.'}</span>}
                  </label>}
                  {directMoveIn && (
                    <fieldset className="space-y-3 border-t border-border pt-3">
                      {advanceAlreadyPaid > 0 && <dl className="space-y-1.5 text-sm tabular-nums">
                        <div className="flex justify-between gap-2 text-slate2"><dt>Advance already received</dt><dd>{fmt(advanceAlreadyPaid,2)}</dd></div>
                        <div className="flex justify-between gap-2 font-semibold"><dt>Balance before this payment</dt><dd>{fmt(dueBeforeReceipt,2)}</dd></div>
                      </dl>}
                      <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                        <input type="checkbox" checked={recordMoveIn}
                          onChange={e=>{setRecordMoveIn(e.target.checked);setPhoneError('');}} />
                        Payment already received
                      </label>
                      {collectAtAdmission && <>
                        <label className="block">
                          <Label>New payment received (₹)</Label>
                          <input type="number" inputMode="decimal" min="0.01" step="0.01" max={dueBeforeReceipt}
                            required value={moveInAmount} onChange={e=>setMoveInAmount(e.target.value)} className={inputCls} />
                        </label>
                        {afterReceipt.balance>0 && <label className="block text-sm">Promised date for {fmt(afterReceipt.balance,2)}
                          <input type="date" required min={dateInIndia()} className={inputCls} value={promise} onChange={e=>setPromise(e.target.value)}/></label>}
                        <ReceiptFields value={moveInReceipt} onChange={setMoveInReceipt} requireMethod />
                        <label className="block">
                          <Label>Receipt date</Label>
                          <input type="date" required min="2026-12-01" max={todayForMoveIn}
                            value={moveInReceipt.date} onChange={e=>setMoveInReceipt(r=>({...r,date:e.target.value}))}
                            className={inputCls} />
                        </label>
                        {Number(moveInAmount)>0 && Number(moveInAmount)<=dueBeforeReceipt &&
                          <p className="text-sm font-semibold" role="status">{afterReceipt.balance>0
                            ? `${fmt(afterReceipt.balance,2)} remaining after this payment` : 'Fully paid after saving · ₹0 remaining'}</p>}
                      </>}
                    </fieldset>
                  )}
                  {!directMoveIn && (bookingMode || advanceAlreadyPaid > 0 || !initialTenant) && (
                    <div className="pt-3 border-t border-black/[0.06] flex flex-col gap-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-leaf">{Number(payment) ? 'Total advance after saving' : 'Advance paid'}</span>
                        <span className="text-sm font-bold text-leaf tabular-nums">{fmt(fin.bookingAdvance)}</span>
                      </div>
                      <div className="flex items-center justify-between rounded-lg bg-white p-3 border border-black/[0.06]">
                        <div>
                          <span className="text-xs font-bold text-ink block">Remaining balance</span>
                          <span className="text-[11px] text-slate2">Amount left to collect</span>
                        </div>
                        <span className="text-base font-bold text-coral tabular-nums">
                          {fmt(fin.balance)}
                        </span>
                      </div>

                    </div>
                  )}
                </div>
              );
            })()}

            {prefill?.bookingId && (
              <button type="button" className="min-h-11 w-full rounded-xl border border-border text-sm font-semibold text-tint disabled:text-slate2"
                disabled={!checkIn && (blocked || Number(payment) > 0)}
                onClick={() => {
                  const d=checkIn?prefill.joinDate:dateInIndia();
                  setForm(f=>({...f,joinDate:d,rentDueDay:String(Math.min(30,Number(d.slice(-2))))}));
                  setCheckIn(!checkIn);
                }}>
                {checkIn ? 'Back to booking' : blocked ? readiness : 'Ready to check in'}
                {!checkIn && readiness === 'Upcoming' ? ` from ${form.joinDate}` : Number(payment) > 0 ? ' · Save payment first' : ''}
              </button>
            )}
            {roomData?.error && <p role="alert">Could not load beds. Reopen the form to retry.</p>}
            {bookingId && selectedBed?.shortStay && prefill?.originalArrival<=dateInIndia() && <p role="status" className="text-sm text-amber-800">Relocate the short-stay guest above to continue monthly check-in.</p>}
            {bookingId && readiness === 'Awaiting checkout' && !selectedBed?.shortStay && <p role="status" className="text-sm text-amber-800">Awaiting checkout. Check out the current tenant in Rooms first.</p>}
            {checkIn && !blocked && <p role="status" className="text-sm">Confirm check-in to start rent on {form.joinDate}.</p>}
            {bookingMode ? (
              <p role="status" className="rounded-xl bg-mist p-3 text-sm text-ink">
                Bed reserved only. Rent starts when you confirm check-in. Capture ID at check-in.
              </p>
            ) : prefill?.monthlyAdmissionId ? <p role="status" className="rounded-xl bg-mist p-3 text-sm text-ink">ID and photo already submitted. The ID will be linked to this tenant without uploading again.</p> : <div className="rounded-[18px] bg-white p-4 shadow-card">
              <FormHeading kind="identity" compact>ID photo</FormHeading>
              <div className="mt-1.5 flex items-center gap-3">
                <label className="id-capture">
                  <Camera className="h-4 w-4" />
                  {photoPreview ? 'Retake' : 'Capture ID'}
                  <input type="file" accept="image/*" capture="environment" onChange={handlePhotoChange} className="sr-only" />
                </label>
                {photoPreview && (
                  <img src={photoPreview} alt="ID" className="h-12 w-16 rounded-lg object-cover border border-border" />
                )}
              </div>
            </div>}
            {admissionIssue && !lookup.loading && <p role="alert" className="text-sm text-due-ink">{admissionIssue}</p>}
            {phoneError && <p role="alert" className="text-sm text-coral">{phoneError}</p>}
            <Btn
              variant="primary"
              disabled={saving || Boolean(admissionIssue) || (!bookingMode && (blocked||Boolean(selectedBed?.shortStay)))}
              className="w-full !bg-tint py-3 justify-center hover:!bg-green-hover"
              onClick={undefined}
              {...{ type: 'submit' }}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {submitLabel}
            </Btn>
          </div>
        </form>
      )}
    </div>
  );
}


const tenantRowClass = 'flex min-h-[64px] w-full min-w-0 items-center gap-2 px-3 py-3 sm:gap-3 sm:px-4 text-left hover:bg-mist focus-visible:-outline-offset-2 focus-visible:outline-green';

function TenantRowName({ tenant }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block line-clamp-2 break-words text-sm font-semibold text-ink">{tenant.name}</span>
      <span className="mt-0.5 block break-words text-xs text-slate2">
        {tenant.propertyName && `${tenant.propertyName} · `}Room {tenant.roomNumber} · Bed {tenant.bedNumber}{tenant.noticeEndDate && !tenant.endDate ? ' · On notice until '+tenant.noticeEndDate : ''}
        {tenant.previousStayId && <span className="font-semibold text-tint"> · Re-admitted</span>}
      </span>
      <span className="block text-xs text-slate2">{tenant.endDate ? 'Left '+tenant.endDate : tenant.rentDueDay ? 'Renewal '+nextRenewal(tenant,dateInIndia()) : ''}</span>
    </span>
  );
}

function VacatedTenantRow({ tenant, onReturnDeposit, onForfeitDeposit, onReadmit, onUndo, canGoodwill, onGoodwillChanged }) {
  const [pastOpen,setPastOpen]=useState(false);
  const [activeGoodwill,setActiveGoodwill]=useState(null);
  const blocked=restoreBlock(tenant)||(activeGoodwill?'Active goodwill rent refund included in the settlement':null);
  const [busy, setBusy] = useState(false);
  const [refundReceipt,setRefundReceipt]=useState(null);
  const depositLabel = tenant.depositStatus==='adjusted' ? 'Adjusted against rent' : tenant.depositStatus === 'returned' ? 'Returned'
    : tenant.depositStatus === 'forfeited' ? 'Not refundable' : 'Pending';

  async function run(action) {
    setBusy(true);
    try {
      await action(tenant);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="group/past" onToggle={e=>{if(e.target===e.currentTarget)setPastOpen(e.currentTarget.open);}}>
      <summary className={`${tenantRowClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
        <TenantRowName tenant={tenant} />
        <StatusBadge status="vacated" label="Moved out" />
        <ChevronDown className="h-4 w-4 shrink-0 text-slate2 group-open/past:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-3 border-t border-border bg-mist p-4 text-sm">
        <p className="text-slate2">{tenant.phone && <a className="font-semibold text-tint" href={'tel:'+tenant.phone}>{tenant.phone} · </a>}{fmt(tenant.monthlyRent,2)} monthly rent</p>
        <StayHistory tenant={tenant}/>
        {tenant.checkout && <p>Checkout · {tenant.checkout.days || 0} extra days · Deposit applied {fmt(tenant.checkout.credit || 0)} · Net {fmt(tenant.checkout.net || 0)}</p>}
        <p className="text-xs text-slate2">
          {tenant.joinDate && <span>Joined {tenant.joinDate}</span>}
          {tenant.endDate && <span>{tenant.joinDate ? ' · ' : ''}Left {tenant.endDate}</span>}
        </p>
        {tenant.depositAmount > 0 && (
          <div className="space-y-2 rounded-xl border border-border bg-white p-3">
            <p className="font-medium text-ink">Deposit {fmt(tenant.depositAmount, 2)} <span className="text-slate2">· {depositLabel}</span></p>
            {tenant.depositStatus === 'held' && (
              <div className="flex flex-wrap gap-2">
                <Btn size="sm" variant="secondary" disabled={busy} onClick={() => setRefundReceipt({method:'UPI',reference:''})}>Record refund</Btn>
                {refundReceipt && <div className="w-full space-y-2">
                  <ReceiptFields value={refundReceipt} onChange={setRefundReceipt}/>
                  <Btn disabled={busy} onClick={()=>run(t=>onReturnDeposit({...t,refundReceipt}))}>Confirm {fmt(tenant.depositAmount)} paid today</Btn>
                  <Btn variant="secondary" onClick={()=>setRefundReceipt(null)}>Cancel</Btn>
                </div>}
                <Btn size="sm" variant="danger" disabled={busy} onClick={() => { if(window.confirm('Mark '+fmt(tenant.depositAmount)+' for '+tenant.name+' as not refundable?')) run(onForfeitDeposit); }}>Not refundable</Btn>
              </div>
            )}
          </div>
        )}
        {canGoodwill&&pastOpen&&<GoodwillRefundPanel key={tenant.occupancyId} tenant={tenant} onActive={setActiveGoodwill} onChanged={onGoodwillChanged}/>}
        <div className="flex flex-wrap gap-2">
          {!tenant.linked && tenant.phone && <Btn size="sm" disabled={busy} onClick={()=>onReadmit(tenant)}>Re-admit</Btn>}
          {!blocked && (!canGoodwill || activeGoodwill!==null) && <Btn size="sm" variant="secondary" disabled={busy} onClick={() => {
            if(window.confirm('Restore '+tenant.name+' to room '+tenant.roomNumber+', bed '+tenant.bedNumber+'?')) run(onUndo);
          }}>Undo move-out</Btn>}
        </div>
        {blocked && <p className="text-xs text-slate2">Undo unavailable · {blocked}</p>}
      </div>
    </details>
  );
}

// ─── pages ───────────────────────────────────────────────────────────────────

// ─── dashboard: business health ──────────────────────────────────────────────

function DeductionReport({ properties, currentMonth, currentReceipts, onClose }) {
  const [month, setMonth] = useState(currentMonth);
  const [snapshot, setSnapshot] = useState(null);
  const [retry, setRetry] = useState(0);
  const ids = properties.map(p => p.id).join(',');
  useEffect(() => {
    if (month === currentMonth) return;
    let live = true;
    Promise.all(ids.split(',').filter(Boolean).map(async id => (await fetchRentReceipts(id, month)).map(r => ({ ...r, propertyId: id }))))
      .then(groups => { if (live) setSnapshot({ ids, month, retry, rows: groups.flat() }); })
      .catch(() => { if (live) setSnapshot({ ids, month, retry, error: true }); });
    return () => { live = false; };
  }, [ids, month, currentMonth, retry]);
  const data = month === currentMonth ? { rows: currentReceipts } : snapshot?.ids === ids && snapshot?.month === month && snapshot?.retry === retry ? snapshot : null;
  const names = new Map(properties.map(p => [p.id, p.name]));
  const rows = (data?.rows ?? []).map(r => {
    const expected = Number(r.amount || 0);
    const received = Number(r.amountCollected ?? r.amount ?? 0);
    return { ...r, expected, received, deduction: Math.max(0, expected - received), reason: r.deductionReason?.trim() || 'Not specified' };
  }).filter(r => r.deduction > 0).sort((a,b) => b.deduction-a.deduction || String(b.paidAt).localeCompare(String(a.paidAt)));
  const sum = key => rows.reduce((total,r) => total+r[key],0);
  const group = key => {
    const totals = new Map();
    for (const r of rows) { const label = key(r); const g = totals.get(label) ?? { label, total: 0, count: 0 }; g.total += r.deduction; g.count++; totals.set(label,g); }
    return [...totals.values()].sort((a,b)=>b.total-a.total);
  };
  const shiftMonth = delta => { const [y,m] = month.split('-').map(Number); setMonth(new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7)); };
  return <section className="border-t border-border p-3 sm:p-4 space-y-4" aria-label="Rent deduction report">
    <div className="flex items-center justify-between gap-2"><div><h3 className="font-semibold text-ink">Rent deductions</h3><p className="text-xs text-slate2">Both properties · By actual payment date</p></div><IconBtn aria-label="Close deductions" onClick={onClose}><X className="h-4 w-4"/></IconBtn></div>
    <div className="flex items-center justify-between gap-2 rounded-xl border border-border p-2">
      <button type="button" aria-label="Previous month" onClick={()=>shiftMonth(-1)} className="min-h-11 min-w-11 rounded-lg hover:bg-mist"><ChevronRight className="mx-auto h-5 w-5 rotate-180"/></button>
      <input aria-label="Deduction report month" type="month" value={month} max={currentMonth} onChange={e=>{if (/^\\d{4}-\\d{2}$/.test(e.target.value) && e.target.value <= currentMonth) setMonth(e.target.value);}} className="min-w-0 rounded-lg bg-white px-2 py-2 text-sm font-semibold text-ink"/>
      <button type="button" aria-label="Next month" disabled={month>=currentMonth} onClick={()=>shiftMonth(1)} className="min-h-11 min-w-11 rounded-lg hover:bg-mist disabled:opacity-30"><ChevronRight className="mx-auto h-5 w-5"/></button>
    </div>
    {!data ? <p role="status" className="text-sm text-slate2">Loading deductions…</p> : data.error ? <div role="alert" className="text-sm text-coral">Could not load deductions. <button className="underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></div> : <>
      <div className="rounded-xl border border-border p-4"><Label>Total deductions</Label><p className="mt-1 text-2xl font-bold text-coral tabular-nums">{fmt(sum('deduction'),2)}</p><p className="text-xs text-slate2">{rows.length} adjusted payments · {new Set(rows.map(r=>r.tenant_id ?? r.tenantId ?? r.name)).size} tenants</p></div>
      <div className="grid grid-cols-2 gap-2 text-sm"><div className="rounded-xl bg-mist p-3"><Label>Expected rent</Label><p className="font-semibold tabular-nums">{fmt(sum('expected'),2)}</p></div><div className="rounded-xl bg-mist p-3"><Label>Received rent</Label><p className="font-semibold tabular-nums text-leaf">{fmt(sum('received'),2)}</p></div></div>
      {rows.length ? <>
        <div className="grid gap-3 md:grid-cols-2">{[['By reason',group(r=>r.reason)],['By property',group(r=>names.get(r.propertyId) ?? 'Unknown property')]].map(([title,groups])=><div key={title} className="rounded-xl border border-border divide-y divide-border"><h4 className="px-3 py-2 text-xs font-semibold text-slate2">{title}</h4>{groups.map(g=><div key={g.label} className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm"><span className="min-w-0 break-words">{g.label}<span className="block text-xs text-slate2">{g.count} payments</span></span><span className="shrink-0 font-semibold tabular-nums">{fmt(g.total,2)}</span></div>)}</div>)}</div>
        <div className="rounded-xl border border-border divide-y divide-border"><h4 className="px-3 py-2 text-xs font-semibold text-slate2">Tenant details</h4>{rows.map(r=><div key={r.id} className="p-3"><div className="flex justify-between gap-2"><span className="font-semibold text-sm text-ink">{r.name ?? 'Unknown tenant'}</span><span className="font-semibold tabular-nums text-coral">{fmt(r.deduction,2)}</span></div><p className="text-xs text-slate2 mt-1">{names.get(r.propertyId)} · {r.reason}</p><p className="text-xs text-slate2 mt-1">Expected {fmt(r.expected,2)} · Received {fmt(r.received,2)}{r.paidAt ? ' · '+new Date(r.paidAt).toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'}) : ''}</p></div>)}</div>
      </> : <p className="text-sm text-slate2">No rent deductions recorded for this month.</p>}
      <p className="text-xs text-slate2">Expected and received totals above cover adjusted payments only. Deductions are already reflected in collected rent and are not a separate expense.</p>
    </>}
  </section>;
}

function LegacyBusinessHealth({ properties, active, revision, onOpenFinanceTab }) {
  const [showDeductions, setShowDeductions] = useState(false);
  const [showAccountDetails, setShowAccountDetails] = useState(false);
  const [revealedProfitKey, setRevealedProfitKey] = useState(null);
  const ym = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
  const ids = properties.map(p => p.id).join(',');
  const profitKey = `${ids}/${ym}`;
  useEffect(() => {
    setRevealedProfitKey(null);
  }, [active, profitKey]);
  const profitVisible = active && revealedProfitKey === profitKey;
  const orgId = properties[0]?.organization_id;
  const [snapshot, setSnapshot] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active || !ids) return;
    let current = true;
    setSnapshot(null);
    const load = async () => {
      const commonRequest = fetchCommonExpenses(orgId, ym).then(data => ({ data }), error => ({ error }));
      const groups = await Promise.all(ids.split(',').map(async id => {
        const [billed, receipts, expenses, income] = await Promise.all([
          fetchPaymentRecords(id, ym, { includeFormer: true }), fetchRentReceipts(id, ym),
          fetchExpenses(id, ym), fetchIncomeRecords(id, ym),
        ]);
        return { billed, receipts: receipts.map(r => ({ ...r, propertyId: id })), expenses, income };
      }));
      const commonResult = await commonRequest;
      if (commonResult.error) throw commonResult.error;
      const common = commonResult.data;
      const collect = key => groups.flatMap(group => group[key]);
      const expenses = [...new Map([...collect('expenses'), ...common].map(e => [e.id, e])).values()];
      return { ids, ym, billed: collect('billed'), receipts: collect('receipts'), expenses, income: collect('income') };
    };
    load().then(data => { if (current) setSnapshot(data); }).catch(() => { if (current) setSnapshot({ ids, ym, error: true }); });
    return () => { current = false; };
  }, [active, ids, orgId, ym, revision, retry]);
  const data = snapshot?.ids === ids && snapshot?.ym === ym ? snapshot : null;
  if (!data || data.error) return <Card className="p-4"><p role={data?.error ? 'alert' : 'status'} className="text-sm text-slate2">{data?.error ? 'Could not load business accounts.' : 'Loading business accounts…'}</p>{data?.error && <Btn onClick={() => setRetry(v => v+1)}>Retry</Btn>}</Card>;
  const sum = (rows, field) => rows.reduce((total, row) => total + Number(row[field] || 0), 0);
  const collected = data.receipts.reduce((total, row) => total + Number(row.amountCollected ?? row.amount ?? 0), 0);
  const billed = sum(data.billed, 'amount') + sum(data.billed, 'partialTotal');
  const expectedRent = sum(data.billed, 'partialTotal') + data.billed.reduce((total, r) => total + (r.status === 'paid' ? Number(r.amountCollected ?? r.amount ?? 0) : Number(r.amount || 0)), 0);
  const unpaid = data.billed.filter(r => r.status !== 'paid');
  const pending = unpaid.reduce((total, r) => total + Math.max(0, Number(r.amount || 0) - Number(r.amountCollected || 0)), 0);
  const deductions = data.receipts.reduce((total, r) => total + Math.max(0, Number(r.amount || 0) - Number(r.amountCollected ?? r.amount ?? 0)), 0);
  const income = collected + sum(data.income, 'amount');
  const paidExpenses = sum(data.expenses, 'amount');
  const operating = sum(data.expenses.filter(isBusinessExpense), 'amount');
  const goodwillRefunds=sum(data.expenses.filter(e=>e.category==='goodwill_rent_refund'),'amount');
  const result = income - operating - goodwillRefunds;
  const cashResult = income - paidExpenses;
  const month = new Date(ym + '-02').toLocaleDateString('en-IN', {month:'long',year:'numeric'});
  return <Card className="overflow-hidden">
    <SectionHeader title={`Business accounts · ${month}`} />
    <p className="px-4 pb-3 text-xs text-slate2">All properties · Recorded income and payments for this month.</p>
    <div className="px-3 sm:px-4 space-y-3">
      <div className="rounded-xl border border-border bg-white p-3 sm:p-4">
        <Label>Expected monthly rent collection</Label>
        <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-ink">{fmt(expectedRent)}</p>
        <p className="mt-1 text-xs text-slate2">Estimate for this billing month · actual settled amounts plus unpaid billed rent. Future deductions may reduce this.</p>
      </div>
      <StatStrip stats={[
        { label:'Total Income', value:fmt(income), color:'text-leaf', tint:'mint' },
        {
          label:'Business Profit',
          value:profitVisible ? fmt(result) : '₹*****',
          color:profitVisible ? (result>=0?'text-leaf':'text-coral') : 'text-ink',
          actionLabel:profitVisible ? 'Hide business profit' : 'Show business profit',
          onClick:()=>setRevealedProfitKey(profitVisible ? null : profitKey),
        },
        { label:'Pending rent', value:fmt(pending), sub:`${unpaid.length} unpaid records`, color:pending>0?'text-amber':'text-ink', onClick:()=>onOpenFinanceTab('rent') },
        { label:'Total Cash Outflow', value:fmt(paidExpenses), color:'text-ink' },
      ]} />
      <div className="flex flex-wrap gap-2">
        <Btn variant="secondary" className="min-w-0 flex-1 justify-between" aria-expanded={showDeductions} onClick={()=>setShowDeductions(v=>!v)}><span className="min-w-0 text-left">Rent deductions <span className="block tabular-nums">{fmt(deductions)}</span></span><ChevronDown className={`h-4 w-4 shrink-0 ${showDeductions?'rotate-180':''}`}/></Btn>
        <Btn variant="secondary" className="min-w-0 flex-1 justify-between" aria-expanded={showAccountDetails} onClick={()=>setShowAccountDetails(v=>!v)}>Account details <ChevronDown className={`h-4 w-4 shrink-0 ${showAccountDetails?'rotate-180':''}`}/></Btn>
      </div>
      {showAccountDetails && <StatStrip stats={[
        { label:'Rent billed', value:fmt(billed), sub:'Billing month' },
        { label:'Rent received', value:fmt(collected), sub:'By receipt date' },
        { label:'Other income', value:fmt(sum(data.income,'amount')) },
        { label:'Operating Expenses', value:fmt(operating) },
        ...(goodwillRefunds>0?[{label:'Goodwill rent refunds',value:fmt(goodwillRefunds)}]:[]),
        { label:'Cash Remaining', value:fmt(cashResult), sub:'Recorded income minus all payments · not bank balance', color:cashResult>=0?'text-leaf':'text-coral' },
      ]} />}
    </div>
    {showDeductions && <DeductionReport properties={properties} currentMonth={ym} currentReceipts={data.receipts} onClose={()=>setShowDeductions(false)} />}
    <div className="p-3"><Btn className="w-full" onClick={()=>onOpenFinanceTab('pl')}>View P&L</Btn></div>
  </Card>;
}

// Use the same read-only accounting report as Finance; never label cash flow as profit.
function BusinessHealth({ properties, active, revision, onOpenFinanceTab }) {
  if (properties[0]?.is_demo || !hasSupabaseConfig) return <LegacyBusinessHealth {...{properties,active,revision,onOpenFinanceTab}} />;
  return <BusinessReportSummary {...{properties,active,revision,onOpenFinanceTab}} />;
}

function BusinessReportSummary({properties,active,revision,onOpenFinanceTab}) {
  const company=properties[0]?.organization_id;
  const [today,setToday]=useState(()=>dateInIndia());
  const month=today.slice(0,7);
  const [report,setReport]=useState(null);
  const [retry,refresh]=useState(0);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    setVisible(false);
    if(!active)return;
    const focus=()=>{setToday(dateInIndia());refresh(n=>n+1)};
    window.addEventListener('focus',focus);
    const timer=setInterval(()=>setToday(dateInIndia()),60000);
    return ()=>{window.removeEventListener('focus',focus);clearInterval(timer)};
  },[active,company,month]);
  useEffect(()=>{
    if(!active||!company)return;
    let current=true;
    setReport(null);
    supabase.rpc('finance_period',{company,period:month}).then(({data,error})=>{
      if(current)setReport({company,month,data,error});
    }).catch(error=>{if(current)setReport({company,month,error})});
    return ()=>{current=false};
  },[active,company,month,today,revision,retry]);
  const current=report?.company===company&&report?.month===month?report:null;
  if(!current?.data)return <Card className="p-4"><p role={current?.error?'alert':'status'} className="text-sm text-slate2">{current?.error?'Finance summary unavailable.':'Loading finance summary…'}</p>{current?.error&&<Btn variant="secondary" onClick={()=>refresh(n=>n+1)}>Retry</Btn>}</Card>;
  const t=periodTotals(current.data,[],true);
  const label=new Date(month+'-02T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'});
  return <Card className="overflow-hidden">
    <SectionHeader title={label+' · Finance'} />
    <div className="px-4 pb-4">
      <dl className="divide-y divide-border text-sm">
        <div className="flex items-center justify-between gap-3 py-3"><dt className="text-slate2">Billed charges after deductions</dt><dd className="font-semibold tabular-nums">{fmt(t.field('gross')-t.field('deductions'))}</dd></div>
        {t.rentRefunds>0&&<div className="flex items-center justify-between gap-3 py-3"><dt className="text-slate2">Goodwill rent refunds</dt><dd className="font-semibold tabular-nums">{fmt(t.rentRefunds,2)}</dd></div>}
        <div className="flex items-center justify-between gap-3 py-3"><dt className="text-slate2">Cash received minus paid</dt><dd className="font-semibold tabular-nums">{fmt(t.net,2)}</dd></div>
        <div className="flex items-center justify-between gap-3 py-3"><dt className="text-slate2">Estimated operating profit</dt><dd><button type="button" aria-label={visible?'Hide operating profit':'Show operating profit'} className="min-h-11 font-semibold tabular-nums" onClick={()=>setVisible(v=>!v)}>{visible?fmt(t.profit,2):'₹ •••••'}</button></dd></div>
      </dl>
      <p className="text-xs text-slate2">Profit includes unpaid and estimated operating costs. Cash is recorded movement, not bank balance.</p>
      <div className="mt-3 flex gap-3">
        <Btn variant="secondary" className="flex-1" onClick={()=>onOpenFinanceTab('pl')}>View P&amp;L</Btn>
        <Btn variant="secondary" className="flex-1" onClick={()=>onOpenFinanceTab('expenses','view')}>Expenses</Btn>
      </div>
    </div>
  </Card>;
}

// ─── dashboard: recent activity ──────────────────────────────────────────────

function relativeTime(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const ACTIVITY_DOT = {
  tenant_assigned: 'bg-green',
  tenant_moved:    'bg-amber',
  tenant_vacated:  'bg-coral',
  payment_paid:    'bg-green',
  payment_unpaid:  'bg-coral',
  deposit_returned:'bg-green',
  deposit_forfeited:'bg-coral',
};

function RecentActivity({ properties, revision }) {
  const [events, setEvents] = useState([]);
  const ids = properties.map(p=>p.id).join(',');
  useEffect(() => {
    let current = true;
    Promise.all(ids.split(',').filter(Boolean).map(id=>fetchRecentActivity(id))).then(groups=>{if(current) setEvents(groups.flat().sort((a,b)=>String(b.at).localeCompare(String(a.at))).slice(0,15));}).catch(()=>{if(current) setEvents([]);});
    return ()=>{current=false;};
  }, [ids, revision]);
  if (events.length === 0) return null;
  return (
    <Card className="overflow-hidden">
      <SectionHeader title="Recent Activity" />
      <div className="divide-y divide-border">
        {events.map(e => (
          <div key={e.id} className="flex items-start gap-3 px-4 py-3">
            <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${ACTIVITY_DOT[e.type] ?? 'bg-slate2/40'}`} />
            <div className="flex-1 min-w-0">
              <p className="text-sm text-ink">{e.description}</p>
              <p className="text-[11px] text-slate2 mt-0.5">{properties.find(p=>p.id===e.propertyId)?.name} · {relativeTime(e.at)}</p>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function PendingBookings({ bookings, onConvertBooking, properties }) {
  if (bookings.length === 0) return null;
  return (
    <Card className="overflow-hidden">
      <SectionHeader title={`Bed Bookings (${bookings.length})`} />
      <div className="divide-y divide-border">
        {bookings.map(b => (
          <div key={b.id} className="px-4 py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-ink truncate">{b.name}</p>
              <p className="text-xs text-slate2">
                {properties.find(p=>p.id===b.property_id)?.name} · {b.advance_amount > 0 ? `Advance ₹${b.advance_amount}` : 'No advance'}
                {b.expected_join_date ? ` · Joining ${b.expected_join_date}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onConvertBooking(b)}
              className="shrink-0 text-xs font-semibold text-success border border-success/30 rounded-lg px-2.5 py-1.5 hover:bg-success/5 transition-colors"
            >
              Open booking
            </button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function MovedOutThisMonth({ tenants, properties }) {
  if (tenants.length === 0) return null;
  const month = new Date().toLocaleString('default', { month: 'long' });
  return (
    <Card className="overflow-hidden">
      <SectionHeader title={`Moved Out · ${month} (${tenants.length})`} />
      <div className="divide-y divide-border">
        {tenants.map(t => (
          <div key={t.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink truncate">{t.name}</p>
              <p className="text-xs text-slate2">{properties.find(p=>p.id===t.propertyId)?.name} · Room {t.roomNumber} · Bed {t.bedNumber}</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-xs text-slate2">{t.endDate}</p>
              <p className={`text-xs font-semibold mt-0.5 ${t.depositStatus === 'returned' ? 'text-success' : t.depositStatus === 'forfeited' ? 'text-coral' : 'text-amber'}`}>
                {t.depositStatus === 'returned' ? 'Deposit returned' : t.depositStatus === 'forfeited' ? 'Deposit forfeited' : 'Deposit pending'}
              </p>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function DashboardExpenses({ properties, active, onOpenExpenses }) {
  const ym = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
  const ids = properties.map(p => p.id).join(',');
  const [snapshot, setSnapshot] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active || !ids) return;
    let current = true;
    setSnapshot(null);
    Promise.all([...ids.split(',').map(id => fetchExpenses(id, ym)), fetchCommonExpenses(properties[0]?.organization_id, ym)]).then(groups => {
      if (current) setSnapshot({ ids, ym, expenses: groups.flat() });
    }).catch(() => { if (current) setSnapshot({ ids, ym, error: true }); });
    return () => { current = false; };
  }, [active, ids, ym, retry]);
  const data = snapshot?.ids === ids && snapshot?.ym === ym ? snapshot : null;
  const expenses = data?.expenses ?? [];
  const total = expenses.reduce((sum, exp) => sum + Number(exp.amount || 0), 0);
  if (!ids) return null;
  return <Card className="overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div><h2 className="font-semibold text-ink">Recorded payments · {new Date(ym + '-02').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h2><p className="text-xs text-slate2">{properties.length > 1 ? 'All properties' : properties[0]?.name} · Tap a category to see transactions</p></div>
      {data && !data.error && <span className="font-semibold tabular-nums text-coral">{fmt(total, 2)}</span>}
    </div>
    {!data ? <p className="p-4 text-sm text-slate2" role="status">Loading expenses…</p> : data.error ? <div className="p-4 text-sm text-coral" role="alert">Could not load expenses. <button type="button" onClick={() => setRetry(v => v + 1)} className="underline">Retry</button></div> : <ExpenseBreakdown expenses={expenses} properties={properties} />}
    <div className="border-t border-border p-3"><Btn variant="secondary" className="w-full min-h-11 justify-center" onClick={onOpenExpenses}>View all expenses</Btn></div>
  </Card>;
}

function DashboardPage({ tenants, allTenants, properties, active, revision, roomsVersion, todayRoomRead, hasRooms, upiId, movedOutThisMonth, pendingBookings, onGoToRooms, onRoomsFor, onViewTenant, onOpenFinanceTab, onAddTenant, onAddBooking, onConvertBooking, onEditNotice, onCheckout, onEnquiryMatches, canManageShort, onShortChanged, canCollect=true,canReports=true,canBills=true,canExpenses=true } ) {
  const [showDetails, setShowDetails] = useState(false);
  const roomSummary = [
    `${tenants.length} occupied`,
    pendingBookings.length > 0 ? `${pendingBookings.length} reserved` : null,
  ].filter(Boolean).join(' · ');

  const quickActions = [
    { label: 'Add tenant', sub: 'Assign a bed and collect move-in', Icon: UserPlus, onClick: onAddTenant },
    { label: 'Add booking', sub: 'Reserve a bed and record an advance', Icon: BedDouble, onClick: onAddBooking },
    ...(canExpenses?[{ label: 'Add expense', sub: 'Food, electricity, staff, repairs', Icon: ReceiptText, onClick: () => onOpenFinanceTab('expenses', 'add') }]:[]),
    { label: 'Rooms', sub: roomSummary, Icon: BedDouble, onClick: onGoToRooms },
  ];

  return (
    <div className="flex flex-col gap-3">
      <header className="px-0.5 pt-1">
        <p className="text-[13px] font-semibold text-slate2">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}</p>
        <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-tight text-ink">Today</h1>
      </header>
      <DailyAttention canCollect={canCollect} canBills={canBills} canReports={canReports} properties={properties} tenants={tenants} active={active} revision={revision} roomsVersion={roomsVersion}
        onFinance={onOpenFinanceTab} onCheckout={onCheckout} onEnquiryMatches={onEnquiryMatches} upiId={upiId} onTenant={onViewTenant}
        renderBoard={shortcuts => <TodayBoard properties={properties} tenants={allTenants ?? tenants} active={active} refreshKey={revision} roomRead={todayRoomRead}
          onBooked={onConvertBooking} onBookNew={x=>onAddBooking(x,'vacancy-booking')} afterGrid={shortcuts} showRent={canCollect} canManageShort={canManageShort} onShortChanged={onShortChanged}
          onRooms={onRoomsFor} onOpenRent={() => onOpenFinanceTab('rent', 'check')} />} />
      <div className="grid gap-3 lg:grid-cols-2 lg:items-start">
      <section className="min-w-0 overflow-hidden rounded-[18px] bg-white shadow-card">
        <h2 className="px-4 pt-4 font-display text-[17px] font-semibold text-ink">Quick actions</h2>
        {quickActions.map(({ label, sub, Icon, onClick }, i) => (
          <button key={label} type="button" onClick={onClick} className="flex min-h-[58px] w-full items-center gap-3 px-4 text-left hover:bg-mist">
            <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] bg-tint/10 text-tint"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
            <span className={`flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 ${i ? 'border-t border-border' : ''}`}>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium text-ink">{label}</span><span className="block truncate text-[13px] text-slate2">{sub}</span></span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate2" aria-hidden="true" />
            </span>
          </button>
        ))}
      </section>
      </div>
      {canReports&&<><h2 className="mb-0 mt-4 px-0.5 font-display text-[22px] font-bold tracking-tight text-ink">Accounts</h2>
      <BusinessHealth properties={properties} active={active} revision={revision} onOpenFinanceTab={onOpenFinanceTab} /></>}
      {(properties[0]?.is_demo || !hasSupabaseConfig) && canExpenses&&<DashboardExpenses properties={properties} active={active} onOpenExpenses={() => onOpenFinanceTab('expenses', 'view')} />}
      <SetupChecklist
        hasRooms={hasRooms}
        tenantCount={tenants.length}
        upiId={properties[0]?.organization_id === stayBOrg ? number : upiId}
        onGoToRooms={onGoToRooms}
        onAddTenant={onAddTenant}
        onGoToFinance={() => onOpenFinanceTab('rent', 'settings')}
      />
      <Card>
        <details onToggle={event => setShowDetails(event.currentTarget.open)}>
          <summary className="group flex min-h-12 cursor-pointer list-none items-center justify-between px-4 py-3.5 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">Reports and activity <ChevronDown className="h-4 w-4 text-slate2" aria-hidden="true"/></summary>
          {showDetails && (
            <div className="flex flex-col gap-4 border-t border-border p-3 sm:p-4">
              <HomeMoveOuts tenants={tenants} properties={properties} bookings={pendingBookings} onEditNotice={onEditNotice} onBooked={onConvertBooking} />
              <PendingBookings bookings={pendingBookings} onConvertBooking={onConvertBooking} properties={properties} />
              <MovedOutThisMonth tenants={movedOutThisMonth} properties={properties} />
              <RecentActivity properties={properties} revision={revision} />
            </div>
          )}
        </details>
      </Card>
    </div>
  );
}

function UpiSettings({ propertyId, upiId, onSave }) {
  const [val, setVal] = useState(upiId ?? '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setVal(upiId ?? ''); }, [upiId]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    await onSave(val.trim());
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <Card className="overflow-hidden">
      <FormHeading kind="property">Property settings</FormHeading>
      <form onSubmit={handleSave} className="entry-form p-4 flex flex-col gap-3">
        <label className="block">
          <Label>GPay / UPI ID</Label>
          <p className="text-xs text-slate2 mt-0.5 mb-1.5">Use your verified payment address for rent reminders. Check the recipient before sharing.</p>
          <div className="flex gap-2">
            <input
              type="text"
              value={val}
              onChange={e => setVal(e.target.value)}
              placeholder="yourname@okicici"
              className="flex-1 rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
            />
            <Btn variant="primary" disabled={saving} {...{ type: 'submit' }}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <CheckCircle2 className="h-4 w-4 text-success" /> : <Save className="h-4 w-4" />}
              {saved ? 'Saved' : 'Save'}
            </Btn>
          </div>
        </label>
      </form>
    </Card>
  );
}

function RazorpaySettings({ organizationId }) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!organizationId) return;
    setLoading(true);
    import('./services/paymentLinkService').then(({ fetchRazorpayStatus }) =>
      fetchRazorpayStatus(organizationId).then(setStatus).catch(() => setStatus(null)).finally(() => setLoading(false))
    );
  }, [organizationId]);

  async function handleSave(e) {
    e.preventDefault();
    if (!keyId.trim() || !keySecret.trim()) { toast.error('Enter both Key ID and Key Secret.'); return; }
    setSaving(true);
    try {
      const { saveRazorpayCredentials, fetchRazorpayStatus } = await import('./services/paymentLinkService');
      await saveRazorpayCredentials(organizationId, { keyId: keyId.trim(), keySecret: keySecret.trim(), webhookSecret: webhookSecret.trim() });
      setStatus(await fetchRazorpayStatus(organizationId));
      setEditing(false);
      setKeyId(''); setKeySecret(''); setWebhookSecret('');
      toast.success('Razorpay account connected — rent payments will go straight to your bank account.');
    } catch (err) {
      toast.error(err.message || 'Could not save Razorpay credentials');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="overflow-hidden">
      <SectionHeader title="Payment Gateway" />
      <div className="p-4 flex flex-col gap-3">
        {loading ? (
          <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-slate2" /></div>
        ) : !editing ? (
          <>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-ink">
                  {status?.is_configured ? 'Razorpay connected' : 'Razorpay not connected'}
                </p>
                <p className="text-xs text-slate2 mt-0.5">
                  {status?.is_configured
                    ? `Key: ${status.key_id} — rent payments go directly to your bank account.`
                    : 'Connect your own Razorpay account so tenant payments go straight to your bank, not through NivaOps.'}
                </p>
              </div>
              {status?.is_configured && <span className="text-xs font-semibold px-2 py-1 rounded-full bg-leaf/10 text-leaf shrink-0">Active</span>}
            </div>
            <Btn variant="secondary" className="justify-center" onClick={() => setEditing(true)}>
              {status?.is_configured ? 'Update Razorpay Keys' : 'Connect Razorpay'}
            </Btn>
          </>
        ) : (
          <form onSubmit={handleSave} className="entry-form flex flex-col gap-3">
            <p className="text-xs text-slate2">
              Get these from your Razorpay Dashboard → Settings → API Keys. Use Test keys (rzp_test_...) to try it safely first.
            </p>
            <label className="block">
              <Label>Key ID</Label>
              <input
                type="text"
                value={keyId}
                onChange={e => setKeyId(e.target.value)}
                placeholder="rzp_test_... or rzp_live_..."
                className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
              />
            </label>
            <label className="block">
              <Label>Key Secret</Label>
              <input
                type="password"
                value={keySecret}
                onChange={e => setKeySecret(e.target.value)}
                placeholder="Key secret"
                className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
              />
            </label>
            <label className="block">
              <Label>Webhook Secret <span className="text-slate2 font-normal">(optional, for auto-marking rent paid)</span></Label>
              <input
                type="password"
                value={webhookSecret}
                onChange={e => setWebhookSecret(e.target.value)}
                placeholder="From Razorpay → Settings → Webhooks"
                className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
              />
            </label>
            <div className="flex gap-2">
              <Btn variant="secondary" className="flex-1 justify-center" onClick={() => setEditing(false)}>Cancel</Btn>
              <Btn variant="primary" className="flex-1 justify-center" disabled={saving} {...{ type: 'submit' }}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
              </Btn>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

const ROLE_LABEL = { owner: 'Owner', manager: 'Manager', staff: 'Staff' };

export function TeamSettings({ organizationId }) {
  const toast = useToast();
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [inviting, setInviting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', role: 'staff' });
  const [error, setError] = useState('');
  const [removingId, setRemovingId] = useState(null);
  const [pendingRemoval,setPendingRemoval]=useState(null);
  const [revealPassword,setRevealPassword]=useState(false);
  const [loadError,setLoadError]=useState('');
  const {access,reload:reloadAccess}=useFinanceAccess(organizationId,true);

  function load() {
    if (!organizationId) return;
    setLoading(true);setLoadError('');
    import('./services/authService').then(({ fetchOrgMembers }) =>
      fetchOrgMembers(organizationId).then(setMembers).catch(e => {setMembers([]);setLoadError(e.message||'Could not load team members.');}).finally(() => setLoading(false))
    );
    reloadAccess();
  }

  useEffect(load, [organizationId]);

  async function handleInvite(e) {
    e.preventDefault();
    setError('');
    if (!form.email.trim() || !form.password) { setError('Email and password are required.'); return; }
    if (form.password.length < NEW_PASSWORD_MIN || form.password.length>128) { setError('Use a temporary password with 10–128 characters.'); return; }
    setSaving(true);
    try {
      const { inviteTeamMember } = await import('./services/authService');
      await inviteTeamMember({ organizationId, email: form.email.trim(), password: form.password, role: form.role });
      setForm({ email: '', password: '', role: 'staff' });
      setRevealPassword(false);setInviting(false);
      load();
      toast.success(`${form.email.trim()} added as ${ROLE_LABEL[form.role].toLowerCase()}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(member) {
    setRemovingId(member.id);
    try {
      const { removeTeamMember } = await import('./services/authService');
      await removeTeamMember(member.id);
      setMembers(cur => cur.filter(m => m.id !== member.id));
      setPendingRemoval(null);reloadAccess();
      toast.success(`${member.email ?? 'Member'} removed`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <Card className="overflow-hidden">
      <SectionHeader title="Team & access" />
      <div className="p-4 flex flex-col gap-3">
        <p className="text-sm text-slate2">Owner accounts retain full access. Add a manager or staff member, then grant only the permissions they need. Access applies to this workspace.</p>
        {loadError?<p role="alert" className="text-sm text-coral">{loadError} <button className="underline" onClick={load}>Retry</button></p>:loading ? (
          <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-slate2" /></div>
        ) : (
          <div className="flex flex-col divide-y divide-border rounded-xl border border-border overflow-hidden">
            {members.map(m => (
              <div key={m.id} className="space-y-2 px-3 py-3 bg-white">
                <div className="flex items-center justify-between gap-3"><div className="min-w-0">
                  <p className="text-sm font-semibold text-ink truncate">{m.email ?? 'Unknown'}</p>
                  <p className="text-xs text-slate2">{ROLE_LABEL[m.role] ?? m.role}{m.role==='owner'?' · Full access':''}</p>
                </div>
                {m.role !== 'owner' && (
                  <button
                    type="button"
                    disabled={removingId === m.id}
                    onClick={() => setPendingRemoval(m.id)}
                    className="shrink-0 text-xs font-semibold text-coral hover:underline disabled:opacity-50"
                  >
                    {removingId === m.id ? 'Removing…' : 'Remove access'}
                  </button>
                )}</div>
                {pendingRemoval===m.id&&<div className="rounded-xl border border-coral/30 p-3 text-xs space-y-2"><p>Remove workspace access for this person? Their sign-in account is not deleted.</p><div className="flex gap-2"><Btn size="sm" variant="secondary" onClick={()=>setPendingRemoval(null)}>Cancel</Btn><Btn size="sm" variant="destructive" disabled={removingId===m.id} onClick={()=>handleRemove(m)}>Confirm removal</Btn></div></div>}
                {m.role!=='owner'&&(access?.staff?.find(p=>p.id===m.id)?<StaffPermissionEditor person={access.staff.find(p=>p.id===m.id)} company={organizationId} reload={reloadAccess}/>:!access||access.error?<p className="text-xs text-slate2">{access?.error||'Loading permissions…'} {access?.error&&<button onClick={reloadAccess} className="underline">Retry</button>}</p>:<p className="text-xs text-slate2">No permissions assigned.</p>)}
              </div>
            ))}
          </div>
        )}

        {!inviting ? (
          <Btn variant="secondary" className="justify-center" onClick={() => setInviting(true)}>
            <UserPlus className="h-4 w-4" />
            Add staff / manager
          </Btn>
        ) : (
          <form onSubmit={handleInvite} className="entry-form flex flex-col gap-3">
            {error && <p className="text-xs text-coral">{error}</p>}
            <label className="block">
              <Label>Email</Label>
              <input
                type="email"
                value={form.email}
                onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                placeholder="staff@example.com"
                className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
              />
            </label>
            <label className="block">
              <Label>Temporary password</Label>
              <div className="relative mt-1.5"><input
                type={revealPassword?'text':'password'} autoComplete="new-password" minLength={NEW_PASSWORD_MIN} maxLength={128} required
                value={form.password}
                onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                placeholder="At least 10 characters"
                className="w-full min-h-11 rounded-xl border border-border px-3 pr-12 text-sm focus:outline-none focus:ring-2 focus:ring-tint/20"
              /><button type="button" aria-label={revealPassword?'Hide temporary password':'Show temporary password'} className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate2" onClick={()=>setRevealPassword(v=>!v)}>{revealPassword?<EyeOff size={18}/>:<Eye size={18}/>}</button></div>
            </label>
            <div className="flex flex-wrap gap-2"><Btn type="button" variant="secondary" size="sm" onClick={()=>{setForm(f=>({...f,password:temporaryPassword()}));setRevealPassword(true);}}>Generate strong password</Btn><Btn type="button" variant="secondary" size="sm" disabled={!form.password} onClick={async()=>{try{await navigator.clipboard.writeText(form.password);toast.success('Password copied. Share privately.');}catch{toast.error('Copy unavailable. Reveal and copy manually.');}}}>Copy password</Btn></div>
            <label className="block">
              <Label>Role</Label>
              <div className="mt-1.5 flex rounded-lg border border-border overflow-hidden text-sm font-semibold">
                {['staff', 'manager'].map(r => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, role: r }))}
                    className={`flex-1 py-2 transition-colors ${form.role === r ? 'bg-ink text-white' : 'text-slate2 hover:bg-mist'}`}
                  >
                    {ROLE_LABEL[r]}
                  </button>
                ))}
              </div>
            </label>
            <p className="text-xs text-slate2">New accounts start with no permissions. You can set their access after creation.</p>
            <div className="flex gap-2">
              <Btn variant="secondary" className="flex-1 justify-center" onClick={() => { setInviting(false); setError(''); setRevealPassword(false);setForm({email:'',password:'',role:'staff'}); }}>Cancel</Btn>
              <Btn variant="primary" className="flex-1 justify-center" disabled={saving} {...{ type: 'submit' }}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add Member'}
              </Btn>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

const LISTING_AMENITIES = ['wifi', 'food', 'laundry', 'security', 'ac'];

function ListingSettings({ property }) {
  const toast = useToast();
  const [isListed, setIsListed] = useState(property?.is_listed ?? false);
  const [city, setCity] = useState(property?.city ?? '');
  const [locality, setLocality] = useState(property?.locality ?? '');
  const [description, setDescription] = useState(property?.listing_description ?? '');
  const [coverPhotoUrl, setCoverPhotoUrl] = useState(property?.cover_photo_url ?? '');
  const [genderPreference, setGenderPreference] = useState(property?.gender_preference ?? 'any');
  const [amenities, setAmenities] = useState(property?.amenities ?? []);
  const [whatsappNumber, setWhatsappNumber] = useState(property?.whatsapp_number ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setIsListed(property?.is_listed ?? false);
    setCity(property?.city ?? '');
    setLocality(property?.locality ?? '');
    setDescription(property?.listing_description ?? '');
    setCoverPhotoUrl(property?.cover_photo_url ?? '');
    setGenderPreference(property?.gender_preference ?? 'any');
    setAmenities(property?.amenities ?? []);
    setWhatsappNumber(property?.whatsapp_number ?? '');
  }, [property?.id]);

  function toggleAmenity(a) {
    setAmenities(list => list.includes(a) ? list.filter(x => x !== a) : [...list, a]);
  }

  async function handleSave(nextListed) {
    if (!property?.id) return;
    if (nextListed && !whatsappNumber.trim()) {
      toast.error('Add a WhatsApp number so prospects can reach you before turning this on.');
      return;
    }
    setSaving(true);
    try {
      const { saveListingSettings } = await import('./services/listingService');
      await saveListingSettings(property.id, {
        isListed: nextListed,
        city,
        locality,
        description,
        coverPhotoUrl,
        genderPreference,
        amenities,
        whatsappNumber,
      });
      setIsListed(nextListed);
      toast.success(nextListed ? 'Live on the public listing page' : 'Removed from the public listing page');
    } catch (err) {
      toast.error(err.message || 'Could not save listing settings');
    } finally {
      setSaving(false);
    }
  }

  if (!property) return null;
  const listingUrl = property.city ? `/pg/${encodeURIComponent(property.city.toLowerCase())}` : null;

  return (
    <Card className="overflow-hidden">
      <SectionHeader title="Public Listing" />
      <div className="p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-ink">{isListed ? 'Listed publicly' : 'Not listed'}</p>
            <p className="text-xs text-slate2 mt-0.5">
              {isListed
                ? 'Vacant beds from this property show up on the public discovery page.'
                : 'Turn this on to surface vacant beds on the public discovery page.'}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(!isListed)}
            className={`shrink-0 w-11 h-6 rounded-full transition-colors relative ${isListed ? 'bg-leaf' : 'bg-border'}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${isListed ? 'translate-x-5' : 'translate-x-0'}`} />
          </button>
        </div>

        {isListed && listingUrl && (
          <a href={listingUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-leaf hover:underline">
            View live listing page →
          </a>
        )}

        <label className="block">
          <Label>City <span className="text-slate2 font-normal">(e.g. Kochi)</span></Label>
          <input
            type="text"
            value={city}
            onChange={e => setCity(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
          />
        </label>

        <label className="block">
          <Label>Locality <span className="text-slate2 font-normal">(e.g. Kakkanad)</span></Label>
          <input
            type="text"
            value={locality}
            onChange={e => setLocality(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
          />
        </label>

        <label className="block">
          <Label>Description</Label>
          <textarea
            value={description}
            onChange={e => setDescription(e.target.value)}
            rows={3}
            placeholder="What makes this place worth choosing?"
            className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
          />
        </label>

        <label className="block">
          <Label>Cover photo URL</Label>
          <input
            type="text"
            value={coverPhotoUrl}
            onChange={e => setCoverPhotoUrl(e.target.value)}
            placeholder="https://..."
            className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
          />
        </label>

        <label className="block">
          <Label>WhatsApp number <span className="text-slate2 font-normal">(prospects enquire here)</span></Label>
          <input
            type="text"
            value={whatsappNumber}
            onChange={e => setWhatsappNumber(e.target.value)}
            placeholder="10-digit mobile number"
            className="mt-1.5 w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink"
          />
        </label>

        <div>
          <Label>Who it's for</Label>
          <div className="flex gap-2 mt-1.5">
            {['any', 'male', 'female'].map(g => (
              <button
                key={g}
                type="button"
                onClick={() => setGenderPreference(g)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${genderPreference === g ? 'bg-ink text-white border-ink' : 'border-border text-slate2'}`}
              >
                {g === 'any' ? 'Anyone' : g === 'male' ? 'Men only' : 'Women only'}
              </button>
            ))}
          </div>
        </div>

        <div>
          <Label>Amenities</Label>
          <div className="flex gap-2 mt-1.5 flex-wrap">
            {LISTING_AMENITIES.map(a => (
              <button
                key={a}
                type="button"
                onClick={() => toggleAmenity(a)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border capitalize transition-colors ${amenities.includes(a) ? 'bg-leaf/10 text-leaf border-leaf' : 'border-border text-slate2'}`}
              >
                {a}
              </button>
            ))}
          </div>
        </div>

        <Btn variant="primary" className="justify-center" disabled={saving} onClick={() => handleSave(isListed)}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save listing details'}
        </Btn>
      </div>
    </Card>
  );
}

function TenantsPage({
  tenants, properties, selectedPropertyId, editingTenant, saving, roomPrefill, onViewTenant,
  onAddBooking, onAddTenant, onUpdateTenant, onCancelEdit, onReadmit, onReturnDeposit, onForfeitDeposit,
  onAddDayGuest, onUndoVacate, canDelete, canRecordMoveIn, canAnnounce=canRecordMoveIn, enquiryOpenRequest, onShortConfirmed, onMonthlyAttached, canReviewCycle, onRentCycleApplied, onGoodwillChanged,
}) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showPast, setShowPast] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [tenantPanel,setTenantPanel]=useState('');
  const toggleAnnouncements=useCallback(open=>setTenantPanel(current=>nextTenantPanel(current,'announcements',open)),[]);
  const toggleEnquiries=useCallback(open=>setTenantPanel(current=>nextTenantPanel(current,'enquiries',open)),[]);
  const tenantFormRef = useRef(null);
  useEffect(() => {
    if (!showForm) return;
    const frame = requestAnimationFrame(() => {
      const panel = tenantFormRef.current;
      if (!panel?.getClientRects().length) return;
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [showForm, roomPrefill, editingTenant]);

  const [vacated, setVacated] = useState([]);
  const [loadingVacated, setLoadingVacated] = useState(false);
  const [vacatedError, setVacatedError] = useState('');

  useEffect(() => {
    if (editingTenant || roomPrefill) {
      setShowForm(true);
      setShowPast(false);
    }
  }, [editingTenant, roomPrefill]);

  useEffect(() => {
    if (!showPast) return;
    let current = true;
    setLoadingVacated(true);
    setVacatedError('');
    Promise.all((properties.length ? properties : [{ id: selectedPropertyId }]).map(property => fetchVacatedTenants(property.id)))
      .then(results => results.flat())
      .then(rows => { if (current) setVacated(rows); })
      .catch(err => { if (current) setVacatedError(err.message || 'Could not load past tenants.'); })
      .finally(() => { if (current) setLoadingVacated(false); });
    return () => { current = false; };
  }, [showPast, selectedPropertyId, properties]);

  async function settleDeposit(tenant, status, action) {
    if (await action(tenant)) {
      setVacated(rows => rows.map(row => row.occupancyId === tenant.occupancyId ? { ...row, depositStatus: status } : row));
    }
  }

  async function removeVacated(tenant, action) {
    if (await action(tenant)) {
      setVacated(rows => rows.filter(row => row.occupancyId !== tenant.occupancyId));
    }
  }

  const search = query.trim().toLowerCase();
  const [scope,setScope]=useState('');
  const [deposit,setDeposit]=useState('');
  const directory=showPast?vacated:tenants;
  const visibleTenants = directory.map(tenant => ({
    ...tenant, propertyName: properties.find(property => property.id === tenant.propertyId)?.name,
  })).filter(tenant => {
    if ((scope && tenant.propertyId!==scope) || !matchesResident(tenant,search)) return false;
    if (showPast) return !deposit || (tenant.depositAmount>0 && tenant.depositStatus===deposit);
    if (statusFilter==='notice') return Boolean(tenant.noticeEndDate);
    const status=computeTenantStatus(tenant);
    return statusFilter==='all' || (statusFilter==='unpaid'?status!==STATUS.PAID:status===statusFilter);
  });
  if (!showPast) visibleTenants.sort((a, b) => a.name.localeCompare(b.name));

  function handleCancelForm() {
    setShowForm(false);
    onCancelEdit();
  }

  async function handleSaveTenant(form) {
    if (editingTenant) {
      if (await onUpdateTenant(form)) setShowForm(false);
    } else {
      await onAddTenant(form);
      setShowForm(false);
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      {showForm && (
        <div ref={tenantFormRef} tabIndex={-1} className="min-w-0 scroll-mt-24 outline-none">
          <TenantForm
            initialTenant={editingTenant}
            properties={properties}
            defaultPropertyId={selectedPropertyId}
            prefill={roomPrefill}
            onSubmit={handleSaveTenant}
            onCancel={handleCancelForm}
            saving={saving}
            onAddDayGuest={onAddDayGuest}
            canRecordMoveIn={canRecordMoveIn}
            onShortMove={onShortConfirmed}
            canReviewCycle={canReviewCycle}
            onRentCycleApplied={(tenant,day,result)=>{onRentCycleApplied?.(tenant,day,result);setShowForm(false);}}
          />
        </div>
      )}
      {showForm && enquiryOpenRequest && <Requests canDelete={canDelete} key={selectedPropertyId} propertyId={selectedPropertyId} onOpen={onAddBooking} openMatchesRequest={enquiryOpenRequest} onShortConfirmed={onShortConfirmed} onMonthlyAttached={onMonthlyAttached} expanded={tenantPanel==='enquiries'} onExpandedChange={toggleEnquiries}/>}
      {!showForm && <div className="flex min-w-0 flex-col gap-3">
        <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-tight text-ink px-0.5 pt-1">Tenants</h1>
        <section aria-label="Tenant directory" className="today-deck space-y-4 rounded-[22px] p-4 sm:p-5">
          <div aria-live="polite" className="flex flex-wrap items-baseline gap-x-2 text-slate2">
            {showPast && (loadingVacated || vacatedError) ? (
              <span className="font-semibold">Past tenants</span>
            ) : (
              <>
                <span className="font-display text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink">{visibleTenants.length}</span>
                {visibleTenants.length!==directory.length && <span>of {directory.length}</span>}
                <span className="font-medium">{showPast ? 'past' : 'current'} {visibleTenants.length === 1 ? 'tenant' : 'tenants'}</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate2" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={event => { setQuery(event.target.value); if (event.target.value) setTenantPanel(''); }}
                aria-label="Search tenants by name, phone, or room"
                placeholder="Search tenants"
                className="min-h-11 w-full rounded-xl border border-border bg-white px-3 pl-9 text-base text-ink focus:ring-2 focus:ring-green/30"
              />
            </div>
            {!showForm && (
              <div className="flex w-full gap-2 sm:w-auto">
              <Btn variant="secondary" className="min-h-11 flex-1 whitespace-nowrap" onClick={onAddBooking}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add booking
              </Btn>
              <Btn variant="primary" className="min-h-11 flex-1 whitespace-nowrap" onClick={() => { setShowPast(false); setShowForm(true); }}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add tenant
              </Btn>
              </div>
            )}
          </div>
          <div className="grid min-w-0 grid-cols-1 items-center gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3">
            <div role="group" aria-label="Tenant history" className="grid w-full min-w-0 grid-cols-2 rounded-[14px] bg-ink/[0.05] p-0.5 min-[360px]:col-span-2 sm:col-span-1">
              <button type="button" aria-pressed={!showPast} className="min-h-11 min-w-0 rounded-xl px-2 text-[13px] font-semibold text-slate2 transition-colors hover:text-ink focus-visible:outline-tint aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-card"
                onClick={() => setShowPast(false)}>Current</button>
              <button type="button" aria-pressed={showPast} className="min-h-11 min-w-0 rounded-xl px-2 text-[13px] font-semibold text-slate2 transition-colors hover:text-ink focus-visible:outline-tint aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-card"
                onClick={() => setShowPast(true)}>Past</button>
            </div>
            <select aria-label="Filter by property" className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-2 text-base text-ink sm:px-3" value={scope} onChange={e=>setScope(e.target.value)}>
              <option value="">All properties</option>{properties.map(prop=><option key={prop.id} value={prop.id}>{prop.name}</option>)}
            </select>
            {showPast ? <select aria-label="Filter deposits" className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-2 text-base text-ink sm:px-3" value={deposit} onChange={e=>setDeposit(e.target.value)}>
              <option value="">All deposits</option><option value="held">Pending refund</option><option value="returned">Returned</option>
              <option value="adjusted">Adjusted</option><option value="forfeited">Not refundable</option>
            </select> : (
              <select aria-label="Filter tenants by rent status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}
                className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-2 text-base text-ink sm:px-3">
                <option value="all">All statuses</option>
                <option value="unpaid">Unpaid</option>
                <option value="paid">Paid</option>
                <option value="notice">On notice</option>
                <option value="overdue">Overdue</option><option value="due_today">Due today</option>
                <option value="due_soon">Due soon</option><option value="upcoming">Upcoming</option>
              </select>
            )}
          </div>
        </section>
        <div className="space-y-2" aria-label="Tenant tools">
          {canAnnounce && properties.some(p=>p.organization_id===stayBOrg&&!p.is_demo) && <AnnouncementAdmin visible={tenantPanel==='announcements'} onVisibleChange={toggleAnnouncements}/>}
          <Requests canDelete={canDelete} key={selectedPropertyId} propertyId={selectedPropertyId} onOpen={onAddBooking} openMatchesRequest={enquiryOpenRequest} onShortConfirmed={onShortConfirmed} onMonthlyAttached={onMonthlyAttached} expanded={tenantPanel==='enquiries'} onExpandedChange={toggleEnquiries}/>
        </div>
        <Card className="overflow-hidden !rounded-[18px] !border-0">
          {showPast && vacatedError ? (
            <p role="alert" className="p-4 text-sm text-coral">{vacatedError}</p>
          ) : showPast && loadingVacated ? (
            <div role="status" aria-label="Loading past tenants" className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-slate2" aria-hidden="true" />
            </div>
          ) : visibleTenants.length === 0 ? (
            <EmptyState icon={Users}
              title={search || (!showPast && statusFilter !== 'all') ? 'No matching tenants' : showPast ? 'No past tenants' : 'No current tenants'} />
          ) : (
            <ul className="divide-y divide-border" aria-label={showPast ? 'Past tenants' : 'Current tenants'}>
              {visibleTenants.map(tenant => (
                <li key={tenant.occupancyId ?? tenant.id}>
                  {showPast ? (
                    <VacatedTenantRow tenant={tenant} onReadmit={onReadmit}
                      canGoodwill={canReviewCycle&&properties.some(p=>p.id===tenant.propertyId&&p.organization_id===stayBOrg&&!p.is_demo)} onGoodwillChanged={onGoodwillChanged}
                      onReturnDeposit={tenant => settleDeposit(tenant, 'returned', onReturnDeposit)}
                      onForfeitDeposit={tenant => settleDeposit(tenant, 'forfeited', onForfeitDeposit)}
                      onUndo={tenant => removeVacated(tenant, onUndoVacate)} />
                  ) : (
                    <button type="button" className={tenantRowClass} onClick={() => onViewTenant(tenant.id)}>
                      <TenantRowName tenant={tenant} />
                      <TenantRentStatus status={computeTenantStatus(tenant)} />
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate2" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>}
    </div>
  );
}

function EmptyWorkspace({ onSeed, seeding, onAddProperty, showDemo }) {
  return (
    <div className="flex justify-center pt-6">
      <div className="w-full max-w-md flex flex-col gap-3">

        <Card className="p-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-green/10">
            <BedDouble className="h-6 w-6 text-green" />
          </div>
          <h2 className="text-base font-bold text-ink">Create your first property</h2>
          <p className="mt-1 text-sm text-slate2">Name your property, then add rooms and tenants to get started.</p>
          <Btn variant="primary" className="mt-4 w-full justify-center py-3" onClick={onAddProperty}>
            <Plus className="h-4 w-4" /> Add property
          </Btn>
        </Card>

        {showDemo && (
          <Card className="p-4 flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-mist mt-0.5">
              <Sparkles className="h-4 w-4 text-slate2" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-ink">Explore with sample data</p>
              <p className="text-xs text-slate2 mt-0.5">Load a demo hostel with rooms, tenants and rent — remove it anytime.</p>
            </div>
            <Btn variant="secondary" size="sm" className="shrink-0 self-center" onClick={onSeed} disabled={seeding}>
              {seeding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Try demo
            </Btn>
          </Card>
        )}

      </div>
    </div>
  );
}

// ─── setup checklist (shown on dashboard until all steps done) ────────────────

function SetupChecklist({ hasRooms, tenantCount, upiId, onGoToRooms, onAddTenant, onGoToFinance }) {
  const steps = [
    {
      done: hasRooms,
      icon: '🛏️',
      label: 'Add your rooms & beds',
      sub: 'Set up your floor plan so you can assign tenants',
      action: onGoToRooms,
      cta: 'Go to Rooms',
    },
    {
      done: tenantCount > 0,
      icon: '👤',
      label: 'Add your first tenant',
      sub: 'Assign a bed, set monthly rent, and track payments',
      action: onAddTenant,
      cta: 'Add Tenant',
    },
    {
      done: !!upiId,
      icon: '💳',
      label: 'Set your UPI ID',
      sub: 'Tenants receive your UPI link via WhatsApp for easy payment',
      action: onGoToFinance,
      cta: 'Set UPI',
    },
  ];

  const doneCount = steps.filter(s => s.done).length;
  const allDone = doneCount === steps.length;
  if (allDone) return null;

  const nextStep = steps.find(s => !s.done);

  return (
    <Card className="overflow-hidden">
      {/* Header */}
      <div className="px-4 pt-4 pb-3 border-b border-border">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-bold text-slate2 uppercase tracking-widest">Getting started</p>
          <span className="text-xs font-semibold text-leaf bg-leaf/10 px-2 py-0.5 rounded-full">{doneCount}/{steps.length} done</span>
        </div>
        {/* Progress bar */}
        <div className="h-1.5 bg-border rounded-full overflow-hidden">
          <div
            className="h-full bg-leaf rounded-full transition-all duration-500"
            style={{ width: `${(doneCount / steps.length) * 100}%` }}
          />
        </div>
        {doneCount === 0 && (
          <p className="text-sm font-semibold text-ink mt-2.5">Welcome! Let's get your hostel set up 🎉</p>
        )}
        {doneCount === 1 && (
          <p className="text-sm font-semibold text-ink mt-2.5">Great start! Keep going 💪</p>
        )}
        {doneCount === 2 && (
          <p className="text-sm font-semibold text-ink mt-2.5">Almost there — one step left!</p>
        )}
      </div>

      {/* Steps */}
      <div className="divide-y divide-border">
        {steps.map((step, i) => (
          <div
            key={i}
            className={`flex items-center gap-3 px-4 py-3 ${!step.done && step === nextStep ? 'bg-leaf/[0.04]' : ''}`}
          >
            {/* Icon / check */}
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base transition-all ${
              step.done ? 'bg-leaf/10' : step === nextStep ? 'bg-leaf/10' : 'bg-mist'
            }`}>
              {step.done
                ? <CheckCircle2 className="h-5 w-5 text-leaf" />
                : <span>{step.icon}</span>
              }
            </div>

            {/* Text */}
            <div className="flex-1 min-w-0">
              <p className={`text-sm font-medium leading-tight ${step.done ? 'text-slate2 line-through' : 'text-ink'}`}>
                {step.label}
              </p>
              {!step.done && (
                <p className="text-xs text-slate2 mt-0.5 leading-snug">{step.sub}</p>
              )}
            </div>

            {/* CTA */}
            {!step.done && (
              <button
                type="button"
                onClick={step.action}
                className={`shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors ${
                  step === nextStep
                    ? 'bg-leaf text-white hover:bg-leaf/90'
                    : 'bg-mist text-slate2 hover:bg-border'
                }`}
              >
                {step.cta}
              </button>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ─── root ────────────────────────────────────────────────────────────────────

export default function App({ session, organizationName, organizationId: orgIdProp, role = 'owner', plan = 'starter', onSignOut, isAdmin, onOpenAdmin, workspaceRights=[], workspaces=[], onWorkspaceChange } = {}) {
  const isOwner = role === 'owner';
  const canStay=hasWorkspaceRight(role,workspaceRights,'stays');
  const canCollect=hasWorkspaceRight(role,workspaceRights,'collections');
  const canAdjust=hasWorkspaceRight(role,workspaceRights,'adjust');
  const canReports=hasWorkspaceRight(role,workspaceRights,'reports');
  const canExpenses=hasWorkspaceRight(role,workspaceRights,'expenses');
  const canBills=hasWorkspaceRight(role,workspaceRights,'bills');
  const canAnnounce=isOwner||role==='manager'&&hasWorkspaceRight(role,workspaceRights,'communications');
  const canMeals=isOwner||role==='manager'&&hasWorkspaceRight(role,workspaceRights,'meals');
  const canResidentAccess=isOwner||role==='manager'&&hasWorkspaceRight(role,workspaceRights,'resident_access');
  const allowedPages=workspacePages(role,workspaceRights);
  const canDelete = isOwner||role==='manager'&&canStay;
  const [page, setPage] = useState(() => {
    if (new URLSearchParams(window.location.search).get('enquiries')==='1'&&allowedPages.includes('tenants')) return 'tenants';
    const saved = localStorage.getItem('stayops_page');
    // 'payments' is now 'finance' — migrate old saved value
    if (saved === 'payments'&&allowedPages.includes('finance')) return 'finance';
    return allowedPages.includes(saved) ? saved : allowedPages[0]||'dashboard';
  });
  const [properties, setProperties] = useState([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState(
    () => localStorage.getItem('stayops_property') || ''
  );
  const [loadingProperties, setLoadingProperties] = useState(true);
  const [propertiesReadError,setPropertiesReadError] = useState('');
  const [propertiesLoaded,setPropertiesLoaded] = useState(!hasSupabaseConfig);
  const propertyReadSequence=useRef(0);
  const [tenantSnapshotScope,setTenantSnapshotScope]=useState(null);
  const [tenantReadError,setTenantReadError]=useState(null);
  const [tenantReload,setTenantReload]=useState(0);
  const [tenants, setTenants] = useState([]);
  const [editingTenant, setEditingTenant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [roomPrefill, setRoomPrefill] = useState(null);
  const [roomOpenRequest, setRoomOpenRequest] = useState(null);
  const clearRoomOpenRequest = useCallback(() => setRoomOpenRequest(null), []);
  const [error, setError] = useState('');
  const [mountedPages, setMountedPages] = useState(() => new Set([page]));
  const [enteringPage, setEnteringPage] = useState(page);
  const [roomsVersion, setRoomsVersion] = useState(0);
  const [financeOpenRequest, setFinanceOpenRequest] = useState(null);
  const [enquiryOpenRequest, setEnquiryOpenRequest] = useState(()=>new URLSearchParams(window.location.search).get('enquiries')==='1'?{filter:new URLSearchParams(window.location.search).get('view')==='waiting'?'all':'attention'}:null);
  const financeSettings = useRef(null);
  const [hasRooms, setHasRooms] = useState(false);
  const [viewingTenantId, setViewingTenantId] = useState(null);
  const [whatsappDraft, setWhatsappDraft] = useState(null);
  const [addedTenant, setAddedTenant] = useState(null);
  const [vacatingTenant, setVacatingTenant] = useState(null);
  const [vacatingSaving, setVacatingSaving] = useState(false);
  const [vacateShortcut, setVacateShortcut] = useState(null);
  const toast = useToast();
  const [seeding, setSeeding] = useState(false);
  const [movedOutThisMonth, setMovedOutThisMonth] = useState([]);
  const [pendingBookings, setPendingBookings] = useState([]);
  const [showAddProperty, setShowAddProperty] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [deletingProperty, setDeletingProperty] = useState(false);

  const canAddProperty = isOwner&&(plan === 'pro' || properties.length === 0);

  const viewingTenant = viewingTenantId ? tenants.find(t => t.id === viewingTenantId) ?? null : null;

  const loadProperties = useCallback(async ({ background = false } = {}) => {
    if (!hasSupabaseConfig) { setLoadingProperties(false); return []; }
    const seq=++propertyReadSequence.current;
    if (!background) setLoadingProperties(true);
    setPropertiesReadError('');
    try {
      const data = await fetchProperties(orgIdProp);
      if(seq!==propertyReadSequence.current)return data;
      setPropertiesLoaded(true);
      setProperties(data);
      setSelectedPropertyId(cur => {
        if (data.length === 0) return '';
        const valid = cur && data.find(p => p.id === cur);
        return valid ? cur : data[0].id;
      });
      return data;
    } catch (e) {
      if(seq===propertyReadSequence.current){setPropertiesReadError(e.message||'Could not load properties.');setError(e.message);}
      return [];
    } finally {
      if(seq===propertyReadSequence.current)setLoadingProperties(false);
    }
  }, [orgIdProp]);

  useEffect(() => { loadProperties(); }, [loadProperties]);

  const activeProperty = properties.find(p => p.id === selectedPropertyId);
  const activePropertyId = activeProperty?.id;
  const upiId = activeProperty?.upi_id ?? '';
  const businessProperties = useMemo(() => properties.filter(property =>
    property.organization_id === activeProperty?.organization_id
    && Boolean(property.is_demo) === Boolean(activeProperty?.is_demo)
  ), [properties, activeProperty?.organization_id, activeProperty?.is_demo]);
  const businessScope=businessProperties.map(p=>p.id).sort().join(',')||(!hasSupabaseConfig?'local':'');
  const businessScopeRef=useRef(businessScope);
  businessScopeRef.current=businessScope;
  const setScopeTenants=data=>{if(businessScopeRef.current===businessScope)setTenants(data);};
  const setScopeBookings=data=>{if(businessScopeRef.current===businessScope)setPendingBookings(data);};
  const setScopeMoveOuts=data=>{if(businessScopeRef.current===businessScope)setMovedOutThisMonth(data);};
  const scopedTenantError=tenantReadError?.scope===businessScope?tenantReadError.message:'';
  const tenantInitial=!!businessScope&&tenantSnapshotScope!==businessScope;
  const todayRoomRead = useTodayRooms({ properties: businessProperties, active: page === 'dashboard', roomsVersion });
  const loadBusinessTenants = useCallback(async () => (
    await Promise.all((businessProperties.length ? businessProperties : [{ id: null }])
      .map(property => fetchTenants(property.id)))
  ).flat(), [businessProperties]);
  const loadBusinessBookings = useCallback(async()=> (await Promise.all(businessProperties.map(async p=>(await fetchBookings(p.id)).map(b=>({...b,property_id:p.id}))))).flat(), [businessProperties]);
  const loadBusinessMoveOuts = useCallback(async()=> (await Promise.all(businessProperties.map(p=>fetchMovedOutThisMonth(p.id)))).flat().sort((a,b)=>String(b.endDate).localeCompare(String(a.endDate))), [businessProperties]);

  useEffect(() => {
    if (hasSupabaseConfig && !activePropertyId) {
      setLoading(false);
      return;
    }

    let current = true;
    setTenantReadError(null);
    if (activePropertyId) localStorage.setItem('stayops_property', activePropertyId);
    loadBusinessTenants()
      .then(data => { if (current&&businessScopeRef.current===businessScope) {setTenants(data);setTenantSnapshotScope(businessScope);} })
      .catch(e => { if (current&&businessScopeRef.current===businessScope) {setTenantReadError({scope:businessScope,message:e.message||'Could not load tenants.'});setError(e.message);} })
      .finally(() => { if (current) setLoading(false); });
    if (activePropertyId) {
      loadBusinessMoveOuts().then(data => { if (current&&businessScopeRef.current===businessScope) setMovedOutThisMonth(data); }).catch(e=>{if(current)setError(e.message);});
      loadBusinessBookings().then(data => { if (current&&businessScopeRef.current===businessScope) setPendingBookings(data); }).catch(e=>{if(current)setError(e.message);});
    }

    return () => { current = false; };
  }, [activePropertyId, businessScope, tenantReload, loadBusinessTenants, loadBusinessBookings, loadBusinessMoveOuts]);

  function changeProperty(id) {
    if (id === selectedPropertyId) return;
    const next=properties.find(p=>p.id===id);
    const sameScope=!!next&&businessProperties.some(p=>p.id===id)&&tenantSnapshotScope===businessScope;
    setError('');
    if(!sameScope){setLoading(true);setTenantSnapshotScope(null);setTenants([]);setMovedOutThisMonth([]);setPendingBookings([]);}
    setViewingTenantId(null);
    setVacatingTenant(null);
    setEditingTenant(null);
    setRoomPrefill(null);
    setRoomOpenRequest(null);
    setFinanceOpenRequest(null);
    setSelectedPropertyId(id);
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    if (page === 'finance' && financeOpenRequest?.action === 'settings' && financeSettings.current) {
      financeSettings.current.open = true;
      financeSettings.current.scrollIntoView({ block: 'start' });
    }
  }, [page, financeOpenRequest]);

  useEffect(() => {
    if (!enteringPage) return;
    const id = setTimeout(() => setEnteringPage(null), 250);
    return () => clearTimeout(id);
  }, [enteringPage]);

  const navHistory = useRef([page]);

  useEffect(() => { if (page !== 'tenants') setEnquiryOpenRequest(null); }, [page]);
  useEffect(()=>{const url=new URL(window.location.href);if(url.searchParams.get('enquiries')==='1'){url.searchParams.delete('enquiries');url.searchParams.delete('view');window.history.replaceState(window.history.state,'',url);}},[]);

  function navigateTo(newPage) {
    if (newPage === page || !allowedPages.includes(newPage)) return;
    window.scrollTo(0, 0);
    navHistory.current = [...navHistory.current, newPage];
    localStorage.setItem('stayops_page', newPage);
    setPage(newPage);
    setEnteringPage(newPage);
    setMountedPages(m => { const n = new Set(m); n.add(newPage); return n; });
  }

  function openPropertyRooms(propertyId, roomId = null) {
    changeProperty(propertyId);
    setRoomOpenRequest({ propertyId, id: roomId });
    window.scrollTo(0, 0);
    navigateTo('rooms');
  }

  function openFinanceTab(tab, action, tenant) {
    setFinanceOpenRequest({ tab, action, tenant });
    window.scrollTo(0, 0);
    navigateTo('finance');
  }

  function handlePaymentChange(propertyId, tenantId, payment) {
    setTenants(rows => rows.map(tenant => tenant.propertyId === propertyId && tenant.id === tenantId
      ? { ...tenant, ...payment }
      : tenant));
  }

  function goBack() {
    if (navHistory.current.length <= 1) return;
    navHistory.current = navHistory.current.slice(0, -1);
    const prev = navHistory.current[navHistory.current.length - 1];
    localStorage.setItem('stayops_page', prev);
    setPage(prev);
    setEnteringPage(prev);
    setMountedPages(m => { const n = new Set(m); n.add(prev); return n; });
  }

  // Reload properties when rooms change so totalBeds stays current
  useEffect(() => {
    if (roomsVersion > 0) loadProperties({ background: true });
  }, [roomsVersion]); // eslint-disable-line

  // Check if actual rooms exist in DB (distinct from onboarding total_beds estimate)
  useEffect(() => {
    if (!selectedPropertyId || !hasSupabaseConfig) return;
    let current=true;
    fetchRoomsWithBeds(selectedPropertyId)
      .then(rooms => { if(current)setHasRooms(rooms.length > 0); })
      .catch(() => {});
    return ()=>{current=false;};
  }, [selectedPropertyId, roomsVersion]);

  const organizationId = activeProperty?.organization_id ?? null;
  const isDemoProperty = Boolean(activeProperty?.is_demo);

  async function handleSeed() {
    setSeeding(true); setError('');
    try {
      await seedSampleWorkspace();
      localStorage.removeItem('stayops_property');
      setSelectedPropertyId('');
      await loadProperties();
    } catch (e) { setError(e.message); }
    finally { setSeeding(false); }
  }

  async function handleClearDemo() {
    setSeeding(true); setError('');
    try {
      await clearSampleWorkspace();
      localStorage.removeItem('stayops_property');
      setSelectedPropertyId('');
      await loadProperties();
    } catch (e) { setError(e.message); }
    finally { setSeeding(false); }
  }

  async function handleRenameProperty(newName) {
    try {
      await updatePropertyName(selectedPropertyId, newName);
      setProperties(cur => cur.map(p => p.id === selectedPropertyId ? { ...p, name: newName } : p));
      toast.success('Property renamed');
    } catch (e) { toast.error(e.message); }
  }

  async function handleSaveUpi(newUpiId) {
    try {
      await updatePropertyUpiId(selectedPropertyId, newUpiId);
      setProperties(cur => cur.map(p => p.id === selectedPropertyId ? { ...p, upi_id: newUpiId || null } : p));
      toast.success('UPI ID saved');
    } catch (e) { toast.error(e.message); }
  }

  async function handleAdd(tenant) {
    setSaving(true); setError('');
    try {
      const { _photoFile, bookingId, advanceAmount, bookingAdvance, saveAsBooking, originalBed, ...rest } = tenant;
      if (saveAsBooking) {
        const saved = await saveFutureBooking(tenant, originalBed);
        if (!saved.payment_submission && saved.organization_id === stayBOrg && saved.phone) setWhatsappDraft({ id: saved.id });
        setPendingBookings(rows => [saved, ...rows.filter(b => b.id !== saved.id)]);
        setRoomsVersion(v => v + 1);
        setAddedTenant(null);
        setRoomPrefill(null);
        toast.success(saved.hold_until?'Bed held pending verification':saved.name + ' booked for ' + saved.expected_join_date + '. Rent has not started.');
        navigateTo('bookings');
        return;
      }
      const advance = Number(bookingAdvance || advanceAmount || 0);
      const c = await createTenant({
        ...rest,
        bookingAdvance: advance,
        bookingId,
        paymentStatus: 'Unpaid',
        paymentDate: '',
      });
      const property = properties.find(p => p.id === tenant.propertyId);
      if (_photoFile && c.id && property?.organization_id) {
        try {
          c.id_photo_url = await attachTenantId(property.organization_id, c.id, _photoFile);
        } catch {
          toast.error('Tenant added. ID upload could not be confirmed. Open this tenant and attach the same ID; do not add the tenant again.');
        }
      }
      if (roomPrefill?.sourceRequest || roomPrefill?.monthlyAdmissionId) setRoomPrefill(null);
      setTenants(cur => [c, ...cur.filter(row => row.id !== c.id)]);
      if (!c.moveInReceiptSaved && property?.organization_id === stayBOrg && c.phone && c.joinDate === dateInIndia()) {
        setWhatsappDraft({id:c.occupancyId,admission:true,moveInCharges:{rent:c.monthlyRent,fee:c.admissionFee,deposit:c.depositAmount}});
      }
      setViewingTenantId(c.id);
      setAddedTenant({ ...c, propertyName: property?.name });
      setRoomsVersion(v => v + 1);
      loadBusinessBookings().then(setScopeBookings).catch(() => {});
      logActivity(tenant.propertyId, property?.organization_id, 'tenant_assigned', `${c.name} assigned to Room ${c.roomNumber} Bed ${c.bedNumber}`);
      toast.success(c.moveInReceiptSaved ? 'Tenant assigned and payment recorded.' : `${c.name} added to ${property?.name ?? 'the selected property'}`);
    } catch (e) { toast.error(e.message); throw e; }
    finally { setSaving(false); }
  }

  async function handleAddDayGuestRecord({ name, phone, daily_rate, days, date, photoFile }) {
    try {
      const orgId = properties.find(p => p.id === selectedPropertyId)?.organization_id;
      if (!orgId) throw new Error('No property selected');
      const amount = Number(daily_rate) * Number(days);
      await addIncomeRecord(selectedPropertyId, orgId, {
        type: 'day_guest',
        amount,
        daily_rate: Number(daily_rate),
        days: Number(days),
        name,
        phone: phone || null,
        date,
      }, photoFile);
      toast.success(`Day guest ${name} recorded`);
    } catch (e) { toast.error(e.message); }
  }

  async function handleUpdate(tenant) {
    setSaving(true); setError('');
    try {
      const { _photoFile, ...rest } = tenant;
      const u = await updateTenant(editingTenant.id, rest);
      if (_photoFile && editingTenant.id) {
        const orgId = properties.find(p => p.id === u.propertyId)?.organization_id;
        if (orgId) {
          u.id_photo_url = await attachTenantId(orgId, editingTenant.id, _photoFile);
        }
      }
      setTenants(cur => cur.map(t => t.id === editingTenant.id ? u : t));
      setViewingTenantId(editingTenant.id);
      setEditingTenant(null);
      toast.success(`${u.name} updated`);
      return true;
    } catch (e) {
      toast.error(e.message);
      return false;
    }
    finally { setSaving(false); }
  }

  function handleNewBooking(request, action = 'booking') {
    if(request?.bedId&&action==='vacancy-booking'){
      setEditingTenant(null);setRoomPrefill({bookingOnly:true,propertyId:request.propertyId,roomId:request.roomId,bedId:request.bedId,joinDate:request.notice?new Date(Date.parse(request.notice+'T00:00Z')+86400000).toISOString().slice(0,10):dateInIndia()});
      navigateTo('tenants');return;
    }
    if (request?.id && action === 'followup-booking' && request.kind==='enquiry' && request.beds===1 && request.stay_type!=='short' && !request.nonac_alternative) {
      setEditingTenant(null);
      setRoomPrefill({
        bookingOnly:true, sourceRequest:request.id, propertyId:request.property_id||request.match_property_id||selectedPropertyId,
        prefillName:request.contact_name,prefillPhone:request.phone,
        joinDate:request.target_date<dateInIndia()?dateInIndia():request.target_date,
        plan:request.room_type==='ac'?'ac':request.room_type==='nonac'?'standard':undefined,
        terms:{admissionFee:'500',depositAmount:'500'},
      });
      navigateTo('tenants');
      return;
    }
    if (request?.id && action === 'monthly-admission') {
      setEditingTenant(null);
      setRoomPrefill(monthlyAdmissionPrefill(request,selectedPropertyId,dateInIndia()));
      navigateTo('tenants');
      return;
    }
    if (request?.plan) {
      setEditingTenant(null);
      setRoomPrefill({
        bookingOnly: action === 'booking', propertyId: request.property_id, sourceRequest: request.id,
        prefillName: request.full_name, prefillPhone: request.phone, joinDate: action === 'tenant' || request.arrival < dateInIndia() ? dateInIndia() : request.arrival,
        details:request.details, plan: request.plan,
        terms: { admissionFee: '500', depositAmount: '500' },
      });
      navigateTo('tenants');
      return;
    }
    setEditingTenant(null);
    setRoomPrefill({ bookingOnly: true, propertyId: selectedPropertyId, joinDate: dateInIndia() });
    navigateTo('tenants');
  }

  function handleConvertBooking(booking) {
    // Pre-fill the add-tenant form. Booking remains pending and bed remains
    // reserved in database until createTenant() successfully completes on submit.
    setRoomPrefill({
      holdUntil:booking.hold_until,originalArrival:booking.expected_join_date,
      details:booking.admission_details, history: booking.booking_log, submission:booking.payment_submission, bookingId: booking.id,
      convert: booking.convert && !booking.hold_until && !booking.payment_submission,
      propertyId: booking.property_id ?? selectedPropertyId,
      roomId: booking.room_id,
      bedId: booking.bed_id,
      prefillName: booking.name,
      prefillPhone: booking.phone,
      advanceHistory: booking.advance_history,
      advanceAmount: Number(booking.advance_amount || 0),
      joinDate: booking.convert && booking.expected_join_date<=dateInIndia()?dateInIndia():booking.expected_join_date || dateInIndia(),
      terms: booking.move_in_terms && {
        monthlyRent: String(booking.move_in_terms.monthlyRent),
        rentDueDay: String(booking.move_in_terms.rentDueDay),
        admissionFee: String(booking.move_in_terms.admissionFee),
        depositAmount: String(booking.move_in_terms.depositAmount),
      },
    });
    setEditingTenant(null);
    navigateTo('tenants');
  }

  async function handleVacate(tenant, { endDate, depositAction, scheduleOnly = false, ...settlement } = {}) {
    setError('');
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
    const isAdvanceNotice = scheduleOnly;
    if (!endDate || (scheduleOnly ? endDate < today : endDate > today || (tenant.joinDate && endDate < tenant.joinDate))) {
      throw new Error('Choose a valid move-out date.');
    }
    if (isAdvanceNotice) {
      await giveVacateNotice(tenant.id, { endDate, depositAction, ...settlement });
      setTenants(cur => cur.map(t => t.id === tenant.id ? { ...t, noticeEndDate: endDate, extensionFrom:settlement.renewal, extensionNoFood:settlement.noFood, extensionDailyRate:settlement.dailyRate, noticeDepositAction: depositAction } : t));
      setRoomsVersion(v => v + 1);
      const orgId = properties.find(p=>p.id===tenant.propertyId)?.organization_id;
      logActivity(tenant.propertyId, orgId, 'tenant_vacate_notice', `${tenant.name} gave notice to vacate Room ${tenant.roomNumber} Bed ${tenant.bedNumber} on ${endDate}`);
      toast.success(`Notice recorded — ${tenant.name} vacates on ${endDate}`);
      return true;
    }
    await vacateTenant(tenant.id, { endDate, depositAction, ...settlement });
    setTenants(cur => cur.filter(t => t.id !== tenant.id));
    if (editingTenant?.id === tenant.id) setEditingTenant(null);
    setRoomsVersion(v => v + 1);
    // Refresh dashboard lists
    loadBusinessMoveOuts().then(setScopeMoveOuts).catch(() => {});
    const orgId = properties.find(p=>p.id===tenant.propertyId)?.organization_id;
    logActivity(tenant.propertyId, orgId, 'tenant_vacated', `${tenant.name} vacated Room ${tenant.roomNumber} Bed ${tenant.bedNumber} on ${endDate}`);
    toast.success(`${tenant.name} vacated`);
    return true;
  }

  async function handleCancelVacateNotice(tenant) {
    if (incoming(pendingBookings,tenant)) return toast.error('Move or cancel the incoming booking first.');
    try {
      await cancelVacateNotice(tenant.id);
      setTenants(cur => cur.map(t => t.id === tenant.id ? { ...t, noticeEndDate: null, extensionFrom:null, extensionNoFood:false, extensionDailyRate:null, noticeDepositAction: null } : t));
      setRoomsVersion(v => v + 1);
      toast.success(`Vacate notice cancelled for ${tenant.name}`);
    } catch (e) { toast.error(e.message); }
  }

  async function handleUndoVacate(tenant) {
    try {
      await undoVacate(tenant);
      loadBusinessMoveOuts().then(setScopeMoveOuts).catch(e=>toast.error(e.message));
      const refreshed = await loadBusinessTenants();
      setScopeTenants(refreshed);
      setRoomsVersion(v => v + 1);
      const orgId = properties.find(p=>p.id===tenant.propertyId)?.organization_id;
      logActivity(tenant.propertyId, orgId, 'tenant_vacate_undone', `${tenant.name}'s vacate was undone`);
      toast.success(`${tenant.name} restored`);
      return true;
    } catch (e) { toast.error(e.message); return false; }
  }

  async function handleReturnDeposit(tenant) {
    try {
      await returnDeposit(tenant);
      setTenants(cur => cur.map(t => t.id === tenant.id ? { ...t, depositStatus: 'returned' } : t));
      const orgId = properties.find(p=>p.id===tenant.propertyId)?.organization_id;
      logActivity(tenant.propertyId, orgId, 'deposit_returned', `${tenant.name} deposit returned`);
      toast.success(`Refund recorded in Expenses.`);
      return true;
    } catch (e) {
      toast.error(e.message);
      return false;
    }
  }

  async function handleForfeitDeposit(tenant) {
    try {
      await forfeitDeposit(tenant.occupancyId);
      setTenants(cur => cur.map(t => t.id === tenant.id ? { ...t, depositStatus: 'forfeited' } : t));
      const orgId = properties.find(p=>p.id===tenant.propertyId)?.organization_id;
      logActivity(tenant.propertyId, orgId, 'deposit_forfeited', `${tenant.name} deposit marked not refundable`);
      toast.success(`${tenant.name}'s deposit forfeited`);
      return true;
    } catch (e) {
      toast.error(e.message);
      return false;
    }
  }

  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 56);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Pull-to-refresh
  const pullTouchY = useRef(null);
  const [pullY, setPullY] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const PULL_THRESHOLD = 64;

  // Swipe-back from left edge
  const swipeBackRef = useRef(null); // { startX, startY }
  const [swipeBackX, setSwipeBackX] = useState(0);
  const SWIPE_EDGE = 32;
  const SWIPE_THRESHOLD = 80;
  const canGoBack = navHistory.current.length > 1;

  function onTouchStart(e) {
    const t = e.touches[0];
    // Pull-to-refresh: downward drag from top when at scroll 0
    if (window.scrollY === 0) pullTouchY.current = t.clientY;
    // Swipe-back: starts within left-edge zone
    if (t.clientX <= SWIPE_EDGE && canGoBack) {
      swipeBackRef.current = { startX: t.clientX, startY: t.clientY };
    }
  }

  function onTouchMove(e) {
    const t = e.touches[0];
    // Swipe-back takes priority if active
    if (swipeBackRef.current) {
      const dx = t.clientX - swipeBackRef.current.startX;
      const dy = Math.abs(t.clientY - swipeBackRef.current.startY);
      if (dy > 20 && dx < 20) { swipeBackRef.current = null; return; } // mostly vertical — cancel
      if (dx > 0) { setSwipeBackX(Math.min(dx, SWIPE_THRESHOLD + 20)); return; }
    }
    // Pull-to-refresh
    if (pullTouchY.current === null) return;
    const dy = t.clientY - pullTouchY.current;
    if (dy < 0) { pullTouchY.current = null; return; }
    setPullY(Math.min(dy * 0.4, PULL_THRESHOLD));
  }

  async function onTouchEnd() {
    // Swipe-back
    if (swipeBackRef.current) {
      if (swipeBackX >= SWIPE_THRESHOLD) goBack();
      swipeBackRef.current = null;
      setSwipeBackX(0);
      return;
    }
    setSwipeBackX(0);
    // Pull-to-refresh
    if (pullY >= PULL_THRESHOLD - 4 && !refreshing) {
      setRefreshing(true);
      setPullY(0);
      setRoomsVersion(v => v + 1);
      try {
        await Promise.all([
          loadBusinessTenants().then(setScopeTenants),
          loadBusinessBookings().then(setScopeBookings),
          loadBusinessMoveOuts().then(setScopeMoveOuts),
        ]);
      } catch { /* silent */ }
      setRefreshing(false);
    } else {
      setPullY(0);
    }
    pullTouchY.current = null;
  }

  return (
    <div
      className="min-h-dvh bg-mist pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-0 lg:pl-60"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <Sidebar active={page} onChange={navigateTo} allowedPages={allowedPages} />

      {/* Swipe-back affordance */}
      {swipeBackX > 0 && (
        <div
          className="fixed inset-y-0 left-0 z-[150] flex items-center pointer-events-none"
          style={{ transform: `translateX(${Math.min(swipeBackX - SWIPE_EDGE, SWIPE_THRESHOLD)}px)`, transition: 'none' }}
        >
          <div className={`ml-2 flex h-10 w-10 items-center justify-center rounded-full shadow-lift border border-border transition-colors ${swipeBackX >= SWIPE_THRESHOLD ? 'bg-ink text-white' : 'bg-white text-slate2'}`}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6"/>
            </svg>
          </div>
        </div>
      )}
      {archiveTarget && (
        <ArchivePropertyModal
          key={archiveTarget.id}
          property={archiveTarget}
          busy={deletingProperty}
          onClose={() => setArchiveTarget(null)}
          onConfirm={async () => {
            setDeletingProperty(true);
            try {
              await archiveProperty(archiveTarget.id);
              setArchiveTarget(null);
              await loadProperties();
              toast.success(`${archiveTarget.name} archived`);
            } catch (e) {
              toast.error(e.message);
            } finally {
              setDeletingProperty(false);
            }
          }}
        />
      )}
      {showAddProperty && (
        <AddPropertyModal
          organizationId={activeProperty?.organization_id ?? properties[0]?.organization_id ?? orgIdProp ?? null}
          onCreated={prop => {
            setShowAddProperty(false);
            loadProperties().then(() => setSelectedPropertyId(prop.id));
          }}
          onClose={() => setShowAddProperty(false)}
        />
      )}
      <Header
        organizationName={organizationName}
        showProperty={canStay&&(page === "rooms" || businessProperties.length <= 1)}
        properties={properties}
        selectedPropertyId={selectedPropertyId}
        onPropertyChange={page === 'rooms' ? openPropertyRooms : changeProperty}
        onOpenPropertyRooms={openPropertyRooms}
        loadingProperties={loadingProperties}
        onSignOut={onSignOut?async()=>{if(isOwner&&businessProperties.some(p=>p.organization_id===stayBOrg&&!p.is_demo))await disableEnquiryPushOnSignOut();onSignOut();}:undefined}
        isAdmin={isAdmin}
        onOpenAdmin={onOpenAdmin}
        canAddProperty={canAddProperty}
        onAddProperty={() => setShowAddProperty(true)}
        onArchiveProperty={setArchiveTarget}
        onRenameProperty={handleRenameProperty}
        onGoHome={() => navigateTo('dashboard')}
        isOwner={isOwner}
        roleLabel={ROLE_LABEL[role]} workspaces={workspaces} currentWorkspaceId={orgIdProp} onWorkspaceChange={onWorkspaceChange} onOpenTeam={isOwner?()=>openFinanceTab('access','settings'):undefined}
        canMeals={canMeals} canResidentAccess={canResidentAccess} canOpenRooms={canStay}
        canManagePush={isOwner && businessProperties.some(p=>p.organization_id===stayBOrg&&!p.is_demo)}
        scrolled={scrolled}
        pageTitle={page === 'dashboard' ? 'Today' : PAGES.find(p => p.id === page)?.label}
        search={canStay && !loading && !loadingProperties && !tenantInitial && businessProperties.length > 0 && <WorkspaceSearch canCollect={canCollect} canExpenses={canExpenses} canBills={canBills} canReports={canReports} tenants={tenants} properties={businessProperties} onTenant={setViewingTenantId} onNavigate={navigateTo} onFinance={openFinanceTab} onAddTenant={()=>{setEditingTenant(null);setRoomPrefill({propertyId:selectedPropertyId});navigateTo('tenants');}}/>}
      />
      <TopNav active={page} onChange={navigateTo} allowedPages={allowedPages} />

      {(pullY > 0 || refreshing) && (
        <div
          className="flex items-center justify-center overflow-hidden transition-all"
          style={{ height: refreshing ? 40 : pullY * 0.625 }}
        >
          <Loader2 className={`h-5 w-5 text-slate2 ${refreshing ? 'animate-spin' : ''}`} style={{ opacity: refreshing ? 1 : pullY / PULL_THRESHOLD }} />
        </div>
      )}

      <main className="niva-workspace mx-auto w-full min-w-0 max-w-5xl px-3 py-4 sm:px-6 sm:py-6">

        {error && (
          <div className="mb-4 rounded-lg border border-coral/30 bg-coral/5 px-4 py-3 text-sm text-coral flex items-start justify-between gap-3">
            {error}
            <IconBtn variant="ghost" onClick={() => setError('')}>
              <X className="h-4 w-4 shrink-0" />
            </IconBtn>
          </div>
        )}

        {(!propertiesLoaded&&propertiesReadError&&!loadingProperties)||(tenantInitial&&scopedTenantError&&!loading)
          ? <div role="alert" className="rounded-2xl border border-border bg-white p-4 space-y-3"><p className="text-sm font-semibold">Could not load workspace.</p><p className="text-sm text-slate2">{(!propertiesLoaded?propertiesReadError:scopedTenantError)}</p><Btn variant="secondary" onClick={()=>{setError('');if(!propertiesLoaded)loadProperties();else {setTenantReadError(null);setTenantReload(v=>v+1);}}}>Retry</Btn></div>
          : loading || (loadingProperties&&!propertiesLoaded) || tenantInitial
          ? <PageLoader />
          : properties.length === 0 && hasSupabaseConfig
          ? <EmptyWorkspace onSeed={handleSeed} seeding={seeding} onAddProperty={() => setShowAddProperty(true)} showDemo={session?.user?.email === 'demo@stayops.com'} />
          : (
            <>
              {isDemoProperty && (
                <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-amber/30 bg-amber/5 px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Sparkles className="h-4 w-4 shrink-0 text-amber" />
                    <p className="truncate text-sm font-medium text-amber">Sample demo data — explore freely.</p>
                  </div>
                  <Btn variant="secondary" size="sm" onClick={handleClearDemo} disabled={seeding} className="shrink-0">
                    {seeding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    Clear demo data
                  </Btn>
                </div>
              )}
              <div className={page !== 'dashboard' ? 'hidden' : enteringPage === 'dashboard' ? 'page-enter' : undefined}>
                {mountedPages.has('dashboard') && <DashboardPage canCollect={canCollect} canReports={canReports} canBills={canBills} canExpenses={canExpenses}
                  tenants={tenants.filter(tenant => businessProperties.some(p => p.id === tenant.propertyId))}
                  allTenants={tenants}
                  properties={businessProperties}
                  active={page === 'dashboard'}
                  revision={tenants}
                  roomsVersion={roomsVersion}
                  todayRoomRead={todayRoomRead}
                  canManageShort={canDelete}
                  onShortChanged={()=>setRoomsVersion(v=>v+1)}
                  hasRooms={hasRooms}
                  upiId={upiId}
                  onRoomsFor={(id, roomId) => id ? openPropertyRooms(id, roomId) : navigateTo('rooms')}
                  onViewTenant={setViewingTenantId}
                  movedOutThisMonth={movedOutThisMonth}
                  pendingBookings={pendingBookings}
                  onGoToRooms={() => navigateTo('rooms')}
                  onOpenFinanceTab={openFinanceTab}
                  onCheckout={tenant => { setVacateShortcut(null); setVacatingTenant(tenant); }}
                  onEnquiryMatches={canDelete && supportsStayBEnquiries(selectedPropertyId) ? () => {
                    setEnquiryOpenRequest({});
                    navigateTo('tenants');
                  } : undefined}
                  onEditNotice={tenant => { setVacateShortcut({ dueDate: tenant.noticeEndDate }); setVacatingTenant(tenant); }}
                  onConvertBooking={handleConvertBooking}
                  onAddBooking={handleNewBooking}
                  onAddTenant={() => {
                    setEditingTenant(null);
                    setRoomPrefill({ propertyId: selectedPropertyId });
                    navigateTo('tenants');
                  }}
                />}
              </div>
              <div className={page !== 'rooms' ? 'hidden' : enteringPage === 'rooms' ? 'page-enter' : undefined}>
                {mountedPages.has('rooms') && (
                  <RoomsPage canManageSetup={isOwner} canCollect={canCollect} canAdjust={canAdjust}
                    key={selectedPropertyId}
                    selectedPropertyId={selectedPropertyId}
                    properties={businessProperties}
                    active={page === 'rooms'}
                    roomOpenRequest={roomOpenRequest}
                    onRoomRequestHandled={clearRoomOpenRequest}
                    onOccupancyChange={reason => { if (reason === 'transfer' || reason === 'vacate') setRoomsVersion(v => v + 1); Promise.all([loadBusinessTenants().then(setScopeTenants), loadBusinessMoveOuts().then(setScopeMoveOuts), loadBusinessBookings().then(setScopeBookings)]).catch(e => toast.error(e.message)); }}
                    roomsVersion={roomsVersion}
                    onAssignBed={prefill => { setEditingTenant(null); setRoomPrefill(prefill); navigateTo('tenants'); }}
                    onViewTenant={setViewingTenantId}
                    onConvertBooking={handleConvertBooking}
                    onBookingsChange={() => loadBusinessBookings().then(setScopeBookings).catch(() => {})}
                  />
                )}
              </div>
              {page==='bookings' && <Bookings properties={businessProperties} onNew={handleNewBooking} onOpen={handleConvertBooking} onChanged={()=>{setRoomsVersion(v=>v+1);loadBusinessBookings().then(setScopeBookings).catch(e=>toast.error(e.message));}} manager={isOwner||role==='manager'} onMessage={id=>setWhatsappDraft({id})} onEnquiries={supportsStayBEnquiries(selectedPropertyId)?()=>{setEnquiryOpenRequest({});navigateTo('tenants')}:undefined} />}
              <div className={page !== 'tenants' ? 'hidden' : enteringPage === 'tenants' ? 'page-enter' : undefined}>
                {addedTenant && (
                  <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-green/20 bg-green/5 p-3">
                    <p role="status" className="flex-1 text-sm">
                      {addedTenant.name} added to {addedTenant.propertyName ?? 'the selected property'} · Room {addedTenant.roomNumber}, Bed {addedTenant.bedNumber}
                    </p>
                    <Btn onClick={() => {
                      setViewingTenantId(addedTenant.id);
                    }}>Open tenant</Btn>
                    {canResidentAccess&&addedTenant.occupancyId&&supportsStayBEnquiries(addedTenant.propertyId)&&<ResidentInviteButton key={addedTenant.occupancyId} resident={addedTenant}/>}
                    <IconBtn variant="ghost" title="Dismiss confirmation" onClick={() => setAddedTenant(null)}><X className="h-4 w-4" /></IconBtn>
                  </div>
                )}
                <TenantsPage
                  tenants={tenants}
                  properties={businessProperties}
                  selectedPropertyId={selectedPropertyId}
                  editingTenant={editingTenant}
                  saving={saving}
                  roomPrefill={roomPrefill}
                  enquiryOpenRequest={page === 'tenants' ? enquiryOpenRequest : null}
                  onViewTenant={setViewingTenantId}
                  onAddBooking={handleNewBooking}
                  onAddTenant={async t => { await handleAdd(t); setRoomPrefill(null); }}
                  onUpdateTenant={handleUpdate}
                  onCancelEdit={() => { if (editingTenant) setViewingTenantId(editingTenant.id); setEditingTenant(null); setRoomPrefill(null); }}
                  onReadmit={t=>{setEditingTenant(null);setRoomPrefill({propertyId:t.propertyId,prefillName:t.name,prefillPhone:t.phone,previousStayId:t.occupancyId});}}
                  onReturnDeposit={handleReturnDeposit}
                  onForfeitDeposit={handleForfeitDeposit}
                  onAddDayGuest={handleAddDayGuestRecord}
                  onUndoVacate={handleUndoVacate}
                  onShortConfirmed={()=>setRoomsVersion(v=>v+1)}
                  onMonthlyAttached={data=>{if(data.id_linked&&data.id_path)setTenants(cur=>cur.map(t=>t.id===data.tenant_id&&t.occupancyId===data.stay_id?{...t,id_photo_url:data.id_path}:t));}}
                  canRecordMoveIn={canStay&&canCollect&&(isOwner||role==='manager')} canAnnounce={canAnnounce}
                  canReviewCycle={isOwner}
                  onGoodwillChanged={message=>{setRoomsVersion(v=>v+1); toast.success(message);}}
                  onRentCycleApplied={(tenant,day,result)=>{setTenants(cur=>cur.map(t=>t.occupancyId===tenant.occupancyId?{...t,rentDueDay:day}:t));setViewingTenantId(tenant.id);setEditingTenant(null);setRoomsVersion(v=>v+1);toast.success(Number(result?.extra)>0?'Rent date and adjustment receipt saved. Existing rent receipt unchanged.':'Verified rent date saved. Earlier receipts unchanged.');}}
                  canDelete={canDelete}
                />
              </div>
              <div className={page !== 'finance' ? 'hidden' : enteringPage === 'finance' ? 'page-enter' : undefined}>
                {mountedPages.has('finance') && (
                  <>
                    <FinancePage
                      active={page === 'finance'}
                      properties={properties}
                      key={selectedPropertyId}
                      selectedPropertyId={selectedPropertyId}
                      propertyName={activeProperty?.name}
                      organizationId={organizationId}
                      tenants={tenants}
                      rentRevision={roomsVersion}
                      onViewTenant={setViewingTenantId}
                      onPaymentChange={handlePaymentChange}
                      onExtensionChange={()=>{setTenantReload(v=>v+1);setRoomsVersion(v=>v+1);}}
                       onScheduleVacate={(tenant, dueDate) => { setVacateShortcut({ dueDate }); setVacatingTenant(tenant); }}
                       onConfirmVacate={tenant => { setVacateShortcut(null); setVacatingTenant(tenant); }}
                       onCancelVacateNotice={handleCancelVacateNotice}
                      upiId={upiId}
                      openTabRequest={financeOpenRequest}
                      onTabChange={() => setFinanceOpenRequest(null)}
                      canManageBills={role === "owner" || role === "manager"}
                      canDelete={canDelete}
                    />
                    <details ref={financeSettings} className="mt-4 scroll-mt-24 rounded-2xl border border-border bg-white">
                      <summary className="cursor-pointer px-4 py-3.5 text-sm font-medium text-slate2">Settings</summary>
                      <div className="flex flex-col gap-4 border-t border-border p-3 sm:p-4">
                        {organizationId === stayBOrg ? (
                          <Card className="overflow-hidden">
                            <FormHeading kind="property">Payment details</FormHeading>
                            <div className="p-4 text-sm">
                              <p className="font-semibold text-ink">GPay · {payee}</p>
                              <p className="mt-1 tabular-nums text-ink">{number}</p>
                              <p className="mt-2 text-xs text-slate2">Used for both StayB properties. Verify bank credit before recording payment.</p>
                            </div>
                          </Card>
                        ) : <UpiSettings propertyId={selectedPropertyId} upiId={upiId} onSave={handleSaveUpi} />}
                        {isOwner && (
                          <>
                            {organizationId !== stayBOrg && <RazorpaySettings organizationId={organizationId} />}
                            <ListingSettings property={activeProperty} />
                            <TeamSettings organizationId={organizationId} />
                          </>
                        )}
                      </div>
                    </details>
                  </>
                )}
              </div>
            </>
          )
        }
      </main>

      {viewingTenant && (
        <TenantProfile
          tenant={viewingTenant}
          canViewAdmission={(isOwner || role === 'manager'&&canStay) && !!properties.find(p=>p.id===viewingTenant.propertyId && p.organization_id===stayBOrg && !p.is_demo)}
          booking={incoming(pendingBookings,viewingTenant)}
          onMove={canStay?async (t,room,bed)=>{
            await moveTenant(t.id,{stayId:t.occupancyId,fromBedId:t.bedId,propertyId:room.property.id,roomId:room.id,bedId:bed.id});
            setViewingTenantId(null);
            setRoomsVersion(v=>v+1);
            logActivity(t.propertyId,room.property.organization_id,'tenant_moved',t.name+' moved to '+room.property.name+' · '+room.room_number+' · '+bed.bed_number);
            toast.success(t.name+' moved');
            loadBusinessTenants().then(setScopeTenants).catch(()=>toast.error('Move saved. Refresh tenants.'));
          }:undefined}
          properties={properties}
          onClose={() => setViewingTenantId(null)}
          onOpenRent={canCollect?tenant => { setViewingTenantId(null); openFinanceTab('rent', 'check', tenant); }:undefined}
          onEdit={canStay?tenant => {
            setViewingTenantId(null);
            setRoomPrefill(null);
            setEditingTenant(tenant);
            window.scrollTo(0, 0);
            navigateTo('tenants');
          }:undefined}
          onVacate={canStay?tenant => { setViewingTenantId(null); setVacateShortcut(null); setVacatingTenant(tenant); }:undefined}
          onScheduleVacate={canStay?tenant => { setViewingTenantId(null); setVacateShortcut({ dueDate: tenant.noticeEndDate }); setVacatingTenant(tenant); }:undefined}
          onCancelNotice={canStay?handleCancelVacateNotice:undefined}
        />
      )}

      {vacatingTenant && (
        <VacateModal
          tenant={vacatingTenant}
          booking={incoming(pendingBookings,vacatingTenant)}
          saving={vacatingSaving}
          scheduleOnly={Boolean(vacateShortcut)}
          initialDate={vacateShortcut?.dueDate}
          onCancel={() => { if (!vacatingSaving) { setVacatingTenant(null); setVacateShortcut(null); } }}
          onConfirm={async opts => {
            setVacatingSaving(true);
            try {
              await handleVacate(vacatingTenant, { ...opts, scheduleOnly: Boolean(vacateShortcut) });
              setVacatingTenant(null);
              setVacateShortcut(null);
            } finally { setVacatingSaving(false); }
          }}
        />
      )}

      {whatsappDraft && <MessageDialog {...whatsappDraft} close={() => setWhatsappDraft(null)} />}
      <BottomNav active={page} onChange={navigateTo} allowedPages={allowedPages} />
    </div>
  );
}
