export const ACCESS_LABELS = {
  stays: 'Bookings, room assignment and stay management',
  collections: 'Rent collection and receipt history',
  expenses: 'Expenses and deposit refunds',
  income: 'Other income',
  bills: 'Scheduled bills and payments',
  reports: 'Cash flow and profit & loss',
  adjust: 'Correct and reverse permitted financial records',
  audit: 'Financial audit and activity history',
  meals: 'Meal plans and kitchen access',
  resident_access: 'Issue and revoke resident portal access',
  communications: 'Manage announcement drafts and audiences',
};
export const MANAGER_ONLY_ACCESS = ['meals','resident_access','communications'];
const FINANCE_PAGES = ['collections','expenses','income','bills','reports','audit'];
export function hasWorkspaceRight(role, rights, right) { return role==='owner'||Array.isArray(rights)&&rights.includes(right); }
export function workspacePages(role, rights=[]) {
  if (role==='owner') return ['dashboard','rooms','bookings','tenants','finance'];
  const pages=[];
  if (rights.includes('stays')) pages.push('dashboard','rooms','bookings','tenants');
  if (FINANCE_PAGES.some(right=>rights.includes(right))) pages.push('finance');
  return pages;
}
export function accessPreset(role) { return role==='manager'?['stays','collections']:['stays']; }
export function chooseWorkspace(organizations, preferred) {
  return organizations.find(o=>o.approved&&o.organizationId===preferred)
    ?? organizations.find(o=>o.approved&&/^stayb(?: hostels)?$/i.test(o.name?.trim()))
    ?? organizations.find(o=>o.approved) ?? organizations[0];
}
