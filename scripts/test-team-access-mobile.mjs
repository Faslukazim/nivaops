import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
const {chromium}=await import(process.env.PLACEMENT_UI_DRIVER||'playwright');
const bundle=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import {TeamSettings} from './src/App.jsx';import {ToastProvider} from './src/lib/toast.jsx';createRoot(document.getElementById('root')).render(<ToastProvider><TeamSettings organizationId="fixture-org"/></ToastProvider>);`,loader:'jsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},write:false,plugins:[{name:'fixture-only',setup(b){
 b.onLoad({filter:/[\\/]src[\\/]lib[\\/]supabase\.js$/},()=>({contents:'export const hasSupabaseConfig=true,supabaseFunctionsUrl="https://fixture.invalid/functions",supabase={rpc:(...args)=>window.fakeRpc(...args)};',loader:'js'}));
 b.onLoad({filter:/[\\/]src[\\/]services[\\/]authService\.js$/},args=>({contents:readFileSync(args.path,'utf8').replace('export async function fetchOrgMembers','async function originalFetchOrgMembers').replace('export async function inviteTeamMember','async function originalInviteTeamMember').replace('export async function removeTeamMember','async function originalRemoveTeamMember')+'\nexport const fetchOrgMembers=(...a)=>window.fakeFetch(...a);export const inviteTeamMember=(...a)=>window.fakeInvite(...a);export const removeTeamMember=(...a)=>window.fakeRemove(...a);',loader:'js'}));
}}]});
const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:820},offline:true});page.setDefaultTimeout(5000);const errs=[];page.on('pageerror',e=>errs.push(e.message));
 await page.route('**/*',r=>r.request().url()==='https://fixture.invalid/'?r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):r.abort());await page.goto('https://fixture.invalid/');
 await page.evaluate(()=>{window.actions=[];window.people=[{id:'o',role:'owner',email:'owner@example.invalid'},{id:'s',role:'staff',email:'staff@example.invalid'},{id:'m',role:'manager',email:'manager@example.invalid'}];window.rights={s:[],m:['stays']};window.fakeFetch=async()=>window.people;window.fakeRpc=async(name,args)=>{if(name!=='finance_staff')throw Error(name);if(args.target){window.actions.push(args);window.rights[args.target]=args.permissions;}return {data:{owner:true,rights:[],staff:window.people.filter(p=>p.role!=='owner').map(p=>({...p,rights:window.rights[p.id]}))}};};window.fakeInvite=async()=>{throw Error('No actual invite should be attempted')};window.fakeRemove=async id=>{window.actions.push({removed:id});window.people=window.people.filter(p=>p.id!==id)}});
 for(const css of readdirSync('dist/assets').filter(x=>x.endsWith('.css')))await page.addStyleTag({content:readFileSync('dist/assets/'+css,'utf8')});await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.getByText('staff@example.invalid',{exact:true}).waitFor();await page.getByText('Owner · Full access',{exact:true}).waitFor();
 const row=page.getByText('staff@example.invalid',{exact:true}).locator('../../..');
 await row.getByText('Permissions · 0 enabled',{exact:true}).click();
 await row.getByRole('button',{name:'Recommended staff access'}).click();
 assert.equal(await row.getByLabel('Bookings, room assignment and stay management').isChecked(),true);
 assert.equal(await row.getByLabel('Rent collection and receipt history').isChecked(),false);
 assert.equal(await row.getByLabel('Meal plans and kitchen access').count(),0);
 assert.equal(await row.getByRole('button',{name:'Save permissions'}).isEnabled(),false);
 await row.getByLabel('Reason for changing access').fill('Fixture owner grants booking work');await row.getByRole('button',{name:'Save permissions'}).click();
 await page.waitForFunction(()=>window.actions.length===1);assert.deepEqual(await page.evaluate(()=>window.actions[0]),{company:'fixture-org',target:'s',permissions:['stays'],explanation:'Fixture owner grants booking work'});
 await row.getByRole('button',{name:'Remove access'}).click();await row.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await page.evaluate(()=>window.actions.length),1);
 await row.getByRole('button',{name:'Remove access'}).click();await row.getByRole('button',{name:'Confirm removal'}).click();await page.waitForFunction(()=>window.actions.length===2);assert.deepEqual(await page.evaluate(()=>window.actions[1]),{removed:'s'});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));assert.deepEqual(errs,[]);console.log('PASS: mobile real Team settings, owner full access, explicit staff preset, permission reason, no manager-only rights for staff, confirm removal. All requests mocked.');
}finally{await browser.close()}
