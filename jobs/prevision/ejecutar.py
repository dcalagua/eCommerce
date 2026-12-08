"""Previsión semanal de ventas. Guía: docs/operacion/PREVISION_RENDER.md

    python ejecutar.py --simular     calcula y registra; no cambia ninguna previsión
    python ejecutar.py --publicar    además la guarda en demand_forecasts

Entorno: PREVISION_URL, PREVISION_CLAVE, PREVISION_TIENDA.
Salida: 0 bien · 1 falló (lo publicado antes sigue igual) · 2 mal configurado.

Un renglón JSON por paso, sin la clave ni datos personales.
"""
from __future__ import annotations

import argparse
import http.client
import json
import math
import os
import signal
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from urllib.parse import urlsplit

import motor

INTENTOS = 4
ESPERA = 2.0  # segundos; se duplica en cada intento
PLAZO_HTTP = 60
DIAS_SIN_VENTAS = 14
GUARDADA = ("published", "simulated", "skipped")


class Fallo(Exception):
    def __init__(self, codigo: str, mensaje: str, temporal: bool = False):
        super().__init__(mensaje)
        self.codigo, self.mensaje, self.temporal = codigo, mensaje, temporal


class SinRedirecciones(urllib.request.HTTPRedirectHandler):
    """Una redirección reenviaría la clave a otro servidor."""

    def redirect_request(self, *_):
        return None


_abrir = urllib.request.build_opener(SinRedirecciones).open


def registrar(evento: str, **datos) -> None:
    ahora = datetime.now(timezone.utc).isoformat(timespec="seconds")
    print(json.dumps({"hora": ahora, "evento": evento, **datos}, ensure_ascii=False), flush=True)


class Puerta:
    """La Edge Function `weekly-forecast`."""

    def __init__(self, url: str, clave: str):
        self.url, self.clave = url, clave

    def _una(self, cuerpo: bytes):
        peticion = urllib.request.Request(
            self.url, data=cuerpo, method="POST",
            headers={"Content-Type": "application/json", "User-Agent": "prevision-semanal/1",
                     "x-ebim-forecast-key": self.clave},
        )
        try:
            with _abrir(peticion, timeout=PLAZO_HTTP) as r:
                return json.load(r)["data"]
        except urllib.error.HTTPError as e:
            try:
                error = json.load(e)["error"]
                codigo, mensaje = str(error["code"]), str(error["message"])
            except (ValueError, KeyError, TypeError, OSError):
                codigo, mensaje = f"HTTP_{e.code}", "respuesta inesperada del servidor"
            raise Fallo(codigo, mensaje, e.code >= 500 or e.code == 429) from None
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as e:
            raise Fallo("SIN_CONEXION", type(e).__name__, True) from None

    def llamar(self, accion: str, intentos: int = INTENTOS, **datos):
        """Reintenta solo lo temporal. Todas las acciones se pueden repetir sin duplicar."""
        cuerpo = json.dumps({"action": accion, **datos}, allow_nan=False).encode()
        for intento in range(1, intentos + 1):
            try:
                return self._una(cuerpo)
            except Fallo as f:
                if not f.temporal or intento == intentos:
                    raise
                registrar("reintento", accion=accion, intento=intento, codigo=f.codigo)
                time.sleep(ESPERA * 2 ** (intento - 1))


def _numero(x: float) -> float | None:
    return round(x, 4) if math.isfinite(x) else None


def calcular(ds: dict, origen: str) -> dict:
    ultima = motor.ultima_venta(ds)
    if ultima is None or motor.a_dia(ds["today"]) - motor.a_dia(ultima) > DIAS_SIN_VENTAS:
        # Sin ventas recientes el promedio caería a cero y taparía una previsión buena.
        raise Fallo("VENTAS_DESACTUALIZADAS", f"última venta: {ultima or 'ninguna'}")
    bt = motor.backtest(ds)
    veredicto = motor.decidir(bt, origen)
    filas = motor.prever(ds, veredicto["modelo"])
    if not filas:
        raise Fallo("SIN_PRODUCTOS", "ningún producto cumple las reglas")
    return {
        "model_code": veredicto["modelo"],
        "period_start": ds["today"],
        "generated_at": ds["generated_at"],
        "rows": filas,
        "evaluation": {
            "decision": veredicto["decision"],
            "cortes": veredicto["cortes"],
            "cortes_ganados": veredicto["cortes_ganados"],
            "productos_medidos": veredicto["skus"],
            "mejora": _numero(veredicto["mejora"]),
            "error_referencia": _numero(bt["referencia"]["wape"]),
            "error_candidato": _numero(bt["candidato"]["wape"]),
            "sesgo_referencia": _numero(bt["referencia"]["sesgo"]),
            "sesgo_candidato": _numero(bt["candidato"]["sesgo"]),
        },
    }


def ejecutar(puerta: Puerta, tienda: str, publicar: bool) -> int:
    inicio = time.monotonic()
    run_id = str(uuid.uuid4())
    modo = "publicacion" if publicar else "simulacion"
    abierta = False
    try:
        if puerta.llamar("ping")["store"] != tienda:
            raise Fallo("TIENDA_DISTINTA", "la clave no es de la tienda de PREVISION_TIENDA")
        abierta = True  # antes de pedirla: si se pierde la respuesta, puede existir igual
        estado = puerta.llamar("start", run_id=run_id, publish=publicar,
                               code_version=os.environ.get("RENDER_GIT_COMMIT", "local")[:12])
        registrar("inicio", run_id=run_id, tienda=tienda, modo=modo, origen=estado["data_origin"])
        ds = puerta.llamar("dataset", run_id=run_id)
        if ds["store"]["slug"] != tienda:
            raise Fallo("TIENDA_DISTINTA", "los datos son de otra tienda")
        calculo = calcular(ds, estado["data_origin"])
        registrar("calculo", run_id=run_id, metodo=calculo["model_code"], desde=calculo["period_start"],
                  productos=len(calculo["rows"]), **calculo["evaluation"])
        fin = puerta.llamar("finish", run_id=run_id, **calculo)
    except (Exception, KeyboardInterrupt) as e:
        if isinstance(e, Fallo):
            f = e
        elif isinstance(e, KeyboardInterrupt):
            f = Fallo("CANCELADA", "el proceso recibió orden de parar")
        else:
            f = Fallo("ERROR_INTERNO", type(e).__name__)
        fin = _anotar_fallo(puerta, run_id, f) if abierta else None
        if fin is None or fin["status"] not in GUARDADA:
            registrar("fallo", run_id=run_id, modo=modo, codigo=f.codigo, mensaje=f.mensaje,
                      segundos=round(time.monotonic() - inicio, 1))
            return 1
        # Se guardó y solo se perdió la respuesta: cuenta como terminada.
    registrar("fin", run_id=run_id, modo=modo, estado=fin["status"], **fin["result"],
              segundos=round(time.monotonic() - inicio, 1))
    return 0


def _anotar_fallo(puerta: Puerta, run_id: str, f: Fallo) -> dict | None:
    try:
        return puerta.llamar("fail", intentos=2, run_id=run_id, code=f.codigo, message=f.mensaje[:300])
    except Fallo as g:
        if g.codigo != "EJECUCION_NO_ENCONTRADA":
            registrar("fallo_sin_anotar", run_id=run_id, codigo=g.codigo)
        return None


def configuracion() -> tuple[str, str, str]:
    nombres = ("PREVISION_URL", "PREVISION_CLAVE", "PREVISION_TIENDA")
    valores = [os.environ.get(n, "").strip() for n in nombres]
    faltan = [n for n, v in zip(nombres, valores) if not v]
    if faltan:
        raise Fallo("CONFIGURACION", "faltan " + ", ".join(faltan))
    partes = urlsplit(valores[0])
    local = partes.scheme == "http" and partes.hostname in ("localhost", "127.0.0.1")
    if partes.scheme != "https" and not local:
        raise Fallo("CONFIGURACION", "PREVISION_URL tiene que ser https")
    return valores[0], valores[1], valores[2]


def _cancelar(*_):
    raise KeyboardInterrupt


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Previsión semanal de ventas")
    modo = parser.add_mutually_exclusive_group(required=True)
    modo.add_argument("--simular", action="store_true", help="calcula y registra, sin publicar")
    modo.add_argument("--publicar", action="store_true", help="guarda la previsión en demand_forecasts")
    args = parser.parse_args(argv)
    try:
        url, clave, tienda = configuracion()
    except Fallo as f:
        registrar("fallo", codigo=f.codigo, mensaje=f.mensaje)
        return 2
    signal.signal(signal.SIGTERM, _cancelar)  # así avisa Render al cancelar
    return ejecutar(Puerta(url, clave), tienda, args.publicar)


if __name__ == "__main__":
    sys.exit(main())
