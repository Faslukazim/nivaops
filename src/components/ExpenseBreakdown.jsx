import { ChevronDown } from 'lucide-react';
import { EXPENSE_CATEGORIES } from '../services/financeService';
import { fmt } from './ui';

export default function ExpenseBreakdown({ expenses, properties = [], onEdit }) {
  const labels = new Map(EXPENSE_CATEGORIES.map(c => [c.id, c.label]));
  labels.set('goodwill_rent_refund','Goodwill rent refund · Rent reduction');
  const names = new Map(properties.map(p => [p.id, p.name]));
  const groups = new Map();
  for (const expense of expenses) {
    const category = expense.category || 'uncategorized';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(expense);
  }
  const categories = [...groups.entries()].map(([id, entries]) => ({
    id, entries, label: labels.get(id) ?? id,
    total: entries.reduce((sum, e) => sum + Number(e.amount || 0), 0),
  })).sort((a, b) => b.total - a.total);
  if (!categories.length) return <p className="px-4 py-4 text-sm text-slate2">No expenses recorded for this period.</p>;
  return <div className="divide-y divide-border">{categories.map(category => (
    <details key={category.id} className="group">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-mist [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{category.label}</span><span className="block text-xs text-slate2">{category.entries.length} {category.entries.length === 1 ? 'transaction' : 'transactions'}</span></span>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-coral">{fmt(category.total, 2)}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate2 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="divide-y divide-border border-t border-border bg-mist/50">
        {[...category.entries].sort((a, b) => String(b.expenseDate).localeCompare(String(a.expenseDate))).map(exp => (
          <div key={exp.id} className="flex items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium text-ink">{exp.description?.trim() || 'No description recorded'}</p>
              <p className="mt-0.5 text-xs text-slate2">{[exp.expenseDate, exp.opening && `For ${exp.opening}`, exp.shared ? 'Common' : names.get(exp.propertyId)].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="shrink-0 text-right"><span className="text-sm font-semibold tabular-nums text-ink">{fmt(exp.amount, 2)}</span>{onEdit && !exp.scheduled && exp.category!=='goodwill_rent_refund' && <button type="button" className="block min-h-11 w-full text-xs font-semibold text-green-hover" onClick={() => onEdit(exp)}>Edit</button>}</div>
          </div>
        ))}
      </div>
    </details>
  ))}</div>;
}
