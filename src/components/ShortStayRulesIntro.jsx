import {useState} from 'react';
import {Clock3, ReceiptText, BedDouble, ShieldCheck, ChevronLeft, ChevronRight} from 'lucide-react';

const rules=[
  {title:'Check-in and checkout',Icon:Clock3,text:'Standard check-in is 10 a.m. and checkout is 11 a.m. Arrivals before 6:30 a.m. add one night. Follow your separately agreed timings and charges.'},
  {title:'Charges and meals',Icon:ReceiptText,text:'Availability, final charges and meal arrangements are confirmed with StayB on WhatsApp. Meals are included only when selected and the mess is serving.'},
  {title:'Shared accommodation',Icon:BedDouble,text:'Short stays are in shared rooms. Room and bed arrangements are subject to availability and may need to change during your stay.'},
  {title:'Respect the premises',Icon:ShieldCheck,text:'Smoking, alcohol and illegal activities are prohibited on hostel premises. Management is not responsible for lost personal belongings; please take care of your valuables.'},
];
const button='inline-flex min-h-12 w-full items-center justify-center gap-1 rounded-full bg-[#e8cd3e] px-4 py-3 font-semibold text-[#121914]';

export function StayRulesIntro({onContinue,ruleList=rules,continueLabel='Continue to short stay'}){
  const [step,setStep]=useState(0);
  const rule=ruleList[step],Icon=rule.Icon,last=step===ruleList.length-1;
  const monthly=ruleList!==rules;
  return <section className="mt-4 space-y-5" aria-label={monthly?'StayB monthly admission guide':'StayB short-stay guide'}>
    <style>{`
      @keyframes stayb-minimal-rule-in {from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
      @media (prefers-reduced-motion:no-preference){
        .stayb-minimal-rule{animation:stayb-minimal-rule-in 220ms ease-out both}
        .stayb-minimal-progress{transition:width 220ms ease-out}
      }
    `}</style>
    <p className="text-sm leading-relaxed text-[#d7dac6]">A few things to know before you settle in.</p>
    <div>
      <div className="flex items-center justify-between text-xs font-medium text-[#d7dac6]"><span>House rules</span><span>{step+1} / {ruleList.length}</span></div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label="House rules" aria-valuemin={0} aria-valuemax={ruleList.length} aria-valuenow={step+1}>
        <div className="stayb-minimal-progress h-full rounded-full bg-[#e8cd3e]" style={{width:`${(step+1)/ruleList.length*100}%`}}/>
      </div>
    </div>
    <div className="flex min-h-[228px] flex-col justify-center rounded-2xl border border-white/10 px-5 py-6 sm:min-h-[244px]" aria-live="polite" aria-atomic="true">
      <div key={step} className="stayb-minimal-rule">
        <Icon size={48} strokeWidth={1.5} className="mb-4 text-[#e8cd3e]" aria-hidden="true"/>
        <h2 className="text-2xl font-semibold leading-tight tracking-tight">{rule.title}</h2>
        <p className="mt-3 text-base leading-relaxed text-[#d7dac6]">{rule.text}</p>
      </div>
    </div>
    <div className="flex gap-3">
      {step>0&&<button type="button" onClick={()=>setStep(n=>Math.max(0,n-1))} className="inline-flex min-h-12 shrink-0 items-center justify-center gap-1 rounded-full border border-white/20 px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e8cd3e]"><ChevronLeft size={18} aria-hidden="true"/>Back</button>}
      <button type="button" className={button+' focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e8cd3e]'} onClick={()=>last?onContinue():setStep(n=>Math.min(ruleList.length-1,n+1))}>{last?continueLabel:'Next'}<ChevronRight size={18} aria-hidden="true"/></button>
    </div>
  </section>;
}

export function ShortStayRulesIntro({onContinue}){return <StayRulesIntro onContinue={onContinue}/>}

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