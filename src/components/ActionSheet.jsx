import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';

export default function ActionSheet({ title, subtitle, open, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const dialog = ref.current;
    dialog.showModal();
    const prior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      if (dialog.open) dialog.close();
      document.body.style.overflow = prior;
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="action-sheet fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none overflow-y-auto rounded-t-2xl border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40 sm:inset-0 sm:m-auto sm:w-80 sm:rounded-2xl">
      <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto mb-2 h-1 w-8 rounded-full bg-border sm:hidden" aria-hidden="true" />
        <header className="flex items-start justify-between gap-2 px-3 pb-3 pt-1"><div className="min-w-0"><h2 className="break-words text-base font-semibold">{title}</h2>{subtitle && <p className="mt-1 text-xs text-slate2">{subtitle}</p>}</div><button type="button" aria-label="Close menu" onClick={onClose} className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-slate2 hover:bg-mist"><X className="h-5 w-5"/></button></header>
        <div className="divide-y divide-border">{children}</div>
        <button type="button" className="mt-3 min-h-11 w-full rounded-xl bg-mist text-sm font-semibold text-ink" onClick={onClose}>Cancel</button>
      </div>
    </dialog>, document.body);
}
