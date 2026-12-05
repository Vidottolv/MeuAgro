begin;
-- Catalog prices approved for new offers. Existing subscriptions keep their contract snapshot.
do $$begin
 if (select count(*) from public.app_plans where code in ('lite','producer','independent','company10','company20','company50','company100'))<>7 then
  raise exception 'Instale o catálogo de planos e a etapa 59 antes de publicar estes preços.';
 end if;
 if not exists(select 1 from public.app_checkout_settings where id) then raise exception 'Instale a etapa 50 de contratação antes de continuar.';end if;
end;$$;
update public.app_plans p set monthly_cents=v.cents,published=true
from(values('lite',4900::bigint),('producer',7900),('independent',13900),('company10',59900),('company20',99900),('company50',199900),('company100',349900)) v(code,cents)
where p.code=v.code;
-- Enabling the catalog does not create a subscription or payment. The Edge Function must also be enabled.
update public.app_checkout_settings set enabled=true where id;
commit;
