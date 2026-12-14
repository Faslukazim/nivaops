import { useEffect, useState } from 'react';
import { supabase } from './lib/supabase';

export const linkedTenantId = (search = window.location.search) => {
  const value = new URLSearchParams(search).get('tenant-id');
  return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value ?? '') ? value.toLowerCase() : null;
};

export default function TenantIdLinkPage({ tenantId, userId }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    async function load() {
      const membership = await supabase.from('memberships')
        .select('organization_id,organization:organizations!inner(approved)')
        .eq('user_id',userId).eq('organization.approved',true).in('role',['owner','manager']);
      const orgs = (membership.data ?? []).map(m => m.organization_id);
      if (membership.error || !orgs.length) return null;
      const { data, error } = await supabase.from('tenants')
        .select('id,organization_id,name,id_photo_url').eq('id', tenantId).in('organization_id', orgs).maybeSingle();
      if (error || !data?.id_photo_url || data.id_photo_url.split('/')[0] !== data.organization_id) return null;
      const { data: blob, error: downloadError } = await supabase.storage.from('tenant-photos').download(data.id_photo_url);
      if (downloadError || !blob || !/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/i.test(blob.type)) return null;
      return { name: data.name, blob };
    }
    let objectUrl;
    load().then(doc => {
      if (!active) return;
      if (doc) objectUrl = URL.createObjectURL(doc.blob);
      setResult(doc ? { name:doc.name, url:objectUrl } : {});
    }).catch(() => { if (active) setResult({}); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [tenantId, userId]);
  return (
    <main className="min-h-screen today-deck px-4 py-8">
      <section className="mx-auto max-w-xl rounded-[22px] bg-white p-5 shadow-card">
        <a href="/" className="text-sm font-semibold text-slate2">Back to NivaOps</a>
        <h1 className="font-display text-[28px] font-bold leading-tight tracking-tight text-ink">Tenant ID</h1>
        {!result && <p className="mt-3 text-sm text-slate2" role="status">Checking access…</p>}
        {result && !result.url && <p className="mt-3 text-sm text-slate2">This ID is unavailable or your account doesn’t have access.</p>}
        {result?.url && <>
          <p className="mt-3 text-sm text-slate2">{result.name} · Private document</p>
          <img className="mt-4 max-h-[65vh] w-full rounded-xl object-contain" src={result.url} alt="Tenant ID document" />
        </>}
      </section>
    </main>
  );
}
