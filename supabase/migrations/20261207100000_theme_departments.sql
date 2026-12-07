-- Quinto tema de la vitrina: «departments» (gran tienda por departamentos).
-- Solo amplía la lista cerrada: ninguna tienda cambia de tema.
alter table public.store_settings
  drop constraint store_settings_theme_preset,
  add constraint store_settings_theme_preset
    check (theme_preset in ('universal', 'retail', 'premium', 'catalog', 'departments'));

comment on column public.store_settings.theme_preset is
  'Tema de la vitrina: universal | retail | premium | catalog | departments. No es el rubro del comercio: es una disposicion de los mismos componentes.';
