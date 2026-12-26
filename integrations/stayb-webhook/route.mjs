export function route(data,now=Date.now()/1000) {
  const events=[], others=[], senders=new Set(), commands=new Map();
  if(data?.object==='whatsapp_business_account' && Array.isArray(data.entry)) {
    for(const entry of data.entry) {
      if(entry.id!=='2138978976760031') {others.push(entry);continue}
      for(const change of entry.changes || []) {
        const v=change.value;
        if(change.field!=='messages'||v?.metadata?.phone_number_id!=='1539168735945069') continue;
        for(const status of v.statuses||[]) {
          if(!['sent','delivered','read','failed'].includes(status?.status)
            ||typeof status.id!=='string'||!status.id.startsWith('wamid.')||status.id.length>510
            ||!/^\d{7,15}$/.test(status.recipient_id)||!/^\d{10}$/.test(status.timestamp))continue
          const code=status.errors?.[0]?.code
          events.push({id:status.id,status:status.status,time:Number(status.timestamp),
            recipient:String(status.recipient_id),code:Number.isInteger(code)?code:null})
        }
        for(const msg of v.messages||[]) {
          if(!msg.id||!/^\d{7,15}$/.test(msg.from)||msg.from==='918137010627') continue;
          if(!['text','image','audio','video','document','contacts','location','sticker','button','interactive','order'].includes(msg.type)) continue;
          const age=now-Number(msg.timestamp);
          if(!(age>=-120 && age<86400)) continue;
          if(msg.from !== '919633310117') {
            senders.add(msg.from);
            continue;
          }
          if(age>900 || typeof msg.id!=='string') continue;
          const command=msg.type==='text' ? msg.text?.body :
            msg.type==='interactive' ? msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id : '';
          commands.set(msg.id,{from:msg.from,id:msg.id,command:typeof command==='string'?command.slice(0,250):''});
        }
      }
    }
  }
  return {events,others,senders,commands:[...commands.values()]};
}
