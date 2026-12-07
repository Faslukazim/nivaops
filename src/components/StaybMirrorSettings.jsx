import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';

export default function StaybMirrorSettings() {
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState(null);
  async function sync() {
    if (busy) return;
    setResult(null);
    setBusy(true);
    try {
      const {data,error} = await supabase.auth.getSession();
      if (error || !data.session?.access_token) throw Error('Sign in to NivaOps first.');
      const res = await fetch('/api/integrations/stayb-mirror',{method:'POST',
        headers:{ Authorization:'Bearer '+data.session.access_token }});
      const out = await res.json();
      if (!res.ok || !out.syncedAt) throw Error(out.error ?? 'Refresh could not be confirmed.');
      const time = new Intl.DateTimeFormat('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date(out.syncedAt));
      setResult({text:'Google Sheets refreshed at '+time+' IST.',success:true});
    } catch (err) {
      setResult({text:err instanceof SyntaxError ? 'Could not reach the mirror. Try again later.' : err.message,success:false});
    } finally { setBusy(false); }
  }
  return <section className="rounded-xl border border-border p-4" aria-label="Google Sheets mirror">
    <h3 className="text-sm font-semibold text-ink">Google Sheets mirror</h3>
    <p className="mt-1 text-xs text-slate2">Refresh the StayB workbook now. No changes are written back to NivaOps.</p>
    <button type="button" disabled={busy} onClick={sync}
      className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-ink px-4 text-sm font-semibold text-white disabled:opacity-60">
      <RefreshCw size={16} aria-hidden="true" className={busy ? 'animate-spin' : ''} />
      {busy ? 'Syncing…' : 'Sync now'}
    </button>
    {result && <p role={result.success ? 'status' : 'alert'} className={'mt-2 text-xs '+(result.success?'text-leaf':'text-coral')}>{result.text}</p>}
  </section>;
}
