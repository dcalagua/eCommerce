-- El guardian del ciclo de vida que le faltaba a `store_reference_rates`
-- (20261207180000): un negocio suspendido no escribe en ninguna tabla.
select platform_lifecycle.ensure_guards();
