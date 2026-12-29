import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {build} from 'esbuild'
const {chromium}=await import(process.env.PLACEMENT_UI_DRIVER||'playwright')
const bundle=await build({entryPoints:['src/Meals.jsx'],bundle:true,jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},write:false,plugins:[{name:'fixture-only',setup(b){
 b.onLoad({filter:/[\\/]src[\\/]lib[\\/]supabase\.js$/},()=>({contents:'export const supabase={rpc:(...a)=>window.fakeRpc(...a),auth:{getSession:async()=>({data:{session:window.sessionValue}}),onAuthStateChange:cb=>{window.onAuth=cb;return {data:{subscription:{unsubscribe(){}}}}},signInWithOAuth:async a=>{window.oauth=a;return {error:null}},signOut:async()=>{window.sessionValue=null;window.onAuth("SIGNED_OUT",null);return {error:null}}}};',loader:'js'}))
}}]})
const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true,args:['--no-sandbox']})
try{
 const page=await browser.newPage({viewport:{width:390,height:820},offline:true});page.setDefaultTimeout(7000)
 await page.route('**/*',r=>r.request().url().startsWith('https://fixture.invalid/')?r.fulfill({contentType:'text/html',body:'<body data-portal="my"><div id="root"></div></body>'}):r.abort())
 async function setup(path,pilot,enabled,session){
  await page.goto('https://fixture.invalid/'+path)
  await page.evaluate(({enabled,session,pilot})=>{sessionStorage.clear();if(pilot)sessionStorage.setItem('stayb-google-pilot','1');window.actions=[];window.sessionValue=session?{user:{id:'fixture'}}:null;window.status='approved';window.fakeRpc=async(n,args)=>{
   window.actions.push(n)
   if(n==='stayb_resident_google_enabled')return {data:enabled}
   if(n==='stayb_resident_google_pilot')return {data:{status:'pilot'}}
   if(n==='stayb_resident_google_home')return {data:{status:window.status,profile:{name:'Synthetic resident',building:'Synthetic Elite',room:'G1',bed:'1',joined:'2026-12-25',food:false},rentAvailable:true}}
   if(n==='stayb_resident_google_rent')return {data:{projectionVersion:'stayb-resident-v1',month:'2026-12',bills:[{month:'2026-12',status:'review',received:4000,outstanding:null,billed:null,receipts:[{amount:4000,at:'2026-12-26',method:'UPI',kind:'receipt'}]}]}}
   if(n==='stayb_resident_google_welcome')return {data:{wifi_available:false,rent_due_day:30}}
   if(n==='stayb_resident_home')return {data:{name:'Basic resident',building:'Synthetic Elite',room:'F1',bed:'1',joined:'2026-12-25',food:false}}
   if(n==='stayb_resident_welcome')return {data:{wifi_available:false,rent_due_day:30}}
   throw Error(n)
  }},{enabled,session,pilot})
  for(const css of readdirSync('dist/assets').filter(x=>x.endsWith('.css')))await page.addStyleTag({content:readFileSync('dist/assets/'+css,'utf8')})
  await page.addScriptTag({content:bundle.outputFiles[0].text})
 }
 await setup('?google_test=1',false,false,false)
 await page.getByRole('button',{name:'Continue with Google'}).click()
 assert.equal(await page.evaluate(()=>window.oauth.provider),'google')
 await setup('',true,false,true)
 await page.getByText('Google sign-in verified',{exact:true}).waitFor()
 assert.ok(!(await page.evaluate(()=>window.actions)).includes('stayb_resident_google_rent'))
 await setup('',false,true,true)
 await page.getByText('Hi, Synthetic.').waitFor()
 assert.ok(!(await page.evaluate(()=>window.actions)).includes('stayb_resident_google_rent'))
 await page.getByRole('button',{name:'Rent & receipts'}).click()
 await page.getByText('Under review',{exact:true}).first().waitFor()
 assert.ok(await page.getByText('₹4,000.00',{exact:true}).count()>0)
 assert.ok(!(await page.locator('body').innerText()).includes('₹0.00'))
 await page.evaluate(()=>{window.status='unlinked';document.dispatchEvent(new Event('visibilitychange'))})
 await page.getByText('No linked stay',{exact:true}).waitFor()
 assert.equal(await page.getByText('₹4,000.00',{exact:true}).count(),0)
 await setup('#resident='+'1'.repeat(64),false,false,false)
 await page.getByText('Hi, Basic.').waitFor()
 assert.equal(await page.getByRole('button',{name:'Connect with Google'}).count(),0)
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
 console.log('PASS: mobile actual resident UI: gated pilot, basic invite unchanged, lazy own rent history, provisional balance is not zero, revoke hides receipts. No network requests.')
}finally{await browser.close()}
