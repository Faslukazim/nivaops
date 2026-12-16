import { hasSupabaseConfig, supabase } from '../lib/supabase';

// ─── Categories ──────────────────────────────────────────────────────────────

export const EXPENSE_CATEGORIES = [
  { id: 'building_rent', label: 'Building Rent' },
  { id: 'food', label: 'Food & Groceries' },
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'salary', label: 'Staff & Salary' },
  { id: 'electricity', label: 'Electricity' },
  { id: 'internet', label: 'Internet' },
  { id: 'cleaning', label: 'Cleaning' },
  { id: 'maintenance', label: 'Maintenance & Repairs' },
  { id: 'water', label: 'Water' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'office_software', label: 'Office & Software' },
  { id: 'misc', label: 'Other' },
  { id: 'loan_emi', label: 'Loan & EMI' },
  { id: 'deposit_refund', label: 'Deposit Refund' },
  { id: 'asset_purchase', label: 'Asset Purchase' },
  { id: 'owner_withdrawal', label: 'Owner Withdrawal' },
];

// ─── LocalStorage helpers ─────────────────────────────────────────────────────

const EXP_KEY = 'stayops_expenses';

function readLocal(key) {
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
}
function writeLocal(key, data) {
  localStorage.setItem(key, JSON.stringify(data));
}

// ─── Expenses ─────────────────────────────────────────────────────────────────

export async function fetchExpenses(propertyId, yearMonth) {
  if (!hasSupabaseConfig) {
    return readLocal(EXP_KEY).filter(e =>
      (!propertyId || e.propertyId === propertyId) &&
      (!yearMonth || (e.expenseDate || '').startsWith(yearMonth))
    );
  }
  const q = supabase
    .from('expenses')
    .select('*')
    .is('reversed_at',null)
    .order('expense_date', { ascending: false });
  if (propertyId) q.eq('property_id', propertyId);
  if (yearMonth) {
    const [y, m] = yearMonth.split('-').map(Number);
    const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    q.gte('expense_date', `${yearMonth}-01`).lt('expense_date', end);
  }
  const { data, error } = await q;
  if (error) throw error;
  return data.map(toUiExpense);
}

function toUiExpense(r) {
  return {
    id: r.id,
    propertyId: r.property_id,
    category: r.category,
    shared: r.is_shared === true,
    refundStay:r.refund_stay, method:r.payment_method, reference:r.payment_reference,
    scheduled: r.is_scheduled_payment === true,
    amount: Number(r.amount),
    description: r.description ?? '',
    expenseDate: r.expense_date,
  };
}

export async function fetchCommonExpenses(organizationId, yearMonth) {
  if (!organizationId || !hasSupabaseConfig) return [];
  const q = supabase.from('expenses').select('*').eq('organization_id', organizationId).eq('is_shared', true).is('property_id', null);
  if (yearMonth) {
    const [y, m] = yearMonth.split('-').map(Number);
    q.gte('expense_date', yearMonth + '-01').lt('expense_date', new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10));
  }
  const { data, error } = await q;
  if (error) throw error;
  return data.map(toUiExpense);
}

export async function addExpense(propertyId, expense) {
  if (!hasSupabaseConfig) {
    const item = { ...expense, id: crypto.randomUUID(), propertyId, shared: Boolean(expense.shared) };
    writeLocal(EXP_KEY, [item, ...readLocal(EXP_KEY)]);
    return item;
  }
  const { data, error } = await supabase
    .from('expenses')
    .insert({
      property_id: propertyId || null,
      category: expense.category,
      amount: expense.amount,
      description: expense.description || null,
      expense_date: expense.expenseDate,
      refund_stay: expense.refundStay || null, payment_method:expense.receipt?.method || null, payment_reference:expense.receipt?.reference || null,
      is_shared: Boolean(expense.shared),
    })
    .select()
    .single();
  if (error) throw error;
  return toUiExpense(data);
}

export async function updateExpense(id, propertyId, expense) {
  const patch = { propertyId, category: expense.category, amount: expense.amount, description: expense.description, expenseDate: expense.expenseDate, shared: Boolean(expense.shared) };
  if (!hasSupabaseConfig) {
    const rows = readLocal(EXP_KEY);
    const existing = rows.find(e => e.id === id);
    if (!existing || existing.scheduled) throw new Error('This expense cannot be edited here.');
    const item = { ...existing, ...patch };
    writeLocal(EXP_KEY, rows.map(e => e.id === id ? item : e));
    return item;
  }
  const { data, error } = await supabase.from('expenses').update({
    property_id: propertyId, category: patch.category, amount: patch.amount,
    description: patch.description || null, expense_date: patch.expenseDate, is_shared: patch.shared,
  }).eq('id', id).eq('is_scheduled_payment', false).select().single();
  if (error) throw error;
  return toUiExpense(data);
}

export async function deleteExpense(id) {
  if (!hasSupabaseConfig) {
    writeLocal(EXP_KEY, readLocal(EXP_KEY).filter(e => e.id !== id));
    return;
  }
  const { error } = await supabase.from('expenses').delete().eq('id', id);
  if (error) throw error;
}

// ─── Sync reads for Dashboard ─────────────────────────────────────────────────
// Read from localStorage without async — used for Dashboard quick summaries.

export function readExpensesSync(propertyId, yearMonth) {
  return readLocal(EXP_KEY).filter(e =>
    (!propertyId || e.propertyId === propertyId) &&
    (!yearMonth || (e.expenseDate || '').startsWith(yearMonth))
  );
}

export async function pendingRefunds(propertyId) {
  const {data,error}=await supabase.from('occupancies')
    .select('id,deposit_amount,end_date,tenant:tenants(name),room:rooms(room_number),bed:beds(bed_number)')
    .eq('property_id',propertyId).eq('status','ended').eq('deposit_status','held').gt('deposit_amount',0);
  if(error)throw error;
  return data;
}
export async function reverseRefund(id,reason) {
  const {error}=await supabase.from('expenses').update({reversal_reason:reason})
    .eq('id',id).not('refund_stay','is',null).is('reversed_at',null).select('id').single();
  if(error)throw error;
}
