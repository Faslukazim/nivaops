import {useState} from 'react';
import {Clock3, ReceiptText, BedDouble, ShieldCheck, ChevronLeft, ChevronRight} from 'lucide-react';

const rules=[
  {title:'Check-in and checkout',Icon:Clock3,text:'Check-in starts at 10 a.m. Checkout is by 11 a.m. If you need to arrive earlier or leave later, please discuss and confirm the timing with StayB in advance. Additional charges may apply.'},
  {title:'Charges and meals',Icon:ReceiptText,text:'Availability, final charges and meal arrangements are confirmed with StayB on WhatsApp. Meals are included only when selected and the mess is serving.'},
  {title:'Shared accommodation',Icon:BedDouble,text:'Short stays are in shared rooms. Room and bed arrangements are subject to availability and may need to change during your stay.'},
  {title:'Respect the premises',Icon:ShieldCheck,text:'Smoking, alcohol and illegal activities are prohibited on hostel premises. Management is not responsible for lost personal belongings; please take care of your valuables.'},
];
const button='inline-flex min-h-12 w-full items-center justify-center gap-1 rounded-full bg-[#e8cd3e] px-4 py-3 font-semibold text-[#121914]';

export function StayRulesIntro({onContinue,ruleList=rules,continueLabel='Continue to short stay'}){
  const [step,setStep]=useState(0);
  const rule=ruleList[step],Icon=rule.Icon,last=step===ruleList.length-1;
  return <section className="mt-6 space-y-5" aria-label={ruleList===rules?"Read StayB short-stay rules":"Read StayB monthly house rules"}>
    <style>{`
      @keyframes stayb-card-in {from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
      @keyframes stayb-icon-in {from{opacity:0;transform:scale(.94)}to{opacity:1;transform:scale(1)}}
      @keyframes stayb-text-in {from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
      @media (prefers-reduced-motion:no-preference){
        .stayb-rule-card{animation:stayb-card-in 330ms cubic-bezier(.2,.7,.2,1) both}
        .stayb-rule-icon{animation:stayb-icon-in 430ms cubic-bezier(.2,.7,.2,1) 80ms both}
        .stayb-rule-text{animation:stayb-text-in 300ms ease-out 140ms both}
        .stayb-rule-progress{transition:background-color 240ms ease,box-shadow 240ms ease}
      }
    `}</style>
    <p className="text-sm leading-relaxed text-[#d7dac6]">A few things to know before you settle in.</p>
    <div className="flex items-center justify-between text-sm font-medium text-[#d7dac6]"><span>House rules</span><span>Rule {step+1} of {ruleList.length}</span></div>
    <div className="flex gap-1.5" aria-hidden="true">{ruleList.map((_,i)=><span key={i} className={'stayb-rule-progress h-1.5 flex-1 rounded-full '+(i===step?'bg-[#e8cd3e]':i<step?'bg-[#e8cd3e]/70':'bg-white/15')}/>)}</div>
    <div key={step} className="stayb-rule-card flex min-h-[270px] flex-col items-center justify-center rounded-2xl border border-white/15 bg-[#18211f] px-5 py-7 text-center" aria-live="polite" aria-atomic="true">
      <div className="stayb-rule-icon mb-5 grid h-20 w-20 place-items-center rounded-2xl bg-[#e8cd3e]/10 text-[#e8cd3e]"><Icon size={44} strokeWidth={1.6} aria-hidden="true"/></div>
      <div className="stayb-rule-text"><h2 className="text-xl font-semibold">{rule.title}</h2>
      <p className="mt-3 text-base leading-relaxed text-[#d7dac6]">{rule.text}</p></div>
    </div>
    <div className="flex gap-3">
      {step>0&&<button type="button" onClick={()=>setStep(n=>Math.max(0,n-1))} className="inline-flex min-h-12 items-center justify-center gap-1 rounded-full border border-white/20 px-4 font-semibold"><ChevronLeft size={18} aria-hidden="true"/>Back</button>}
      <button type="button" className={button} onClick={()=>last?onContinue():setStep(n=>Math.min(ruleList.length-1,n+1))}>{last?continueLabel:'Next'}<ChevronRight size={18} aria-hidden="true"/></button>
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