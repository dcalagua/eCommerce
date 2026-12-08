"""Crea o renueva la clave de una tienda. No se conecta a nada.

    python clave.py --tienda prevision-demo

Muestra la clave UNA vez (para Render) y el SQL con su huella (para la base).
La tienda queda en modo `simulate`; publicar se habilita aparte.
"""
import argparse
import hashlib
import re
import secrets

parser = argparse.ArgumentParser()
parser.add_argument("--tienda", required=True)
tienda = parser.parse_args().tienda
if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,60}[a-z0-9]", tienda):
    parser.error("la tienda es su slug: minúsculas, números y guiones")

clave = "pf_" + secrets.token_hex(32)
huella = hashlib.sha256(clave.encode()).hexdigest()
print(f"""
PREVISION_CLAVE (va en Render; no se vuelve a mostrar, no la guardes en el repositorio):

  {clave}

SQL para la base de ESE entorno:

  insert into public.weekly_forecast_jobs (organization_id, company_id, store_id, mode, key_hash)
  select organization_id, company_id, id, 'simulate', '{huella}'
    from public.stores where slug = '{tienda}'
  on conflict (store_id) do update set key_hash = excluded.key_hash, mode = 'simulate';
""")
