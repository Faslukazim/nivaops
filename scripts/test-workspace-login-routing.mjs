import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {chromium}=await import(process.env.PLACEMENT_UI_DRIVER||'playwright');
const bundle=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import Root from './src/Root.jsx';import {ToastProvider} from './src/lib/toast.jsx';createRoot(document.getElementById('root')).render(<ToastProvider><Root/></ToastProvider>);`,loader:'jsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},write:false,plugins:[{name:'fixture-only',setup(b){
 b.onLoad({filter:/[\\/]src[\\/]lib[\\/]supabase\.js$/},()=>({contents:'export const hasSupabaseConfig=true,supabaseFunctionsUrl=null,supabase={rpc:(...args)=>window.fakeRpc(...args)}',loader:'js'}));
 b.onLoad({filter:/[\\/]src[\\/]services[\\/]authService\.js$/},()=>({contents:'export const getSession=()=>Promise.resolve(window.sessionValue);export const onAuthChange=cb=>{window.authCallback=cb;return ()=>{}};export const fetchMemberships=()=>window.fakeMemberships();export const signIn=()=>Promise.resolve(window.sessionValue);export const signInWithGoogle=()=>Promise.resolve();export const createOrganization=()=>Promise.resolve();export const signOut=options=>window.fakeSignout(options);',loader:'js'}));
 b.onLoad({filter:/[\\/]src[\\/]App\.jsx$/},()=>({contents:`export default function App({organizationName,organizationId,role,workspaceRights,onWorkspaceChange,workspaces,onSignOut}){return <div><div id="active">{organizationName}|{organizationId}|{role}|{workspaceRights.join(',')}</div>{workspaces.map(w=><button key={w.organizationId} onClick={()=>onWorkspaceChange(w.organizationId)}>Switch {w.name}</button>)}<button onClick={onSignOut}>Sign out workspace</button></div>}`,loader:'jsx'}));
}}]});
const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:820},offline:true});page.setDefaultTimeout(5000);
 await page.route('**/*',r=>r.request().url()==='https://fixture.invalid/'?r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):r.abort());await page.goto('https://fixture.invalid/');
 await page.evaluate(()=>{window.sessionValue={user:{id:'fixture-user',email:'user@example.invalid'}};window.membershipFail=true;window.rights=[];window.signouts=[];window.fakeMemberships=async()=>{if(window.membershipFail)throw Error('fixture network');return [{organizationId:'a',name:'StayB',role:'manager',approved:true},{organizationId:'b',name:'Second',role:'owner',approved:true}]};window.fakeRpc=async(name,args)=>({data:{owner:false,rights:window.rights,staff:[]}});window.fakeSignout=async options=>{window.signouts.push(options);window.sessionValue=null;window.authCallback(null);}});
 await page.addScriptTag({content:bundle.outputFiles[0].text});await page.getByText('Could not load workspace',{exact:true}).waitFor();assert.equal(await page.locator('#active').count(),0);
 await page.evaluate(()=>window.membershipFail=false);await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Access pending',{exact:true}).waitFor();assert.equal(await page.locator('#active').count(),0);
 await page.evaluate(()=>window.rights=['stays']);await page.getByRole('button',{name:'Check access'}).click();await page.getByText('StayB|a|manager|stays',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Switch Second'}).click();await page.getByText('Second|b|owner|',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Switch StayB'}).click();await page.getByText('StayB|a|manager|stays',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Sign out workspace'}).click();await page.getByText('Welcome back',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.signouts),[{scope:'local'}]);
 console.log('PASS: membership error fails closed; staff access pending; explicit grant; correct workspace role; real auth sign-out called locally. Mock sessions only.');
}finally{await browser.close()}
