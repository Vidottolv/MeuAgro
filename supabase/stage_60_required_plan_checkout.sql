begin;
-- Only the accounts present at first installation retain their existing access.
create table if not exists public.app_registration_settings(id boolean primary key default true check(id),installed_at timestamptz not null default now());
create table if not exists public.app_enrollment(user_id uuid primary key references auth.users(id),legacy_access boolean not null default false,selected_plan text references public.app_plans(code),selected_at timestamptz);
alter table public.app_registration_settings enable row level security;
alter table public.app_enrollment enable row level security;
revoke all on public.app_registration_settings,public.app_enrollment from public,anon,authenticated;
with initial as(insert into public.app_registration_settings(id) values(true) on conflict do nothing returning id)
insert into public.app_enrollment(user_id,legacy_access) select id,true from auth.users where exists(select 1 from initial) on conflict do nothing;
create or replace function public.app_requires_checkout(p_user uuid) returns boolean language sql stable security definer set search_path='' as $$
 select p_user is not null and not exists(select 1 from public.app_enrollment where user_id=p_user and legacy_access) and not coalesce(public.app_access_until(p_user)>now(),false);
$$;
revoke all on function public.app_requires_checkout(uuid) from public,anon;
grant execute on function public.app_requires_checkout(uuid) to authenticated;
create or replace function public.app_enrollment_selection() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.app_enrollment(user_id,selected_plan,selected_at) values(new.user_id,new.plan_code,now()) on conflict(user_id) do update set selected_plan=excluded.selected_plan,selected_at=excluded.selected_at;
 return new;
end;$$;
revoke all on function public.app_enrollment_selection() from public,anon,authenticated;
drop trigger if exists app_checkout_plan_selection on public.app_checkouts;
create trigger app_checkout_plan_selection after insert on public.app_checkouts for each row execute function public.app_enrollment_selection();
alter table public.app_checkouts drop constraint if exists app_checkouts_billing_type_check;
alter table public.app_checkouts add constraint app_checkouts_billing_type_check check(billing_type in ('PIX','BOLETO','CREDIT_CARD'));
create or replace function public.app_checkout_quote(p_user uuid,p_environment text,p_plan text,p_method text,p_operation uuid)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare q public.app_checkouts%rowtype;p public.app_plans%rowtype;s public.app_checkout_settings%rowtype;people integer;
begin
 if p_user is null or p_operation is null or coalesce(p_environment,'') not in ('sandbox','production') or coalesce(p_method,'') not in ('PIX','BOLETO','CREDIT_CARD') then raise exception 'Solicitação inválida.';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,50));
 select * into q from public.app_checkouts where id=p_operation;
 if found then
   if q.user_id<>p_user or q.environment<>p_environment or q.plan_code<>p_plan or q.billing_type<>p_method then raise exception 'Operação já utilizada.';end if;
   return public.app_checkout_view(q);
 end if;
 if exists(select 1 from public.app_subscriptions where user_id=p_user and provider_subscription is not null) then raise exception 'Você já possui assinatura. Abra a cobrança existente ou solicite alteração à administração.';end if;
 select * into s from public.app_checkout_settings;
 if not s.enabled then raise exception 'Contratação ainda não liberada.';end if;
 if p_environment='production' and (s.merchant_name='' or s.support_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or s.terms_url !~ '^https://' or s.privacy_url !~ '^https://') then raise exception 'Conclua as condições comerciais de produção.';end if;
 select * into p from public.app_plans where code=p_plan and published and monthly_cents is not null for share;
 if not found then raise exception 'Plano indisponível para contratação.';end if;
 select 1+count(distinct m.user_id) into people from public.commerce_memberships m join public.commerce_sellers c on c.id=m.seller_id where c.owner_id=p_user and m.active and m.user_id<>p_user;
 if people>p.seat_limit then raise exception 'Sua equipe excede o limite deste plano.';end if;
 update public.app_checkouts set status='cancelled',updated_at=now() where user_id=p_user and status='quoted' and expires_at<now();
 if exists(select 1 from public.app_checkouts where user_id=p_user and status in ('quoted','accepted','provisioning','awaiting_payment','review')) then raise exception 'Retome ou descarte a contratação em andamento.';end if;
 perform pg_advisory_xact_lock(50,50);
 if (select count(*) from public.app_checkouts where user_id=p_user and created_at>now()-interval '1 day')>=10 or (select count(*) from public.app_checkouts where created_at>now()-interval '1 day')>=1000 then raise exception 'Limite de solicitações atingido. Procure o atendimento.';end if;
 insert into public.app_checkouts(id,user_id,environment,plan_code,plan_snapshot,terms_snapshot,amount_cents,billing_type,due_date)
 values(p_operation,p_user,p_environment,p.code,to_jsonb(p),to_jsonb(s)-'id',p.monthly_cents,p_method,(now() at time zone 'America/Sao_Paulo')::date+3) returning * into q;
 return public.app_checkout_view(q);
end;$$;
revoke all on function public.app_checkout_quote(uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.app_checkout_quote(uuid,text,text,text,uuid) to service_role;


create or replace function public.app_lite_access() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();blocked boolean;begin
 if u is null then raise exception 'Entre na sua conta.' using errcode='42501';end if;
 blocked:=public.app_requires_checkout(u);
 return jsonb_build_object('mode',case when blocked then 'checkout' when public.app_is_lite(u) then 'lite' else 'full' end,
 'active',coalesce(public.app_access_until(u)>now(),false),'protected',case when blocked then coalesce(current_setting('app.registration.guard_checked',true),'')='1' else coalesce(current_setting('app.lite.guard_checked',true),'')='1' end,
 'required',blocked,'legacy_access',exists(select 1 from public.app_enrollment where user_id=u and legacy_access),'selected_plan',coalesce((select selected_plan from public.app_enrollment where user_id=u),(select plan_code from public.app_subscriptions where user_id=u)),
 'valid_until',public.app_access_until(u));
end;$$;
create or replace function public.app_registration_request_guard() returns void language plpgsql security definer set search_path='' as $$
declare p text:=regexp_replace(coalesce(current_setting('request.path',true),''),'^/?(rest/v1/)?','');
begin
 if public.app_requires_checkout(auth.uid()) then
  perform set_config('app.lite.guard_checked','1',true);
  perform set_config('app.registration.guard_checked','1',true);
  if p='profiles' or p in ('rpc/app_lite_access','rpc/app_checkout_context','rpc/app_checkout_discard','rpc/app_lifecycle_context','rpc/app_lifecycle_begin','rpc/app_is_platform_admin') or p ~ '^rpc/app_privacy_' then return;end if;
  raise exception 'Escolha seu plano e confirme o pagamento para acessar o aplicativo.' using errcode='42501';
 end if;
 perform public.app_lite_request_guard();
end;$$;
revoke all on function public.app_registration_request_guard() from public;
grant execute on function public.app_registration_request_guard() to anon,authenticated,service_role;
do $$declare existing text;t record;begin
 select split_part(x,'=',2) into existing from pg_roles r cross join lateral unnest(r.rolconfig) x where r.rolname='authenticator' and x like 'pgrst.db_pre_request=%';
 if coalesce(existing,'') not in ('public.app_lite_request_guard','public.app_registration_request_guard') then raise exception 'Instale a etapa 59 e preserve seu hook de acesso. Configuração atual: %',existing;end if;
 execute 'alter role authenticator set pgrst.db_pre_request=''public.app_registration_request_guard''';
 for t in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and c.relrowsecurity and (n.nspname='public' or (n.nspname='storage' and c.relname='objects')) and c.relname<>'profiles' loop
 execute format('drop policy if exists app_registration_boundary on %I.%I',t.nspname,t.relname);
 execute format('create policy app_registration_boundary on %I.%I as restrictive to authenticated using(not public.app_requires_checkout(auth.uid())) with check(not public.app_requires_checkout(auth.uid()))',t.nspname,t.relname);
 end loop;
end;$$;
notify pgrst,'reload config';notify pgrst,'reload schema';
commit;
