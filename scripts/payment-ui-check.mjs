// Drive the actual owner component with an offline, allowlisted SQL adapter.
import {build} from 'esbuild'
import assert from 'node:assert/strict'
export async function testUI(query,chromium){
 const bundle=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import {ExtensionDecision} from './src/components/ExtensionDecision.jsx';
 const root=createRoot(document.body.appendChild(document.createElement('div')))
 window.render=p=>root.render(<ExtensionDecision key={p.revision} projection={p} onSaved={()=>window.saved=true}/>);`,loader:'jsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',write:false,plugins:[{name:'offline',setup(b){
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'mock',namespace:'offline'}))
 b.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:'export const supabase={rpc:window.invoke}'}))
 }}]})
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
 const page=await browser.newPage({viewport:{width:360,height:740},offline:true})
 page.setDefaultTimeout(4000)
 page.on('dialog',d=>d.accept())
 const quote=x=>"'"+String(x).replaceAll("'","''")+"'"
 const projection=()=>JSON.parse(query("select public.stayb_extension_projection_snapshot(array[id])->'projections'->0 from public.payment_records where month='2026-12';"))
 await page.exposeFunction('invoke',(name,args)=>{
 const p=projection()
 if(name==='stayb_post_extension'){
 assert.equal(args.p_bill,p.billId);assert.equal(args.p_confirmed,true)
 return {data:query("select public.stayb_post_extension("+quote(args.p_bill)+","+quote(args.p_revision)+",true);")}
 }
 assert.ok(['stayb_record_extension_early_receipt','stayb_decide_extension'].includes(name))
 return {data:JSON.parse(query('select public.'+name+'('+quote(JSON.stringify(args.request))+'::jsonb);'))}
 })
 await page.route('https://fixture.invalid/',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}))
 await page.goto('https://fixture.invalid/')
 await page.addScriptTag({content:bundle.outputFiles[0].text})
 for(const step of ['receipt','extension','post']){
 await page.evaluate(p=>{window.saved=false;window.render(p)},projection())
 if(step==='post')await page.getByText('Confirm physical checkout').click()
 else{
 await page.getByText('Review payment or decide balance').click()
 if(step==='receipt'){
 await page.getByLabel('Received in rupees').fill('4000')
 await page.getByLabel('Receipt date').fill('2026-12-26')
 await page.getByLabel('Payment reference').fill('synthetic-ui-123')
 }else{
 await page.getByLabel('Payment action').selectOption('extension')
 await page.getByRole('checkbox').check()
 }
 await page.getByLabel('Reason',{exact:true}).fill('Synthetic test')
 await page.getByText('Review and confirm',{exact:true}).click()
 }
 await page.waitForFunction(()=>window.saved).catch(async e=>{console.log(step,await page.locator('body').innerText());throw e})
 }
 assert.equal(query("select count(*) from occupancies where status='ended' and deposit_status='adjusted';"),'1')
 console.log('Mobile component to SQL passed')
 }finally{await browser.close()}
}
