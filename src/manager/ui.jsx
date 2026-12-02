import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Loader2, X } from 'lucide-react';
import { Btn, Card, IconBtn, StatusBadge } from '../components/ui';

export const inputClass = 'min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3 py-2 text-base text-ink focus:ring-2 focus:ring-green/30';

export function PageTitle({ title, action }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
      {action}
    </div>
  );
}

export function Notice({ children, error = false }) {
  return (
    <p role={error ? 'alert' : undefined} className={`rounded-xl border p-3 text-sm ${error ? 'border-coral/20 bg-coral/5 text-coral' : 'border-border bg-mist text-slate2'}`}>
      {children}
    </p>
  );
}

export function Loading({ label = 'Loading' }) {
  return <div role="status" aria-label={label} className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-slate2" aria-hidden="true" /></div>;
}

export function RowList({ label, children, empty }) {
  return (
    <Card className="overflow-hidden">
      {children?.length ? <ul aria-label={label} className="divide-y divide-border">{children}</ul>
        : <p className="px-4 py-5 text-sm text-slate2">{empty}</p>}
    </Card>
  );
}

export function ActionRow({ title, detail, status, onClick }) {
  const Row = onClick ? 'button' : 'div';
  return (
    <li>
      <Row type={onClick ? 'button' : undefined} onClick={onClick} className={`flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left ${onClick ? 'hover:bg-mist focus-visible:-outline-offset-2 focus-visible:outline-green' : ''}`}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-ink">{title}</span>
          {detail && <span className="mt-0.5 block break-words text-xs text-slate2">{detail}</span>}
        </span>
        {status}
        {onClick && <ChevronRight className="h-4 w-4 shrink-0 text-slate2" aria-hidden="true" />}
      </Row>
    </li>
  );
}

export function ManagerStatus({ label }) {
  const style = { Paid: 'paid', Overdue: 'overdue', 'Due today': 'pending', 'Due soon': 'pending', Reserved: 'pending', Available: 'free', Occupied: 'occupied' };
  return <StatusBadge status={style[label] ?? 'vacant'} label={label} />;
}

export function Field({ label, name, type = 'text', options, defaultValue = '', value, required = true, ...input }) {
  const id = useId();
  const binding = value === undefined ? { defaultValue } : { value };
  return (
    <div className="min-w-0 space-y-1.5 text-sm font-medium text-ink">
      <label htmlFor={id} className="block">{label}</label>
      {options ? (
        <select id={id} name={name} {...binding} required={required} className={inputClass} {...input}>
          {options.map(option => {
            const item = typeof option === 'string' ? { value: option, label: option } : option;
            return <option key={item.value} value={item.value} disabled={item.disabled}>{item.label}</option>;
          })}
        </select>
      ) : type === 'textarea' ? (
        <textarea id={id} name={name} {...binding} required={required} className={inputClass} {...input} />
      ) : (
        <input id={id} name={name} type={type} {...binding} required={required} className={inputClass} {...input} />
      )}
    </div>
  );
}

export function AmountField({ name = 'amount', label = 'Amount (₹)', ...input }) {
  return <Field label={label} name={name} type="number" inputMode="decimal" min="0" step="0.01" {...input} />;
}

export function ReceiptFields({ today, dateName = 'received_on', label = 'Date verified', referenceLabel = 'Bank or cash reference' }) {
  return (
    <>
      <Field label={label} name={dateName} type="date" defaultValue={today} max={today} />
      <Field label="Method" name="method" defaultValue="upi" options={[
        { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' }, { value: 'cash', label: 'Cash' },
        { value: 'card', label: 'Card' }, { value: 'other', label: 'Other' },
      ]} />
      <Field label={referenceLabel} name="reference" maxLength={160} />
    </>
  );
}

export function ActionSheet({ title, subtitle, onClose, children, onSave, submitLabel = 'Save' }) {
  const dialog = useRef(null);
  const saving = useRef(false);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  function dismiss() {
    if (!saving.current) onClose();
  }

  async function submit(event) {
    event.preventDefault();
    if (saving.current) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave(values);
    } catch (err) {
      setError(err.message || 'Could not save. Try again.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return createPortal(
    <dialog ref={dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); dismiss(); }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40 sm:inset-0 sm:m-auto sm:max-w-lg sm:rounded-2xl">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border bg-white px-4 py-3">
        <div className="min-w-0">
          <h2 id={titleId} className="break-words text-lg font-semibold">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-slate2">{subtitle}</p>}
        </div>
        <IconBtn onClick={dismiss} disabled={busy} aria-label="Close" className="min-h-11 min-w-11 shrink-0">
          <X className="h-5 w-5" aria-hidden="true" />
        </IconBtn>
      </header>
      {onSave ? (
        <form onSubmit={submit}>
          <fieldset disabled={busy} className="grid min-w-0 gap-3 p-4">
            {children}
            {error && <Notice error>{error}</Notice>}
          </fieldset>
          <div className="flex gap-2 border-t border-border bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <Btn variant="secondary" className="min-h-11 flex-1" disabled={busy} onClick={dismiss}>Cancel</Btn>
            <Btn type="submit" variant="primary" className="min-h-11 flex-[2] disabled:opacity-50" disabled={busy}>
              {busy ? 'Saving…' : submitLabel}
            </Btn>
          </div>
        </form>
      ) : (
        <div className="space-y-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
      )}
    </dialog>,
    document.body,
  );
}
