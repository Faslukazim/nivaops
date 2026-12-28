import {build} from 'esbuild'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
const {chromium}=await import(process.env.PLACEMENT_UI_DRIVER)
{
 const bundle=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import {ExtensionReviewCard} from './src/components/ExtensionReviewCard';import {ExtensionDecision} from './src/components/ExtensionDecision';import {ExtensionDepartureRevision} from './src/components/ExtensionDepartureRevision'
 const p={received:400000,extensionBalance:50000,renewalBalance:350000,depositHeld:50000,state:'provisional',hasReceiptHistory:true,starts:'2020-01-01',ends:'2030-01-12',review:true,refunded:0}
 createRoot(document.getElementById('root')).render(<div className="extension-review min-w-0 px-4 py-3 text-sm text-ink"><ExtensionReviewCard compact record={{extensionProjection:p,name:'Synthetic Guest',roomNumber:'S5',month:'2026-12'}} onView={()=>window.viewed=true}/><ExtensionDecision projection={p}/><ExtensionDepartureRevision projection={p}/></div>)`,loader:'jsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',define:{'import.meta.env.VITE_STAYB_TEMPORARY_PLACEMENT':'"true"'},write:false,plugins:[{name:'offline',setup(b){
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'mock',namespace:'offline'}))
 b.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:'export const hasSupabaseConfig=false,supabaseFunctionsUrl=null,supabase={rpc:window.invoke}'}))
 }}]})
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
 const page=await browser.newPage({viewport:{width:360,height:740},offline:true})
 page.setDefaultTimeout(4500)
 page.on('dialog',d=>d.accept())
 page.on('pageerror',e=>console.error(e.message))
 await page.route('**/*',r=>r.request().url()==='https://fixture.invalid/'?r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):r.abort())
 await page.goto('https://fixture.invalid/')
 await page.evaluate(()=>window.invoke=async name=>{if(name!=='stayb_extension_receipt_history')throw Error(name);return {data:[{id:'fixture',amount:400000,date:'2020-01-01',method:'upi'}]}})
 for(const css of readdirSync('dist/assets').filter(x=>x.endsWith('.css')))await page.addStyleTag({content:readFileSync('dist/assets/'+css,'utf8')})
 await page.addScriptTag({content:bundle.outputFiles[0].text})
 await page.getByText('Review stay').click()
 assert.ok(await page.evaluate(()=>window.viewed))
 const body=await page.locator('body').innerText()
 for(const amount of ['4,000','3,500','500'])assert.ok(body.includes(amount))
 const rows=page.locator('summary')
 assert.equal(await rows.count(),3)
 for(const width of [360,390,1280]){
 await page.setViewportSize({width,height:800})
 for(const row of await rows.all()){
 await row.click()
 await page.waitForSelector('details[open] form')
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
 await row.click()
 }
 console.log('Checked actions at',width)
 }
 }finally{await browser.close()}
}