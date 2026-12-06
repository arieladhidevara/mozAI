-- Staged rollout SQL. Apply to an isolated preview database first.
-- No existing records are altered. All RPCs are service-role-only.
begin;
create index if not exists mosaic_generation_scope_cursor on public.mosaic_generations(environment,created_at desc,id asc);
create index if not exists mosaic_event_scope_cursor on public.mosaic_events(environment,created_at desc,id asc);
create index if not exists mosaic_generation_user_pending on public.mosaic_generations(environment,user_id,created_at desc) where status='pending';

create or replace function public.mosaic_usage_totals_v2(p_environment text,p_user_id uuid default null,p_project_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
with g as (
  select * from public.mosaic_generations where environment=p_environment
  and (p_user_id is null or user_id=p_user_id) and (p_project_id is null or project_id=p_project_id)
), svc as (
  select coalesce(model,operation) as model,count(*) as calls,
    count(*) filter(where status='failed') as failed,sum(total_tokens) as tokens,
    sum(estimated_cost_usd) as known_cost,round(avg(duration_ms)) as average_ms
  from g group by 1
)
select public.mosaic_usage_summary(p_environment,p_user_id,p_project_id)
|| (select jsonb_build_object(
  'unknown_cost_records',count(*) filter(where estimated_cost_usd is null and status<>'pending'),
  'unknown_image_cost_records',count(*) filter(where estimated_cost_usd is null and status<>'pending' and model like 'gpt-image-%' and operation in ('edit','master','harmonize','object-map')),
  'upper_estimate_records',count(*) filter(where usage_details->'cost_upper_estimate'='1'::jsonb),
  'response_sessions_new',count(*) filter(where usage_details->'response_phase'='1'::jsonb),
  'response_sessions_reused',count(*) filter(where usage_details->'context_reused'='1'::jsonb and model like 'gpt-image-%' and operation in ('edit','master','harmonize','object-map')),
  'sam3',count(*) filter(where operation='sam3'),'chat',count(*) filter(where operation='chat'),
  'analyses',count(*) filter(where operation not in ('edit','master','harmonize','sam3','chat'))
) from g)
|| jsonb_build_object('services',coalesce((select jsonb_agg(to_jsonb(svc) order by model) from svc),'[]'::jsonb));
$$;
revoke all on function public.mosaic_usage_totals_v2(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.mosaic_usage_totals_v2(text,uuid,uuid) to service_role;

-- Reservation uses the existing ledger as the cross-instance lease registry.
-- Opt-in limits are enforced in the same transaction as the reservation.
-- Pending entries older than ten minutes are not counted as live leases.
-- They stay in the ledger for auditing, not silently converted to free failures.
create or replace function public.mosaic_reserve_generation_v2(p_record jsonb,p_max_pending integer,p_max_per_minute integer)
returns text language plpgsql security invoker set search_path='' as $$
declare r public.mosaic_generations;
begin
  r:=jsonb_populate_record(null::public.mosaic_generations,p_record);
  if r.status is distinct from 'pending' or r.id is null or r.user_id is null or r.environment is null then raise exception 'Invalid generation reservation'; end if;
  if not exists(select 1 from public.mosaic_members where user_id=r.user_id and environment=r.environment and status='active') then return 'denied'; end if;
  if r.project_id is not null and not exists(select 1 from public.mosaic_projects where id=r.project_id and user_id=r.user_id and environment=r.environment) then return 'denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(r.user_id::text||':'||r.environment,0));
  if exists(select 1 from public.mosaic_generations where id=r.id) then return 'duplicate'; end if;
  if p_max_pending>0 and (select count(*) from public.mosaic_generations where user_id=r.user_id and environment=r.environment and status='pending' and created_at>now()-interval '10 minutes')>=p_max_pending then return 'busy'; end if;
  if p_max_per_minute>0 and (select count(*) from public.mosaic_generations where user_id=r.user_id and environment=r.environment and created_at>now()-interval '1 minute')>=p_max_per_minute then return 'rate'; end if;
  insert into public.mosaic_generations select (r).*;
  return 'reserved';
end;
$$;
revoke all on function public.mosaic_reserve_generation_v2(jsonb,integer,integer) from public,anon,authenticated;
grant execute on function public.mosaic_reserve_generation_v2(jsonb,integer,integer) to service_role;
notify pgrst,'reload schema';
commit;
