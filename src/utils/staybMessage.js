export const money=n=>'₹'+Number(n).toLocaleString('en-IN')
export const payee='Fasalul Abid CK'
export const number='9037734074'
export const dateLabel=day=>new Date(day+'T00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
export const whatsapp=(phone,message)=>'https://wa.me/'+phone.replace(/\D/g,'')+'?text='+encodeURIComponent(message)

export function buildDraft({name,building,arrival,paid,due,remaining,admission,sameDay,pass,upi}){
  const lines=['Hi '+name+',', building+' · '+dateLabel(arrival)]
  if(due>0){
    lines.push((admission?'Admission balance':sameDay?'Move-in balance':'Booking advance due')+' *'+money(due)+'*')
    if(paid>0)lines.push('Already received '+money(paid)+'.')
    if(remaining>0)lines.push('After this payment, '+money(remaining)+' will be due at check-in.')
    lines.push(pass && upi ? 'Pay by UPI or scan the QR within 24 hours\nhttps://book.staybhostels.in/?pay='+pass+'\nUPI ID '+upi : 'Pay via GPay / UPI to '+payee+'\n'+number)
    lines.push('Please check the recipient before paying and reply here with your payment screenshot. If you already paid, just send the screenshot.')
  }else{
    lines.push(admission?'Welcome to '+building+'! Your admission is confirmed.':'Your booking is confirmed.')
    lines.push('Payment received *'+money(paid)+'*.')
    lines.push(remaining>0?'Balance at check-in '+money(remaining)+'.':'Your move-in amount is fully paid.')
  }
  return lines.join('\n\n')
}
