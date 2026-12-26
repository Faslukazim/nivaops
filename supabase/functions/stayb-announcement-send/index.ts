import {createClient} from 'jsr:@supabase/supabase-js@2'
import {handle} from './handler.mjs'
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
 {auth:{persistSession:false,autoRefreshToken:false}})
Deno.serve(req=>handle(req,db,Deno.env.get('WHATSAPP_ACCESS_TOKEN')))
