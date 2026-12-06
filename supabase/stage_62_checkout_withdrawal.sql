begin;

create table if not exists public.app_checkout_withdrawals (
  id uuid primary key default gen_random_uuid(),
  checkout_id uuid not null unique references public.app_checkouts(id),
  user_id uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id),
  outcome text check (outcome in ('refunded', 'no_payment', 'answered')),
  answer text,
  check ((resolved_at is null and resolved_by is null and outcome is null and answer is null)
    or (resolved_at is not null and resolved_by is not null and outcome is not null and answer is not null))
);
create index if not exists app_checkout_withdrawals_pending
  on public.app_checkout_withdrawals (requested_at, id) where resolved_at is null;
alter table public.app_checkout_withdrawals enable row level security;
revoke all on public.app_checkout_withdrawals from public, anon, authenticated;

create or replace function public.app_checkout_withdrawal_context()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Entre na sua conta.' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(r) - 'user_id' - 'resolved_by' order by r.requested_at desc, r.id)
    from (
      select * from public.app_checkout_withdrawals
      where user_id=v_user order by requested_at desc, id limit 50
    ) r
  ), '[]'::jsonb);
end;
$$;

create or replace function public.app_checkout_withdrawal_request(p_checkout uuid, p_operation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid := auth.uid();
v_row public.app_checkout_withdrawals%rowtype;
begin
  if v_user is null then
    raise exception 'Entre na sua conta.' using errcode='42501';
  end if;
  if p_operation is null then
    raise exception 'Operação inválida.' using errcode='22023';
  end if;
  perform 1 from public.app_checkouts
    where id=p_checkout and user_id=v_user and accepted_at is not null
    for update;
  if not found then
    raise exception 'Contratação aceita não encontrada.' using errcode='42501';
  end if;
  -- One durable protocol per contract, including retry after a lost response.
  insert into public.app_checkout_withdrawals (checkout_id, user_id)
  values (p_checkout, v_user) on conflict (checkout_id) do nothing;
  select * into strict v_row from public.app_checkout_withdrawals
    where checkout_id=p_checkout and user_id=v_user;
  return to_jsonb(v_row) - 'user_id' - 'resolved_by';
end;
$$;

create or replace function public.app_checkout_withdrawal_admin(p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.app_is_platform_admin() then
    raise exception 'Acesso exclusivo da administração.' using errcode='42501';
  end if;
  return jsonb_build_object(
    'pending', (select count(*) from public.app_checkout_withdrawals where resolved_at is null),
    'items', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.resolved_at nulls first, r.requested_at, r.id)
      from (
        select w.*, q.environment, q.plan_snapshot->>'name' as plan_name,
          q.amount_cents, q.provider_subscription, q.accepted_at
        from public.app_checkout_withdrawals w
        join public.app_checkouts q on q.id=w.checkout_id
        order by w.resolved_at nulls first, w.requested_at, w.id
        limit 30 offset greatest(coalesce(p_offset,0),0)
      ) r
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.app_checkout_withdrawal_resolve(
  p_id uuid, p_outcome text, p_answer text, p_operation uuid
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.app_checkout_withdrawals%rowtype;
v_answer text := btrim(coalesce(p_answer,''));
begin
  if not public.app_is_platform_admin() then
    raise exception 'Acesso exclusivo da administração.' using errcode='42501';
  end if;
  if p_operation is null or p_outcome is null or p_outcome not in ('refunded','no_payment','answered')
    or char_length(v_answer) not between 8 and 1500 then
    raise exception 'Informe o resultado e uma resposta para o cliente.' using errcode='22023';
  end if;
  select * into v_row from public.app_checkout_withdrawals where id=p_id for update;
  if not found then
    raise exception 'Protocolo não encontrado.' using errcode='22023';
  end if;
  if v_row.resolved_at is not null then
    if v_row.outcome=p_outcome and v_row.answer=v_answer then
      return jsonb_build_object('id',p_id,'resolved_at',v_row.resolved_at);
    end if;
    raise exception 'Este protocolo já foi concluído. Atualize a fila.' using errcode='22023';
  end if;
  update public.app_checkout_withdrawals
    set resolved_at=now(), resolved_by=auth.uid(), outcome=p_outcome, answer=v_answer
    where id=p_id returning * into v_row;
  return jsonb_build_object('id',p_id,'resolved_at',v_row.resolved_at);
end;
$$;

revoke all on function public.app_checkout_withdrawal_context(),
  public.app_checkout_withdrawal_request(uuid, uuid),
  public.app_checkout_withdrawal_admin(integer),
  public.app_checkout_withdrawal_resolve(uuid,text,text,uuid) from public, anon, authenticated;
grant execute on function public.app_checkout_withdrawal_context(),
  public.app_checkout_withdrawal_request(uuid, uuid),
  public.app_checkout_withdrawal_admin(integer),
  public.app_checkout_withdrawal_resolve(uuid,text,text,uuid) to authenticated;

create or replace function public.app_registration_request_guard()
returns void language plpgsql security definer set search_path='' as $$
declare p text := regexp_replace(coalesce(current_setting('request.path',true),''),'^/?(rest/v1/)?','');
begin
  if public.app_requires_checkout(auth.uid()) then
    perform set_config('app.lite.guard_checked','1',true);
    perform set_config('app.registration.guard_checked','1',true);
    if p='profiles' or p in (
      'rpc/app_lite_access', 'rpc/app_checkout_context', 'rpc/app_checkout_discard',
      'rpc/app_lifecycle_context', 'rpc/app_lifecycle_begin', 'rpc/app_is_platform_admin',
      'rpc/app_checkout_withdrawal_context', 'rpc/app_checkout_withdrawal_request'
    ) or p ~ '^rpc/app_privacy_' then return; end if;
    raise exception 'Escolha seu plano e confirme o pagamento para acessar o aplicativo.' using errcode='42501';
  end if;
  perform public.app_lite_request_guard();
end;
$$;
revoke all on function public.app_registration_request_guard() from public;
grant execute on function public.app_registration_request_guard() to anon, authenticated, service_role;
notify pgrst,'reload schema';
commit;
