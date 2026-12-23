// Transactional templates only. Examples are fictional and must never contain
// a real resident, phone number, payment reference, password or live token.
export const utilityTemplateDefinitions = [
  {name:'stayb_reservation_confirmed',label:'Booking confirmation',category:'UTILITY',language:'en_US',
    body:'Hi {{1}}, your StayB reservation {{2}} at {{3}} is confirmed for check-in on {{4}}. If your arrival plans change, please contact StayB.',
    examples:['Sample Guest','SB-EXAMPLE-01','StayB Elite','12 January 2027']},
  {name:'stayb_checkin_welcome',label:'Check-in welcome',category:'UTILITY',language:'en_US',
    body:'Hi {{1}}, your check-in at {{2}} is complete. You can open My StayB below if you already have private access. If you need a private access link or assistance, contact StayB.',
    examples:['Sample Guest','StayB Elite'],
    button:{type:'URL',text:'Open My StayB',url:'https://my.staybhostels.in/'}},
  {name:'stayb_payment_receipt',label:'Payment receipt',category:'UTILITY',language:'en_US',
    body:'Hi {{1}}, StayB has recorded your payment of INR {{2}} on {{3}} towards {{4}}. Receipt reference: {{5}}. Please keep this message for your records.',
    examples:['Sample Guest','7500','12 January 2027','January 2027 rent','SB-RECEIPT-EXAMPLE']},
  {name:'stayb_rent_reminder',label:'Rent reminder',category:'UTILITY',language:'en_US',
    body:'Hi {{1}}, your remaining rent for {{2}} at StayB is INR {{3}}, due on {{4}}. Please use your usual verified StayB payment method. If you have already paid, contact StayB to reconcile the payment.',
    examples:['Sample Guest','January 2027','4500','15 January 2027']},
  {name:'stayb_checkout_confirmed',label:'Checkout confirmation',category:'UTILITY',language:'en_US',
    body:'Hi {{1}}, your checkout from {{2}} on {{3}} has been recorded. Your stay is now closed. Please contact StayB if you have any questions about your final settlement.',
    examples:['Sample Guest','StayB Elite','31 January 2027']},
] as const
type UtilityDefinition=(typeof utilityTemplateDefinitions)[number]

export function utilityTemplateComponents(def:UtilityDefinition){
  const components:any[]=[{type:'BODY',text:def.body,example:{body_text:[Array.from(def.examples)]}}]
  if('button' in def)components.push({type:'BUTTONS',buttons:[{...def.button}]})
  return components
}
// Existing names are not edited or deleted automatically. Verify the actual
// category, locale, body and button shape; ignore Meta-normalized examples.
export function utilityTemplateMatches(def:UtilityDefinition, actual:any){
  if(actual?.name!==def.name||actual?.language!==def.language||actual?.category!==def.category||!Array.isArray(actual.components))return false
  const body=actual.components.filter((c:any)=>c?.type==='BODY')
  const buttons=actual.components.filter((c:any)=>c?.type==='BUTTONS')
  if(body.length!==1||body[0].text!==def.body)return false
  if('button' in def){
    if(actual.components.length!==2||buttons.length!==1||buttons[0].buttons?.length!==1)return false
    const b=buttons[0].buttons[0]
    return b?.type===def.button.type&&b.text===def.button.text&&b.url===def.button.url
  }
  return actual.components.length===1&&buttons.length===0
}
export const utilityTemplateCatalog=utilityTemplateDefinitions.map(def=>({
  name:def.name,label:def.label,body:def.body,examples:def.examples,
  ...('button' in def?{buttonLabel:def.button.text}:{}),
}))
