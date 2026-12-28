import {useEffect,useState} from 'react';
import {CollectModal,fmt} from './components/ui';
import {useFinanceAccess} from './FinanceControls';
import {supabase} from './lib/supabase';
import {markRecordPaid} from './services/paymentService';
import {dateInIndia} from './utils/receiptDate';
import {readProjectedRows} from './utils/extensionProjection.mjs';
import {ExtensionReviewCard} from './components/ExtensionReviewCard';

export const linkedRentBill=(search=window.location.search)=>{
  const id=new URLSearchParams(search).get('rent-bill');
  return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id??'')?id:null;
};
const related='id,occupancy_id,status,month,amount,property_id, tenant:tenants(name,status), property:properties(name,organization_id,is_demo), stay:occupancies(status,property_id,room:rooms(room_number),bed:beds(bed_number))';

export default function RentBillPage({id}) {
  const [view,setView]=useState(null);
  const [dismissed,dismiss]=useState(false);
  const [saved,setSaved]=useState(null);
  const company=view?.row?.property?.organization_id;
  const {access}=useFinanceAccess(company,Boolean(company));
  useEffect(()=>{
    let current=true;
    supabase.from('payment_records').select(related).eq('id',id).maybeSingle().then(async({data,error})=>{
      if(error||!data){if(current)setView({state:'missing'});return;}
      try{
        const [row]=await readProjectedRows([data],(name,args)=>supabase.rpc(name,args));
        if(current)setView({state:'found',row});
      }catch{if(current)setView({state:'missing'});}
    },()=>{if(current)setView({state:'missing'});});
    return ()=>{current=false;};
  },[id]);
  const bill=view?.row;
  const allowed=access?.rights?.includes('collections');
  const active=allowed&&bill.month===dateInIndia().slice(0,7)&&bill.stay?.status==='active'&&
    bill.tenant?.status==='active'&&bill.property_id===bill.stay?.property_id&&!bill.property?.is_demo;
  const ready=active&&bill.ordinaryActionAllowed===true&&!bill.extensionProjection&&bill.status==='unpaid'&&Number(bill.amount)>0;
  async function confirm(amount,reason,date,receipt){
    if(!ready)throw Error('Verify the extension in Finance.');
    const result=await markRecordPaid(bill.id,Number(bill.amount),amount,reason,date,receipt);
    setSaved(receipt.partial?'Partial payment recorded. '+fmt(result.amount,2)+' still due.':'Rent payment recorded.');
  }
  return <main className="mx-auto max-w-md p-5 text-ink">
    <h1 className="font-display text-2xl font-bold">Record rent payment</h1>
    {(!view||(company&&!access))&&<p role="status" className="mt-3">Checking this rent bill…</p>}
    {view&&(view.state==='missing'||!company||(access&&!allowed))&&<p role="alert" className="mt-3">This rent bill isn’t available to your account.</p>}
    {allowed&&!active&&<p role="alert" className="mt-3">This stay or billing month changed. Go back to WhatsApp and select the room again.</p>}
    {active&&bill.extensionProjection&&<div className="mt-3 rounded-xl border border-border"><ExtensionReviewCard record={{...bill,name:bill.tenant?.name,billMonth:bill.month}}/><p className="p-3 text-xs">Open Finance → Rent to review this extension. No ordinary payment can be recorded here.</p></div>}
    {active&&!ready&&!bill.extensionProjection&&<p role="status" className="mt-3">{bill.status==='paid'?'Rent already paid. Nothing was recorded.':'There is no balance to record.'}</p>}
    {saved&&<p role="status" className="mt-3">{saved}</p>}
    {dismissed&&!saved&&<p role="status" className="mt-3">Nothing was recorded.</p>}
    <a href="/" className="mt-4 inline-block min-h-11 text-sm font-semibold underline">Back to NivaOps</a>
    {ready&&!saved&&!dismissed&&<CollectModal
      record={{id:bill.id,name:bill.tenant.name,roomNumber:bill.stay.room?.room_number,bedNumber:bill.stay.bed?.bed_number,amount:Number(bill.amount)}}
      context={[bill.property.name,bill.month].join(' · ')}
      chooseReceiptDate
      onConfirm={confirm}
      onCancel={()=>dismiss(true)}
    />}
  </main>;
}
