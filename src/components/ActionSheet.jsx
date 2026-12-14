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
      className="action-sheet [scrollbar-gutter:auto] fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none overflow-y-auto rounded-t-[24px] border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40 sm:inset-0 sm:m-auto sm:w-96 sm:rounded-[22px]">
      <div className="pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <header className="today-deck p-4">
          <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-ink/15 sm:hidden" aria-hidden="true" />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words font-display text-[22px] font-bold leading-tight tracking-tight">{title}</h2>
              {subtitle && <p className="mt-1 break-words text-[13px] text-slate2">{subtitle}</p>}
            </div>
            <button type="button" aria-label="Close menu" onClick={onClose} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-slate2 shadow-card hover:text-ink"><X size={18} /></button>
          </div>
        </header>
        <div className="space-y-1 p-3">{children}</div>
        <div className="px-4"><button type="button" className="min-h-11 w-full rounded-xl bg-mist text-sm font-semibold text-ink hover:bg-ink/5" onClick={onClose}>Cancel</button></div>
      </div>
    </dialog>, document.body);
}
