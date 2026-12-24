import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6.3.1';
import { websiteIntake } from './website-intake.mjs';

const team='faslukazims-projects';
const issuer='https://oidc.vercel.com/'+team;
const jwks=createRemoteJWKSet(new URL(issuer+'/.well-known/jwks'));
Deno.serve(req=>websiteIntake(req,{
  authenticate:async token=>{
    const {payload}=await jwtVerify(token,jwks,{issuer,audience:'https://vercel.com/'+team,requiredClaims:['exp','iat','sub']});
    return payload.project_id==='prj_0ZGkXAmui0DY3Xfb3fz1W6JOyAzE'
      &&payload.owner_id==='team_Oq36I4Wk0copOzhjfAoEt7XC'&&payload.environment==='production';
  },
  loadSecret:()=>Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  backend:()=>Deno.env.get('SUPABASE_URL'),
  fetcher:fetch,
}));
