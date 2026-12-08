-- =============================================================================
-- Leer previsiones sin pagar el permiso de escritura en cada fila.
--
-- `demand_forecasts_write_admin` era FOR ALL, así que también contaba al LEER:
-- `ebim.has_capability` por fila (~9 ms en QAS). Se parte en insert, update y
-- delete con la MISMA condición.
--
-- Nadie ve ni escribe más ni menos: lo que aquella dejaba leer (owner y admin con
-- el módulo) ya lo deja `demand_forecasts_select_member` (owner, admin y orders).
-- =============================================================================

drop policy if exists demand_forecasts_write_admin on public.demand_forecasts;

drop policy if exists demand_forecasts_insert_admin on public.demand_forecasts;
create policy demand_forecasts_insert_admin on public.demand_forecasts
  for insert to authenticated
  with check (
    organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[])
    and ebim.has_capability(organization_id, company_id, 'planning.demand')
  );

drop policy if exists demand_forecasts_update_admin on public.demand_forecasts;
create policy demand_forecasts_update_admin on public.demand_forecasts
  for update to authenticated
  using (
    organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[])
    and ebim.has_capability(organization_id, company_id, 'planning.demand')
  )
  with check (
    organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[])
    and ebim.has_capability(organization_id, company_id, 'planning.demand')
  );

drop policy if exists demand_forecasts_delete_admin on public.demand_forecasts;
create policy demand_forecasts_delete_admin on public.demand_forecasts
  for delete to authenticated
  using (
    organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[])
    and ebim.has_capability(organization_id, company_id, 'planning.demand')
  );
