import {useEffect,useRef,useState} from 'react'
import {Wifi,Clock3,ShieldCheck,Copy} from 'lucide-react'
import {supabase} from './lib/supabase'

export const welcomeRules=[
  [
    "Notice before moving out",
    "Residents must give management at least two weeks’ notice before vacating. The security deposit will not be refunded if prior notice is not given."
  ],
  [
    "Mess holidays",
    "The mess will be closed on the second Saturday and Sunday of every month."
  ],
  [
    "Respect the premises",
    "Smoking, alcohol and illegal activities are prohibited on hostel premises."
  ],
  [
    "Look after your belongings",
    "Management is not responsible for lost personal belongings. Residents must take care of their valuables."
  ],
  [
    "Pay on time",
    "Rent and other charges must be paid on or before the due date."
  ],
  [
    "Deposit and refunds",
    "The security deposit is refundable subject to the rules. Admission fees and room rent, once paid, are non-refundable."
  ]
]
export const welcomeMeals=[['Breakfast','8:30 am'],['Lunch','Pack or 1:00 pm'],['Dinner','8:30 pm']]
const card='rounded-2xl border border-[#dcded4] bg-[#fffefa] p-4'
const button='min-h-11 rounded-xl border border-[#dcded4] px-3 text-sm font-semibold'
export default function ResidentWelcome({pass,googleAccount=false}){
  const [metadata,setMetadata]=useState(null),[wifi,setWifi]=useState(null),[working,setWorking]=useState(false),[notice,setNotice]=useState('')
  const alive=useRef(false),generation=useRef(0),timer=useRef(null),busy=useRef(false),lastArea=useRef(null)
  async function requestWelcome(reveal_wifi){return googleAccount?supabase.rpc('stayb_resident_google_welcome',{reveal_wifi}):supabase.rpc('stayb_resident_welcome',{pass,reveal_wifi})}
  function hide(){
    generation.current+=1
    if(timer.current)clearTimeout(timer.current)
    timer.current=null;busy.current=false
    setWifi(null);setWorking(false);setNotice('')
  }
  useEffect(()=>{
    alive.current=true
    lastArea.current=null;setMetadata(null);hide()
    let active=true
    async function load(){
      try{
        const {data,error}=await requestWelcome(false)
        if(active){
          if(error||!data){lastArea.current=null;setMetadata(null);hide()}
          else{if(data.wifi_available!==true||(lastArea.current!==null&&lastArea.current!==data.wifi_area))hide();lastArea.current=data.wifi_area;setMetadata(data)}
        }
      }catch{if(active){setMetadata(null);hide()}}
    }
    load()
    const refreshTimer=setInterval(load,15000)
    const onVisibility=()=>{if(document.visibilityState!=='visible')hide();else load()}
    document.addEventListener('visibilitychange',onVisibility)
    window.addEventListener('pagehide',hide)
    return ()=>{active=false;clearInterval(refreshTimer);alive.current=false;generation.current+=1;busy.current=false;if(timer.current)clearTimeout(timer.current);document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('pagehide',hide)}
  },[pass,googleAccount])
  async function reveal(){
    if((!pass&&!googleAccount)||busy.current)return
    busy.current=true;setWorking(true);setNotice('')
    const current=++generation.current
    try{
      const {data,error}=await requestWelcome(true)
      if(error||!data?.wifi?.ssid||!data?.wifi?.password)throw Error('Unavailable')
      if(!alive.current||current!==generation.current||document.visibilityState==='hidden')return
      // Keep credentials in transient component state only. No storage or logging.
      setWifi(data.wifi)
      timer.current=setTimeout(hide,30000)
    }catch{
      if(alive.current&&current===generation.current){setWifi(null);setNotice('Wi-Fi details are not available. Contact StayB support.')}
    }finally{
      if(alive.current&&current===generation.current){busy.current=false;setWorking(false)}
    }
  }
  async function copy(){
    if(!wifi?.password)return
    try{await navigator.clipboard.writeText(wifi.password);setNotice('Password copied. Keep it private.')}
    catch{setNotice('Could not copy. You can select the password above.')}
  }
  return <section className="space-y-4" aria-label="Welcome information">
    <div className={card}>
      <h2 className="flex items-center gap-2 font-semibold"><Wifi size={20} strokeWidth={1.6} aria-hidden="true"/>Wi-Fi {metadata?.wifi_area&&<span className="text-xs font-medium text-[#566158]">· {metadata.wifi_area}</span>}</h2>
      {wifi?<div className="mt-3 space-y-3">
        <dl className="space-y-2 text-sm"><div><dt className="text-xs text-[#566158]">Network</dt><dd className="break-all select-text font-medium">{wifi.ssid}</dd></div><div><dt className="text-xs text-[#566158]">Password</dt><dd className="break-all select-text font-mono">{wifi.password}</dd></div></dl>
        <div className="flex flex-wrap gap-2"><button type="button" onClick={copy} className={button+' inline-flex items-center gap-2'}><Copy size={15} aria-hidden="true"/>Copy password</button><button type="button" onClick={hide} className={button}>Hide</button></div>
        <p className="text-xs text-[#566158]">Details are hidden again after 30 seconds. Do not share them publicly.</p>
      </div>:<div className="mt-2">
        {metadata?.wifi_available?<button type="button" disabled={working} onClick={reveal} className={button+' w-full disabled:opacity-60'}>{working?'Checking access…':'Show Wi-Fi details'}</button>:<p className="text-xs text-[#566158]">Wi-Fi details not shown. Contact StayB support if needed.</p>}
      </div>}
      {notice&&<p role="status" className="mt-2 text-xs text-[#566158]">{notice}</p>}
    </div>
    <div className={card}>
      <h2 className="flex items-center gap-2 font-semibold"><Clock3 size={20} strokeWidth={1.6} aria-hidden="true"/>Meal timings</h2>
      <p className="mt-1 text-xs text-[#566158]">On mess days, if meals are included in your stay.</p>
      <dl className="mt-2 divide-y divide-[#e6e4db] text-sm">{welcomeMeals.map(([label,time])=><div key={label} className="flex items-center justify-between gap-3 py-2"><dt className="text-[#566158]">{label}</dt><dd className="font-medium">{time}</dd></div>)}</dl>
      {Number.isInteger(metadata?.rent_due_day)&&metadata.rent_due_day>=1&&metadata.rent_due_day<=30&&<p className="mt-3 border-t border-[#e6e4db] pt-3 text-sm"><strong>Monthly rent due day:</strong> {metadata.rent_due_day}{metadata.rent_due_day>28?' (last day in shorter months)':''}</p>}
    </div>
    <details className={card}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold"><ShieldCheck size={20} strokeWidth={1.6} aria-hidden="true"/>StayB house rules</summary>
      <ul className="space-y-3 pt-2 text-sm">{welcomeRules.map(([title,text])=><li key={title}><strong className="block">{title}</strong><p className="mt-1 text-[#566158]">{text}</p></li>)}</ul>
    </details>
  </section>
}
