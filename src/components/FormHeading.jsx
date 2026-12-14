import { BedDouble, CalendarDays, House, IdCard, ReceiptText, UserRound, Wallet } from 'lucide-react';

const kinds = {
  person: [UserRound, 'bg-tint/10 text-tint'],
  room: [BedDouble, 'bg-booked/10 text-info'],
  property: [House, 'bg-booked/10 text-info'],
  rent: [Wallet, 'bg-due/15 text-due-ink'],
  bill: [CalendarDays, 'bg-booked/10 text-info'],
  identity: [IdCard, 'bg-tint/10 text-tint'],
  receipt: [ReceiptText, 'bg-tint/10 text-tint'],
};

export function FormHeading({ kind, children, action, compact = false }) {
  const [Icon, color] = kinds[kind];
  const Heading = compact ? 'h3' : 'h2';
  return (
    <div className={compact ? 'flex items-center gap-2.5' : 'today-deck flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5'}>
      <Heading className={`flex min-w-0 items-center gap-2.5 font-display font-bold leading-tight tracking-tight text-ink ${compact ? 'text-[17px]' : 'text-[22px]'}`}>
        <span className={`grid shrink-0 place-items-center rounded-xl ${compact ? 'h-8 w-8' : 'h-10 w-10'} ${color}`}>
          <Icon size={compact ? 17 : 21} aria-hidden="true" />
        </span>
        <span className="min-w-0 break-words">{children}</span>
      </Heading>
      {action}
    </div>
  );
}

export function FormSection({ kind, title, children }) {
  return (
    <section className="min-w-0 space-y-4 rounded-[18px] bg-white p-4 shadow-card sm:p-5">
      <FormHeading kind={kind} compact>{title}</FormHeading>
      {children}
    </section>
  );
}
