import {useState} from 'react';
import {Clock3, ReceiptText, BedDouble, ShieldCheck, ChevronLeft, ChevronRight} from 'lucide-react';

const rules=[
  {title:'Check-in and checkout',Icon:Clock3,text:'Standard check-in is 10 a.m. and checkout is 11 a.m. Arrivals before 6:30 a.m. add one night. Follow your separately agreed timings and charges.'},
  {title:'Charges and meals',Icon:ReceiptText,text:'Availability, final charges and meal arrangements are confirmed with StayB on WhatsApp. Meals are included only when selected and the mess is serving.'},
  {title:'Shared accommodation',Icon:BedDouble,text:'Short stays are in shared rooms. Room and bed arrangements are subject to availability and may need to change during your stay.'},
  {title:'Respect the premises',Icon:ShieldCheck,text:'Smoking, alcohol and illegal activities are prohibited on hostel premises. Management is not responsible for lost personal belongings; please take care of your valuables.'},
];
const button='inline-flex min-h-12 w-full items-center justify-center gap-1 rounded-full bg-[#e8cd3e] px-4 py-3 font-semibold text-[#121914]';

// Each rule keeps its full policy text; the visual cue makes its key idea easier to recall.
const visualCues={
  'Notice before moving out':{stat:'14 days',caption:'Minimum notice',tone:'#e8cd3e'},
  'Mess holidays':{stat:'2nd weekend',caption:'Saturday & Sunday',tone:'#c4c995'},
  'Respect the premises':{stat:'Respect',caption:'Our shared space',tone:'#f0c5a1'},
  'Look after your belongings':{stat:'Keep safe',caption:'Personal valuables',tone:'#b6cdc7'},
  'Pay on time':{stat:'Due date',caption:'Rent & other charges',tone:'#e8cd3e'},
  'Deposit and refunds':{stat:'Know the terms',caption:'Deposit & refund policy',tone:'#b6cdc7'},
  'Check-in and checkout':{stat:'10 am / 11 am',caption:'Check-in / checkout',tone:'#e8cd3e'},
  'Charges and meals':{stat:'Confirm first',caption:'Price, meals & availability',tone:'#c4c995'},
  'Shared accommodation':{stat:'Shared rooms',caption:'Flexible bed arrangements',tone:'#b6cdc7'},
};

export function StayRulesIntro({onContinue,ruleList=rules,continueLabel='Continue to short stay'}){
  const [step,setStep]=useState(0);
  const rule=ruleList[step],Icon=rule.Icon,last=step===ruleList.length-1;
  const monthly=ruleList!==rules;
  const cue=visualCues[rule.title]||{stat:rule.title,caption:'StayB house rules',tone:'#e8cd3e'};
  function go(next){
    setStep(Math.max(0,Math.min(ruleList.length-1,next)));
  }
  return <section className="mt-4 space-y-4" aria-label={monthly?'StayB monthly admission guide':'StayB short-stay guide'}>
    <style>{`
      @keyframes stayb-card-in {from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
      @keyframes stayb-icon-in {from{opacity:0;transform:scale(.82) rotate(-8deg)}to{opacity:1;transform:scale(1) rotate(0)}}
      @keyframes stayb-halo-in {from{opacity:0}to{opacity:1}}
      @keyframes stayb-text-in {from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
      @media (prefers-reduced-motion:no-preference){
        .stayb-rule-card{animation:stayb-card-in 260ms cubic-bezier(.2,.7,.2,1) both}
        .stayb-rule-icon{animation:stayb-icon-in 380ms cubic-bezier(.2,.7,.2,1) 50ms both}
        .stayb-rule-halo{animation:stayb-halo-in 400ms ease-out both}
        .stayb-rule-text{animation:stayb-text-in 280ms ease-out 80ms both}
        .stayb-rule-progress{transition:background-color 220ms ease}
      }
    `}</style>
    <p className="text-sm leading-relaxed text-[#d7dac6]">Let's get you settled. A few simple house rules, then your {monthly?'admission':'stay'} details.</p>
    <div className="rounded-xl border border-white/10 bg-white/[.035] px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 text-xs font-medium"><span className="text-[#f8f6ef]">01 · Get to know StayB</span><span className="text-[#d7dac6]">02 · Your details</span></div>
      <div className="mt-2 flex gap-1.5" aria-hidden="true">{ruleList.map((_,i)=><span key={i} className={'stayb-rule-progress h-1.5 flex-1 rounded-full '+(i<=step?'bg-[#e8cd3e]':'bg-white/15')}/>)}</div>
      <p className="mt-2 flex items-center justify-between text-xs text-[#d7dac6]"><span>Rule {step+1} of {ruleList.length}</span><span>{last?'Last rule':step===0?'Read at your own pace':`${ruleList.length-step-1} more after this`}</span></p>
    </div>
    <div key={step} className="stayb-rule-card relative overflow-hidden rounded-[1.5rem] border border-white/15 bg-[#18211f]" aria-live="polite" aria-atomic="true">
      <div aria-hidden="true" className="relative flex min-h-[164px] flex-col items-center justify-center overflow-hidden border-b border-white/10 px-3 py-4" style={{background:`radial-gradient(ellipse at 50% 0%, ${cue.tone}24, transparent 76%)`,color:cue.tone}}>
        <div className="stayb-rule-halo pointer-events-none absolute left-1/2 top-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full border border-current opacity-10" style={{borderColor:cue.tone+'28',transform:'translate(-50%, -50%)'}}/>
        <div className="pointer-events-none absolute left-1/2 top-1/2 h-32 w-32 -translate-x-1/2 -translate-y-1/2 rounded-full border" style={{borderColor:cue.tone+'22'}}/>
        <div className="stayb-rule-icon relative mb-2 grid h-14 w-14 place-items-center rounded-2xl border" style={{background:cue.tone+'14',borderColor:cue.tone+'44'}}><Icon size={30} strokeWidth={1.65}/></div>
        <p className="relative text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{cue.stat}</p>
        <p className="relative mt-1 text-xs font-medium uppercase tracking-[.12em] text-[#d7dac6]">{cue.caption}</p>
      </div>
      <div className="stayb-rule-text min-h-[148px] px-5 py-5">
        <h2 className="text-xl font-semibold leading-snug tracking-tight">{rule.title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#d7dac6] sm:text-base">{rule.text}</p>
      </div>
    </div>
    <div className="flex gap-2">
      {step>0&&<button type="button" onClick={()=>go(step-1)} className="inline-flex min-h-12 shrink-0 items-center justify-center gap-1 rounded-full border border-white/20 px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e8cd3e]"><ChevronLeft size={18} aria-hidden="true"/>Back</button>}
      <button type="button" className={button+' focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e8cd3e]'} onClick={()=>last?onContinue():go(step+1)}>{last?continueLabel:'Next rule'}<ChevronRight size={18} aria-hidden="true"/></button>
    </div>
    <p className="text-center text-xs leading-relaxed text-[#d7dac6]">{last?(monthly?'Next: your personal details, photo and ID.':'Next: your stay details and photo ID.') : `Up next: ${ruleList[step+1].title}`}</p>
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