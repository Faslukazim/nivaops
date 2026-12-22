import {useState} from 'react';
import {Clock3, ReceiptText, BedDouble, ShieldCheck, ChevronLeft, ChevronRight} from 'lucide-react';

const rules=[
  {title:'Check-in and checkout',Icon:Clock3,text:'Standard check-in is 10 a.m. and checkout is 11 a.m. Arrivals before 6:30 a.m. add one night. Follow your separately agreed timings and charges.'},
  {title:'Charges and meals',Icon:ReceiptText,text:'Availability, final charges and meal arrangements are confirmed with StayB on WhatsApp. Meals are included only when selected and the mess is serving.'},
  {title:'Shared accommodation',Icon:BedDouble,text:'Short stays are in shared rooms. Room and bed arrangements are subject to availability and may need to change during your stay.'},
  {title:'Respect the premises',Icon:ShieldCheck,text:'Smoking, alcohol and illegal activities are prohibited on hostel premises. Management is not responsible for lost personal belongings; please take care of your valuables.'},
];
const button='inline-flex min-h-12 w-full items-center justify-center gap-1 rounded-full bg-[#e8cd3e] px-4 py-3 font-semibold text-[#121914]';

export function ShortStayRulesIntro({onContinue}){
  const [step,setStep]=useState(0);
  const rule=rules[step],Icon=rule.Icon,last=step===rules.length-1;
  return <section className="mt-6 space-y-5" aria-label="Read StayB short-stay rules">
    <div className="flex items-center justify-between text-sm font-medium text-[#d7dac6]"><span>House rules</span><span>Rule {step+1} of {rules.length}</span></div>
    <div className="flex gap-1.5" aria-hidden="true">{rules.map((_,i)=><span key={i} className={'h-1.5 flex-1 rounded-full '+(i<=step?'bg-[#e8cd3e]':'bg-white/15')}/>)}</div>
    <div key={step} className="motion-safe:animate-fade-in flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-white/15 bg-[#151e25] px-5 py-7 text-center" aria-live="polite">
      <div className="mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-[#e8cd3e]/10 text-[#e8cd3e]"><Icon size={31} strokeWidth={1.6} aria-hidden="true"/></div>
      <h2 className="text-xl font-semibold">{rule.title}</h2>
      <p className="mt-3 text-base leading-relaxed text-[#d7dac6]">{rule.text}</p>
    </div>
    <div className="flex gap-3">
      {step>0&&<button type="button" onClick={()=>setStep(n=>Math.max(0,n-1))} className="inline-flex min-h-12 items-center justify-center gap-1 rounded-full border border-white/20 px-4 font-semibold"><ChevronLeft size={18} aria-hidden="true"/>Back</button>}
      <button type="button" className={button} onClick={()=>last?onContinue():setStep(n=>Math.min(rules.length-1,n+1))}>{last?'Continue to short stay':'Next'}<ChevronRight size={18} aria-hidden="true"/></button>
    </div>
  </section>;
}

export function ShortStayRulesReview(){
  return <section className="rounded-2xl border border-white/15 bg-[#151e25] p-4">
    <details>
      <summary className="min-h-11 cursor-pointer text-sm font-medium text-[#e8cd3e]">Review StayB short-stay rules</summary>
      <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[#d7dac6]">{rules.map(rule=><li key={rule.title}>{rule.text}</li>)}</ol>
    </details>
    <label className="mt-2 flex items-start gap-3 border-t border-white/15 pt-3 text-sm"><input className="mt-1 h-4 w-4 shrink-0" name="rules" type="checkbox" required/><span>I have read and agree to the StayB short-stay rules.</span></label>
  </section>;
}

export function ShortStayUploadProgress({admission=false}){
  return <div className="fixed inset-0 z-50 grid place-items-center bg-[#121914]/90 px-6" role="status" aria-live="polite">
    <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#151e25] p-6 text-center shadow-xl">
      <div aria-hidden="true" className="mx-auto h-9 w-9 rounded-full border-[3px] border-[#e8cd3e]/25 border-t-[#e8cd3e] motion-safe:animate-spin"/>
      <p className="mt-4 text-lg font-semibold">{admission?'Submitting your admission…':'Saving your short-stay request…'}</p>
      <p className="mt-2 text-sm text-[#d7dac6]">Uploading your ID. Please keep this page open until the submission is complete.</p>
    </div>
  </div>;
}