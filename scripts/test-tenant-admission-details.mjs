import assert from 'node:assert/strict'
import {admissionDisplayFields,fetchAdmissionDetails} from '../src/utils/admissionDetails.js'
const id=n=>'f1110000-0000-4000-8000-'+String(n).padStart(12,'0')
const tenantId=id(1),stayId=id(2),propertyId=id(3),foreignId=id(4)
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
const stay={id:stayId,tenant_id:tenantId,property_id:propertyId,status:'active',properties:{organization_id:org,is_demo:false}}
const row={id:tenantId,submitted_at:'2026-12-24T00:00:00Z',linked_stay_id:null,full_name:'Synthetic Resident',phone:'919123456789',emergency_name:'Synthetic Contact',emergency_phone:'+919123456780',intake:{room:'S2',email:'synthetic@example.invalid',address:'Synthetic address',admissionDate:'2026-12-24',rentDate:'2026-12-24',bloodGroup:'Unknown',occupation:'Employed',institution:'Example',title:'Engineer',health:'None',emergencyInstitution:'Not collected',digest:'do-not-render',file_id:'do-not-render'}}
const extra={...row,id:id(5),linked_stay_id:stayId}
const unlinkedOther={...row,id:id(6)}
const otherStay={...row,id:tenantId,linked_stay_id:id(7)}
const notSubmitted={...extra,id:id(8),submitted_at:null}
function mock({selected=stay,forms=[row,extra,unlinkedOther,otherStay,notSubmitted],stayError=null,formsError=null,occupancyCount=1,countError=null}={}){
  const calls=[]
  const client={from(table){calls.push(['from',table]);const response=table==='occupancies'?{data:selected,error:stayError}:{data:forms,error:formsError};const builder={}
    for(const method of ['select','eq','not','or','order'])builder[method]=(...args)=>{calls.push([method,...args]);return builder}
    builder.maybeSingle=()=>Promise.resolve(response)
    builder.then=(resolve,reject)=>Promise.resolve(table==='occupancies'?{count:occupancyCount,error:countError}:response).then(resolve,reject)
    return builder}}
  return {calls,client}
}
let m=mock()
const rows=await fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId})
assert.deepEqual(rows.map(r=>r.id),[tenantId,extra.id])
assert.deepEqual(m.calls.filter(c=>c[0]==='eq'),[['eq','id',stayId],['eq','tenant_id',tenantId],['eq','property_id',propertyId],['eq','status','active'],['eq','tenant_id',tenantId]])
assert.deepEqual(m.calls.find(c=>c[0]==='or'),['or',`and(id.eq.${tenantId},linked_stay_id.is.null),linked_stay_id.eq.${stayId}`])
assert.deepEqual(m.calls.find(c=>c[0]==='not'),['not','submitted_at','is',null])
assert.ok(m.calls.filter(c=>c[0]==='select').every(c=>!c[1].includes('file_id')&&!c[1].includes('digest')))
for(const selected of [null,{...stay,tenant_id:foreignId},{...stay,status:'ended'},{...stay,properties:{organization_id:foreignId}},{...stay,properties:{organization_id:org,is_demo:true}}]){
  m=mock({selected});assert.deepEqual(await fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId}),[])
  assert.equal(m.calls.filter(c=>c[0]==='from').length,1)
}
m=mock();assert.deepEqual(await fetchAdmissionDetails(m.client,{tenantId:tenantId+',malicious.eq.true',stayId,propertyId}),[]);assert.equal(m.calls.length,0)
m=mock({occupancyCount:2});assert.deepEqual((await fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId})).map(r=>r.id),[extra.id]);assert.deepEqual(m.calls.find(c=>c[0]==='or'),['or',`linked_stay_id.eq.${stayId}`])
m=mock({occupancyCount:null});assert.deepEqual((await fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId})).map(r=>r.id),[extra.id])
m=mock({countError:Error('Cannot verify history')});await assert.rejects(()=>fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId}),/Cannot verify history/)
m=mock({forms:[]});assert.deepEqual(await fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId}),[])
m=mock({formsError:Error('RLS denied')});await assert.rejects(()=>fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId}),/RLS denied/)
m=mock({stayError:Error('Access denied')});await assert.rejects(()=>fetchAdmissionDetails(m.client,{tenantId,stayId,propertyId}),/Access denied/)
const labels=admissionDisplayFields(row)
assert.equal(labels.length,14)
assert.ok(labels.some(([k,v])=>k==='Medical notes'&&v==='None'))
assert.ok(labels.some(([k,v])=>k==='Email'&&v==='synthetic@example.invalid'))
assert.ok(!JSON.stringify(labels).includes('do-not-render'))
assert.ok(!JSON.stringify(labels).includes('Not collected'))
assert.deepEqual(admissionDisplayFields({intake:{address:{private:true},bloodGroup:null}}),[])
console.log('PASS: selected stay, verified assignment, exact additional links, no cross-stay/foreign/demo results, RLS failure handling, allowlisted text fields')
