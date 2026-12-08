-- =============================================================================
-- Previsión semanal programada (Render). La puerta del proceso externo.
--
--   public.weekly_forecast_jobs   qué tienda está habilitada, en qué modo y con qué clave
--   public.weekly_forecast_runs   una fila por ejecución
--   public.weekly_forecast_job()  la ÚNICA función que usa el proceso
--
-- El proceso no tiene usuario de base ni `service_role`: llama a la Edge Function
-- `weekly-forecast` con una clave que vale para UNA tienda. La Edge Function solo
-- entrega el sha256 de la clave; la tienda y la sociedad salen de aquí, nunca de
-- lo que diga quien llama.
--
-- Nace apagado: sin fila, o con `mode = 'off'`, no se lee ni se escribe nada.
-- =============================================================================

create table if not exists public.weekly_forecast_jobs (
  id              uuid        primary key default gen_random_uuid(),
  organization_id uuid        not null,
  company_id      uuid        not null,
  store_id        uuid        not null unique,
  -- off: nada · simulate: lee y calcula, no publica · publish: publica
  mode            text        not null default 'off',
  -- 'real' lo pone el operador cuando las ventas son de verdad. Con 'synthetic'
  -- solo se admite la referencia.
  data_origin     text        not null default 'synthetic',
  key_hash        text        not null unique,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint weekly_forecast_jobs_mode   check (mode in ('off', 'simulate', 'publish')),
  constraint weekly_forecast_jobs_origin check (data_origin in ('real', 'synthetic')),
  constraint weekly_forecast_jobs_hash   check (key_hash ~ '^[a-f0-9]{64}$'),
  constraint weekly_forecast_jobs_store_fk foreign key (store_id, organization_id, company_id)
    references public.stores (id, organization_id, company_id) on delete cascade
);
create index if not exists weekly_forecast_jobs_tenant_idx on public.weekly_forecast_jobs (organization_id, company_id);

drop trigger if exists weekly_forecast_jobs_set_updated_at on public.weekly_forecast_jobs;
create trigger weekly_forecast_jobs_set_updated_at
  before update on public.weekly_forecast_jobs
  for each row execute function ebim.set_updated_at();

create table if not exists public.weekly_forecast_runs (
  id              uuid        primary key,
  organization_id uuid        not null,
  company_id      uuid        not null,
  store_id        uuid        not null,
  mode            text        not null,
  status          text        not null default 'running',
  data_origin     text        not null,
  code_version    text,
  model_code      text,
  period_start    date,
  period_end      date,
  products        integer,
  -- Conteo de filas que devolvió la escritura (o la simulación).
  result          jsonb,
  -- Por qué se usó ese método: decisión y error medido.
  evaluation      jsonb,
  error_code      text,
  error_message   text,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  created_at      timestamptz not null default now(),
  constraint weekly_forecast_runs_mode   check (mode in ('simulate', 'publish')),
  constraint weekly_forecast_runs_status check (status in ('running', 'simulated', 'published', 'skipped', 'failed')),
  constraint weekly_forecast_runs_store_fk foreign key (store_id, organization_id, company_id)
    references public.stores (id, organization_id, company_id) on delete cascade
);
create index if not exists weekly_forecast_runs_tenant_idx on public.weekly_forecast_runs (organization_id, company_id);
create index if not exists weekly_forecast_runs_store_idx  on public.weekly_forecast_runs (store_id, started_at desc);

alter table public.weekly_forecast_jobs enable row level security;
alter table public.weekly_forecast_jobs force  row level security;
alter table public.weekly_forecast_runs enable row level security;
alter table public.weekly_forecast_runs force  row level security;

revoke all on public.weekly_forecast_jobs, public.weekly_forecast_runs from public, anon, authenticated;
grant  all on public.weekly_forecast_jobs, public.weekly_forecast_runs to service_role;
-- Sin `key_hash`: ni siquiera la huella sale de la base.
grant select (id, organization_id, company_id, store_id, mode, data_origin, created_at, updated_at)
  on public.weekly_forecast_jobs to authenticated;
grant select on public.weekly_forecast_runs to authenticated;

-- Quien lee la previsión lee cómo se calculó. Nadie escribe desde la app.
drop policy if exists weekly_forecast_jobs_select_member on public.weekly_forecast_jobs;
create policy weekly_forecast_jobs_select_member on public.weekly_forecast_jobs
  for select to authenticated
  using (organization_id = (select ebim.org_id())
     and company_id = any ((select ebim.has_role_companies(array['owner','admin','orders']::public.app_role[]))::uuid[]));
drop policy if exists weekly_forecast_runs_select_member on public.weekly_forecast_runs;
create policy weekly_forecast_runs_select_member on public.weekly_forecast_runs
  for select to authenticated
  using (organization_id = (select ebim.org_id())
     and company_id = any ((select ebim.has_role_companies(array['owner','admin','orders']::public.app_role[]))::uuid[]));

select platform_lifecycle.ensure_guards();

-- ---------------------------------------------------------------------------
-- Acciones:
--   ping                                       comprueba la clave, sin efectos
--   start   {run_id, publish, code_version}    abre la ejecución
--   dataset {run_id}                           ventas de la tienda de la clave
--   finish  {run_id, model_code, period_start, generated_at, rows, evaluation}
--   fail    {run_id, code, message}
--
-- `run_id` lo genera el proceso: repetir una llamada cuya respuesta se perdió no
-- abre otra ejecución ni publica dos veces.
--
-- `finish` es una sola transacción: o queda la corrida entera o queda lo de antes.
-- ---------------------------------------------------------------------------
create or replace function public.weekly_forecast_job(p_key_hash text, p_action text, p_payload jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $fn$
declare
  v_job     public.weekly_forecast_jobs%rowtype;
  v_run     public.weekly_forecast_runs%rowtype;
  v_slug    text;
  v_id      uuid;
  v_publish boolean;
  v_model   text := p_payload ->> 'model_code';
  v_start   date;
  v_at      timestamptz;
  v_write   jsonb;
begin
  select * into v_job from public.weekly_forecast_jobs j where j.key_hash = p_key_hash;
  if not found then
    raise exception 'CREDENCIAL_INVALIDA: clave desconocida' using errcode = '28000';
  end if;
  if v_job.mode = 'off' then
    raise exception 'TRABAJO_DESACTIVADO: la tienda no esta habilitada' using errcode = '42501';
  end if;
  if not ebim.company_is_entitled(v_job.organization_id, v_job.company_id, 'planning.demand') then
    raise exception 'MODULO_NO_CONTRATADO: planning.demand' using errcode = '42501';
  end if;
  select s.slug into v_slug from public.stores s where s.id = v_job.store_id;

  if p_action = 'ping' then
    return jsonb_build_object('store', v_slug, 'mode', v_job.mode, 'data_origin', v_job.data_origin);
  end if;

  if coalesce(p_payload ->> 'run_id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise exception 'DATOS_INVALIDOS: run_id' using errcode = '22023';
  end if;
  v_id := (p_payload ->> 'run_id')::uuid;

  if p_action = 'start' then
    v_publish := coalesce((p_payload ->> 'publish')::boolean, false);
    if v_publish and v_job.mode <> 'publish' then
      raise exception 'PUBLICACION_NO_AUTORIZADA: la tienda solo admite simulacion' using errcode = '42501';
    end if;
    -- Un proceso que murió sin avisar no se queda «en curso» para siempre.
    update public.weekly_forecast_runs r
       set status = 'failed', error_code = 'ABANDONADA', finished_at = now()
     where r.store_id = v_job.store_id and r.status = 'running'
       and r.started_at < now() - interval '1 hour';
    insert into public.weekly_forecast_runs
      (id, organization_id, company_id, store_id, mode, data_origin, code_version)
    values (v_id, v_job.organization_id, v_job.company_id, v_job.store_id,
            case when v_publish then 'publish' else 'simulate' end, v_job.data_origin,
            left(p_payload ->> 'code_version', 60))
    on conflict (id) do nothing;
  end if;

  select * into v_run from public.weekly_forecast_runs r
   where r.id = v_id and r.store_id = v_job.store_id
     for update;
  if not found then
    raise exception 'EJECUCION_NO_ENCONTRADA: %', v_id using errcode = '22023';
  end if;

  case p_action
    when 'start' then
      return jsonb_build_object('run_id', v_run.id, 'status', v_run.status, 'data_origin', v_run.data_origin);

    when 'dataset' then
      if v_run.status <> 'running' then
        raise exception 'EJECUCION_CERRADA: %', v_run.status using errcode = '22023';
      end if;
      return public.weekly_forecast_dataset(v_job.store_id);

    when 'fail' then
      update public.weekly_forecast_runs r
         set status = 'failed', finished_at = now(),
             error_code = case when p_payload ->> 'code' ~ '^[A-Z][A-Z0-9_]{2,59}$'
                               then p_payload ->> 'code' else 'ERROR' end,
             error_message = left(p_payload ->> 'message', 300)
       where r.id = v_id and r.status = 'running';
      -- Si ya se había publicado, manda eso: la respuesta se perdió, el trabajo no.
      select * into v_run from public.weekly_forecast_runs r where r.id = v_id;
      return jsonb_build_object('run_id', v_id, 'status', v_run.status, 'result', v_run.result);

    when 'finish' then
      if v_run.status in ('published', 'simulated', 'skipped') then
        return jsonb_build_object('run_id', v_id, 'status', v_run.status, 'result', v_run.result);
      end if;
      if v_run.status <> 'running' then
        raise exception 'EJECUCION_CERRADA: %', v_run.status using errcode = '22023';
      end if;
      v_publish := v_run.mode = 'publish';
      -- Apagar la publicación a mitad de una corrida también la detiene.
      if v_publish and v_job.mode <> 'publish' then
        raise exception 'PUBLICACION_NO_AUTORIZADA: la tienda solo admite simulacion' using errcode = '42501';
      end if;
      if v_model is null
         or v_model not in ('weekly_avg4_v1', 'weekly_holt_v1')
         or (v_model <> 'weekly_avg4_v1' and v_job.data_origin <> 'real') then
        raise exception 'MODELO_NO_PERMITIDO: %', coalesce(v_model, 'ninguno') using errcode = '22023';
      end if;
      v_start := (p_payload ->> 'period_start')::date;
      v_at    := (p_payload ->> 'generated_at')::timestamptz;
      if v_start is null or v_at is null
         or v_start <> (v_at at time zone 'UTC')::date
         or v_at < v_run.started_at or v_at > now() then
        raise exception 'PERIODO_INVALIDO: la prevision no es de esta ejecucion' using errcode = '22023';
      end if;

      -- Un solo método por tienda y semana: dos a la vez serían cifras duplicadas.
      -- El candado es por tienda; el de `weekly_forecast_write` es por método.
      perform pg_advisory_xact_lock(hashtextextended('weekly_forecast_job:' || v_job.store_id, 0));
      if exists (
        select 1 from public.demand_forecasts f
         where f.store_id = v_job.store_id and f.period_start = v_start and f.period_end = v_start + 6
           and f.model_code like 'weekly\_%' and f.variant_id is null and f.territory_id is null
           and f.generated_at > v_at
      ) then
        v_write := jsonb_build_object('skipped', true, 'dry_run', not v_publish,
                                      'inserted', 0, 'updated', 0, 'unchanged', 0, 'removed', 0);
      else
        v_write := public.weekly_forecast_write(
          v_job.store_id, v_model, v_start, v_at, p_payload -> 'rows', not v_publish);
        if v_publish and not (v_write ->> 'skipped')::boolean then
          delete from public.demand_forecasts f
           where f.store_id = v_job.store_id and f.period_start = v_start and f.period_end = v_start + 6
             and f.model_code like 'weekly\_%' and f.model_code <> v_model
             and f.variant_id is null and f.territory_id is null;
        end if;
      end if;

      update public.weekly_forecast_runs r
         set status = case when (v_write ->> 'skipped')::boolean then 'skipped'
                           when v_publish then 'published' else 'simulated' end,
             model_code = v_model, period_start = v_start, period_end = v_start + 6,
             products = jsonb_array_length(p_payload -> 'rows'),
             result = v_write, evaluation = p_payload -> 'evaluation', finished_at = now()
       where r.id = v_id
       returning * into v_run;
      return jsonb_build_object('run_id', v_id, 'status', v_run.status, 'result', v_run.result);

    else
      raise exception 'ACCION_DESCONOCIDA: %', p_action using errcode = '22023';
  end case;
end;
$fn$;

revoke execute on function public.weekly_forecast_job(text, text, jsonb) from public, anon, authenticated;
grant  execute on function public.weekly_forecast_job(text, text, jsonb) to service_role;

comment on function public.weekly_forecast_job(text, text, jsonb) is
  'Puerta del proceso semanal programado. La tienda sale del sha256 de la clave, nunca del cuerpo. Solo servidor.';
comment on table public.weekly_forecast_jobs is
  'Tiendas habilitadas para la prevision programada, su modo (off | simulate | publish) y la huella de su clave.';
comment on table public.weekly_forecast_runs is
  'Registro de cada ejecucion de la prevision programada: metodo, motivo, filas y fallo.';
