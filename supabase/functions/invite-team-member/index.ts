import { createClient } from 'jsr:@supabase/supabase-js@2';

const ALLOWED_ROLES = ['manager', 'staff'];

Deno.serve(async (req: Request) => {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    if(req.method!=='POST') return new Response(JSON.stringify({error:'Method not allowed'}),{status:405,headers:corsHeaders});
    const token = req.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1] ?? '';
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const { data: callerData, error: callerErr } = await supabaseAdmin.auth.getUser(token);
    if (callerErr || !callerData?.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });
    }

    const { organizationId, email:rawEmail, password, role } = await req.json().catch(()=>({}));
    const email=typeof rawEmail==='string'?rawEmail.trim():'';
    if (typeof organizationId!=='string'||!email||typeof password!=='string'||!ALLOWED_ROLES.includes(role)) {
      return new Response(JSON.stringify({ error: 'Missing or invalid fields' }), { status: 400, headers: corsHeaders });
    }
    if (password.length < 10 || password.length > 128) {
      return new Response(JSON.stringify({ error: 'Password must be 10–128 characters' }), { status: 400, headers: corsHeaders });
    }

    const { data: membership, error: memErr } = await supabaseAdmin
      .from('memberships')
      .select('role')
      .eq('organization_id', organizationId)
      .eq('user_id', callerData.user.id)
      .maybeSingle();
    if (memErr) throw new Error(memErr.message);
    if (!membership || membership.role !== 'owner') {
      return new Response(JSON.stringify({ error: 'Only the organization owner can invite team members' }), { status: 403, headers: corsHeaders });
    }

    const { data: newUser, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email, password, email_confirm: true,
    });
    if (createErr) throw new Error(createErr.message);

    const { error: insertErr } = await supabaseAdmin
      .from('memberships')
      .insert({ user_id: newUser.user.id, organization_id: organizationId, role, email });
    if (insertErr) {
      // On a lost response, first check whether this exact new membership was committed.
      const {data:existing,error:lookupErr}=await supabaseAdmin.from('memberships').select('role').eq('organization_id',organizationId).eq('user_id',newUser.user.id).maybeSingle();
      if(lookupErr)return new Response(JSON.stringify({error:'Account creation needs owner review. Do not retry yet.'}),{status:409,headers:corsHeaders});
      if(!existing){const {error:cleanupErr}=await supabaseAdmin.auth.admin.deleteUser(newUser.user.id);
        return new Response(JSON.stringify({error:cleanupErr?'Account creation needs owner review. Do not retry yet.':'Could not add the team member. No account was retained.'}),{status:cleanupErr?409:400,headers:corsHeaders});}
      if(existing.role!==role)return new Response(JSON.stringify({error:'Account creation needs owner review. Do not retry yet.'}),{status:409,headers:corsHeaders});
    }

    return new Response(JSON.stringify({ success: true, user_id: newUser.user.id }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err: unknown) {
    return new Response(JSON.stringify({ error: 'Could not add team member. Verify the email and try again.' }), { status: 500, headers: { 'Access-Control-Allow-Origin': '*' } });
  }
});
