import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
const driver=process.env.PLACEMENT_UI_DRIVER||'playwright';
const {chromium}=await import(driver);
const bundle=await build({stdin:{contents:`import {createRoot} from 'react-dom/client';import {TenantForm} from './src/App.jsx';const props={properties:[{id:'fixture-property',name:'Fixture property'}],defaultPropertyId:'fixture-property',saving:false,canRecordMoveIn:false,onCancel:()=>{},onSubmit:async data=>window.submissions.push(data)};
window.submissions=[];const root=createRoot(document.getElementById('root'));
window.renderForm=(mode)=>{const basic={propertyId:'fixture-property',roomId:'fixture-room',bedId:'fixture-bed',joinDate:'2026-12-01',prefillName:'Raman Fixture',prefillPhone:'9876543210',terms:{monthlyRent:7500,admissionFee:500,depositAmount:500}};root.render(<TenantForm key={mode} {...props} {...(mode==='edit'?{initialTenant:{name:'Raman Fixture',phone:'9876543210',propertyId:'fixture-property',roomId:'fixture-room',bedId:'fixture-bed',roomNumber:'G1',bedNumber:1,joinDate:'2026-12-01',monthlyRent:7500,rentDueDay:24,admissionFee:500,depositAmount:500}}:{prefill:basic})}/>);};window.renderForm('new');`,loader:'jsx',resolveDir:process.cwd()},bundle:true,jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env.VITE_SUPABASE_URL':'""','import.meta.env.VITE_SUPABASE_ANON_KEY':'""','import.meta.env.DEV':'false','import.meta.env':'{}'},write:false,plugins:[{name:'test-entry',setup(b){b.onLoad({filter:/\/src\/App\.jsx$/},args=>({contents:readFileSync(args.path,'utf8')+'\nexport {TenantForm};',loader:'jsx'}));b.onLoad({filter:/[\\/]src[\\/]services[\\/]propertyService\.js$/},args=>({contents:readFileSync(args.path,'utf8').replace('export async function fetchRoomsWithOccupants','async function originalFetchRoomsWithOccupants')+`\nexport async function fetchRoomsWithOccupants(){return [{id:'fixture-room',room_number:'G1',beds:[{id:'fixture-bed',bed_number:1,status:'available'}]}];}`,loader:'js'}))}}]});
const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true,args:['--no-sandbox']});
try {
 const page=await browser.newPage({viewport:{width:390,height:820},offline:true});
 page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.request().url()==='https://fixture.invalid/'?r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):r.abort());
 await page.goto('https://fixture.invalid/');
 for(const css of readdirSync('dist/assets').filter(x=>x.endsWith('.css')))await page.addStyleTag({content:readFileSync('dist/assets/'+css,'utf8')});
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 for(const mode of ['new','edit']){
  await page.evaluate(mode=>window.renderForm(mode),mode);
  const field=page.locator('input[max="30"][min="1"]');await field.waitFor();
  assert.equal(await field.count(),1);assert.equal(await field.getAttribute('max'),'30');
  for(const day of [29,30]){
   await field.fill(String(day));assert.equal(await field.inputValue(),String(day));assert.equal(await field.evaluate(x=>x.validity.valid),true);
   await page.getByRole('button',{name:mode==='edit'?'Save changes':'Add tenant',exact:true}).click();
   try{await page.waitForFunction(day=>window.submissions.at(-1)?.rentDueDay===day,day);}catch(e){console.error(mode,day,await page.locator('body').innerText(),await page.evaluate(()=>window.submissions),errors);throw e;}
  }
  await field.fill('31');assert.equal(await field.evaluate(x=>x.validity.rangeOverflow),true);
  await field.fill('0');assert.equal(await field.evaluate(x=>x.validity.rangeUnderflow),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
 }
 assert.deepEqual(errors,[]);console.log('PASS: rendered real mobile admission/edit forms; submitted 29 and 30 to mocked handler; rejected 0/31.');
}finally{await browser.close();}
