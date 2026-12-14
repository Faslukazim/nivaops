import { ChevronRight } from 'lucide-react';

export default function MenuAction({ icon: Icon, danger = false, children, ...props }) {
  return (
    <button type="button" {...props}
      className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-tint ${danger ? 'text-coral hover:bg-coral/5' : 'text-ink hover:bg-mist aria-[current=page]:bg-tint/10 aria-pressed:bg-tint/10'}`}>
      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-[10px] ${danger ? 'bg-coral/[0.07]' : 'bg-tint/[0.08] text-tint'}`}>
        <Icon size={17} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 break-words">{children}</span>
      {!danger && <ChevronRight size={15} className="shrink-0 text-slate2/60" aria-hidden="true" />}
    </button>
  );
}
