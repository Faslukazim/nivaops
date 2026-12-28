import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const box='nivaops_catalog_rehearsal'
assert.equal(execFileSync('docker',['inspect','--format','{{.HostConfig.NetworkMode}}',box],{encoding:'utf8'}).trim(),'none')
const migration=readFileSync('supabase/migrations/20261229000200_stayb_monthly_archive.sql','utf8')
const setup=readFileSync('scripts/archive-fixture.sql','utf8')
const id='00000000-0000-4000-8000-000000000001'
const archive="select stayb_archive_monthly('"+id+"',true,true,0);"
const reject=(q,msg)=>"do $$begin "+q.replace('select ','perform ')+"raise exception 'Unexpected success';exception when others then if sqlerrm not like '"+msg+"%' then raise;end if;end$$;"
const sql=`begin;
${migration}
${setup}
insert into stayb_monthly_admissions(id,full_name,phone,emergency_name,emergency_phone,digest,submitted_at)
values('${id}','Synthetic','9999999911','Fixture','9999999922',repeat('a',64),now());
set local role authenticated;
savepoint guest;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000088';
${reject(archive,'Confirmed owner')}
rollback to guest;
savepoint manager;
reset role;
update memberships set role='manager';
set local role authenticated;
${reject(archive,'Confirmed owner')}
rollback to manager;
savepoint linked;
reset role;
insert into tenants(id,organization_id,property_id,name,phone,join_date) values('${id}','d58a3cb8-9b68-4947-b743-0da9f0e27a41','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','Fixture','9999999911',current_date);
set local role authenticated;
${reject(archive,'Linked or assigned')}
rollback to linked;
savepoint assigned;
reset role;
update stayb_monthly_admissions set intake='{"room":"S4"}';
set local role authenticated;
${reject(archive,'Linked or assigned')}
rollback to assigned;
${archive}
${reject(archive,'Admission changed')}
do $$begin
if jsonb_array_length(stayb_monthly_inbox(false))<>0 or jsonb_array_length(stayb_archived_forms())<>1 then raise exception 'Archive failed'; end if;
end$$;
select stayb_archive_monthly('${id}',false,true,(stayb_archived_forms()->0->>'version')::bigint);
${reject(archive,'Admission changed')}
do $$begin if jsonb_array_length(stayb_monthly_inbox(false))<>1 then raise exception 'Restore failed';end if;end$$;
reset role;
do $$begin if (select count(*) from nivaops_review.monthly_archive_events)<>2 then raise exception 'Audit failed';end if;end$$;
rollback;`
execFileSync('docker',['exec','-i',box,'psql','-qXAt','-U','postgres','-v','ON_ERROR_STOP=1','-d','postgres'],{input:sql})
console.log('Archive, restore, audit, stale, assigned and unauthorized checks passed')
