import {supabase} from '../lib/supabase';
export function askReason(action) {
  const reason=window.prompt(action+' — enter a reason for the audit history')?.trim();
  if (!reason) throw new Error('No change saved. A reason is required.');
  if (reason.length>500) throw new Error('Use a reason of 500 characters or less.');
  return reason;
}
export async function reverseEntry(company,source,entry,action) {
  const explanation=askReason(action);
  const {error}=await supabase.rpc('reverse_entry',{company,source,entry,explanation});
  if(error)throw error;
}
