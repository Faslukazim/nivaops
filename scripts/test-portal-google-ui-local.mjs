import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
const require=createRequire(import.meta.url)
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
const out=new URL('./.portal-ui-'+randomUUID()+'.cjs',import.meta.url)
try {
  await build({entryPoints:['src/ResidentHome.jsx'],bundle:true,platform:'node',format:'cjs',jsx:'automatic',external:['react','react/jsx-runtime'],define:{'import.meta.env':'{}'},outfile:fileURLToPath(out),logLevel:'error'})
  const {ResidentHome}=require(fileURLToPath(out))
  const base={profile:{name:'Synthetic person',building:'Synthetic Elite',room:'G1',bed:'1',joined:'2026-12-25',food:true},onMeals(){},onSignOut(){}}
  let html=renderToStaticMarkup(React.createElement(ResidentHome,{...base,pass:'1'.repeat(64),onGoogle(){}}))
  assert(html.includes('Connect with Google')&&html.includes('Wi-Fi')&&html.includes('Meal timings')&&html.includes('StayB house rules'))
  assert(!html.includes('Rent &amp; receipts'))
  html=renderToStaticMarkup(React.createElement(ResidentHome,{...base,googleAccount:true,ledger:{rentAvailable:false,bills:[{outstanding:999999}]},onRent(){}}))
  assert(html.includes('Wi-Fi')&&html.includes('Rent &amp; receipts are not available yet'))
  assert(!html.includes('999999'))
  html=renderToStaticMarkup(React.createElement(ResidentHome,{...base,googleAccount:true,ledger:{rentAvailable:true,bills:[]},onRent(){}}))
  assert(html.includes('Rent &amp; receipts</strong>'))
  html=renderToStaticMarkup(React.createElement(ResidentHome,{...base,profile:{...base.profile,test:true},pass:'2'.repeat(64),onGoogle(){}}))
  assert(!html.includes('Connect with Google')&&!html.includes('Wi-Fi'))
  console.log('PASS: actual ResidentHome synthetic SSR — legacy private welcome, Google account welcome, lazy verified rent action, blocked unverified finance access, no test-profile credentials/connect.')
} finally {if(fs.existsSync(out))fs.unlinkSync(out)}
