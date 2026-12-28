import {build} from 'esbuild'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
const {chromium}=await import(process.env.PLACEMENT_UI_DRIVER)
{
 const bundle=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import Panel from './src/MonthlyAdmissionsPanel'
createRoot(document.getElementById('root')).render(<Panel standalone/>)`,loader:'jsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',define:{'import.meta.env.VITE_STAYB_TEMPORARY_PLACEMENT':'"true"'},write:false,plugins:[{name:'offline',setup(b){
 b.onResolve({filter:/staybDriveId$/},()=>({path:'mock',namespace:'offline'}))
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'mock',namespace:'offline'}))
 b.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:'export const callStaybDriveId=()=>{throw Error()},hasSupabaseConfig=false,supabaseFunctionsUrl=null,supabase={rpc:window.invoke}'}))
 }}]})
 const browser=await chromium.launch({channel:'chrome',headless:true})
 try{
 const page=await browser.newPage({viewport:{width:360,height:740},offline:true})
 page.setDefaultTimeout(4500)
 let accept=false;page.on('dialog',d=>accept?d.accept():d.dismiss())
 page.on('pageerror',e=>console.error(e.message))
 await page.route('**/*',r=>r.request().url()==='https://fixture.invalid/'?r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):r.abort())
 await page.goto('https://fixture.invalid/')
 await page.evaluate(()=>{
 window.count=0
 window.invoke=async(name,args)=>{
 if(name==='stayb_monthly_inbox')return {data:window.count===1?[]:[{id:'fixture',full_name:'Fixture',submitted_at:'2026-01-01',link_status:'new'}]}
 if(name==='stayb_archived_forms')return {data:window.count===1?[{id:'fixture',name:'Fixture',archived:true,version:'1'}]:[]}
 if(name!=='stayb_archive_monthly'||args.p_form!=='fixture'||args.p_archive!==(window.count===0)||args.p_confirm!==true||args.p_version!==String(window.count))throw Error(name)
 window.count++;return {data:true}
 }
 })
 for(const css of readdirSync('dist/assets').filter(x=>x.endsWith('.css')))await page.addStyleTag({content:readFileSync('dist/assets/'+css,'utf8')})
 await page.addScriptTag({content:bundle.outputFiles[0].text})
 const open=page.getByLabel('Details for Fixture')
 await open.click()
 const archive=page.getByText('Archive unused admission')
 await archive.click()
 assert.equal(await page.evaluate(()=>window.count),0)
 accept=true
 await archive.click()
 await page.getByText('Archived admissions',{exact:true}).click()
 await page.getByText('Restore',{exact:true}).click()
 await open.waitFor()
 assert.equal(await page.evaluate(()=>window.count),2)
 console.log('Archive cancel, confirm and restore passed')
 }finally{await browser.close()}
}
