import { useEffect,useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {supabase} from './lib/supabase'
import {money,payee} from './utils/staybMessage'

export default function Payment({token}){
  const [record,set]=useState()
  useEffect(()=>{
    let current=true
    async function load(){
      set(undefined)
      try{
        if(!/^[a-f0-9]{64}$/.test(token))throw Error()
        const {data,error}=await supabase.rpc('stayb_payment_message',{source_id:null,admission:false,pass:token})
        if(current)set(error?null:data)
      }catch{if(current)set(null)}
    }
    load()
    window.addEventListener('focus',load)
    const timer=setInterval(load,60000)
    return ()=>{current=false;clearInterval(timer);window.removeEventListener('focus',load)}
  },[token])
  const uri=record?'upi://pay?pa='+encodeURIComponent(record.upi)+'&pn='+encodeURIComponent(payee)+'&am='+Number(record.due).toFixed(2)+'&cu=INR&tn=StayB':''
  return <main className="min-h-screen bg-[#0f1712] px-4 py-8">
    <img className="mx-auto mb-6" src="/stayb/logo.png" width="116" alt="StayB"/>
    <section className="mx-auto max-w-md space-y-5 rounded-3xl bg-[#f6f3ec] p-6 text-center text-[#17221a]">
      {record===undefined?'Checking payment details…':record?<>
        <h1 className="text-xl font-semibold">{record.building} · Payment</h1>
        <strong className="block text-4xl">{money(record.due)}</strong>
        <QRCodeSVG className="mx-auto max-w-full" value={uri} size={220} marginSize={4}/>
        <p className="break-all">{payee}<br/>{record.upi}</p>
        <a className="block rounded-full bg-[#e8cd3e] py-4 font-semibold" href={uri}>Open UPI app</a>
        <p className="text-sm">Check the payee and amount before paying. Reply on WhatsApp with the screenshot for verification. If you’ve already paid, please don’t pay again.</p>
      </>:<p>This payment link is unavailable or the amount has changed. Please contact StayB before paying.</p>}
    </section>
  </main>
}
