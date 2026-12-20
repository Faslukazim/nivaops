import {useEffect,useState} from 'react';
import {supabase} from './lib/supabase';

export const linkedRentDraft=(search=window.location.search)=>{
  const id=new URLSearchParams(search).get('rent-draft');
  return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id??'')?id:null;
};
const money=value=>'₹'+Number(value).toLocaleString('en-IN',{maximumFractionDigits:2});
const labels={
  unavailable:'This receipt link is unavailable, or your account can’t record rent here.',
  expired:'This preview expired. Ask the StayB bot for a fresh one.',
  changed:'The stay or rent bill changed. Nothing was saved. Check Finance → Collections.',
  possible_duplicate:'A matching cash instalment is already recorded for this date. Check Collections before adding another.',
};
const errors={
  P4101:'This bill is already paid. No new receipt was added.',
  P4102:'That reference is already recorded. Check the transfer and existing receipt before adding it again.',
};

export default function RentDraftPage({id}) {
  const [report,setReport]=useState(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let current=true;
    supabase.rpc('review_whatsapp_rent',{p_draft:id,p_save:false}).then(({data,error:e})=>{
      if(!current)return;
      if(e){setError('Couldn’t load the preview. Nothing was recorded.');return;}
      setReport(data);
    },()=>{if(current)setError('Couldn’t load the preview. Nothing was recorded.');});
    return ()=>{current=false;};
  },[id]);
  async function save(){
    if(saving||report?.state!=='pending')return;
    setSaving(true);
    setError('');
    try{
      const {data,error:e}=await supabase.rpc('review_whatsapp_rent',{p_draft:id,p_save:true});
      if(e)throw e;
      setReport(data);
    }catch(e){setError(errors[e?.code]||'Couldn’t verify the save. Check Collections or reload this same link before recording it again.');}
    finally{setSaving(false);}
  }
  const details=report&&['pending','saved'].includes(report.state);
  const month=details?new Date(report.month+'-01T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'}):'';
  const day=details?new Date(report.date+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}):'';
  return <main className="mx-auto max-w-md p-5 text-ink">
    <h1 className="font-display text-2xl font-bold">{report?.state==='saved'?'Rent receipt recorded':'Review rent receipt'}</h1>
    {!report&&!error&&<p role="status" className="mt-3">Loading preview…</p>}
    {error&&<p role="alert" className="mt-3 text-coral">{error}</p>}
    {report&&!details&&<p role="alert" className="mt-3">{labels[report.state]??labels.unavailable}</p>}
    {details&&<section className="mt-4 rounded-xl border border-border bg-white p-4">
      <h2 className="text-base font-semibold">{report.resident}</h2>
      <p className="mb-4 text-sm text-slate2">{report.property} · {report.room}/{report.bed}</p>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt>Rent bill</dt><dd className="text-right">{month}</dd>
        <dt>Received</dt><dd className="text-right font-semibold">{money(report.amount)}</dd>
        <dt>Receipt date</dt><dd className="text-right">{day}</dd>
        <dt>Payment method</dt><dd className="text-right">{report.method}</dd>
        {report.reference&&<><dt>Reference</dt><dd className="break-all text-right">{report.reference}</dd></>}
        <dt>{report.state==='saved'?'Balance after receipt':'Balance after saving'}</dt><dd className="text-right">{money(report.remaining)}</dd>
      </dl>
      {report.state==='pending'&&<>
        <p className="mt-4 text-sm text-slate2">Confirm only if you’ve received this payment. This does not charge the tenant or send a message.</p>
        <button type="button" className="mt-4 min-h-11 w-full rounded-xl bg-ink px-4 text-sm font-semibold text-white disabled:opacity-50" disabled={saving} onClick={save}>
          {saving?'Saving…':'Record rent receipt'}
        </button>
      </>}
    </section>}
    <a href="/" className="mt-5 inline-block min-h-11 text-sm font-semibold underline">Back to NivaOps</a>
  </main>;
}
