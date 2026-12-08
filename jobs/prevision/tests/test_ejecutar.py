import contextlib
import copy
import io
import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

import ejecutar

CLAVE = "pf_" + "a" * 64
DATASET = json.loads((Path(__file__).parent / "paridad.json").read_text(encoding="utf-8"))["tendencia"]["dataset"]


class Servidor:
    """Hace de Edge Function. `respuestas[accion]` es una lista de (estado, cuerpo)."""

    def __init__(self, **respuestas):
        self.llamadas = []
        self.respuestas = {
            "ping": [(200, {"data": {"store": "s", "mode": "publish", "data_origin": "synthetic"}})],
            "start": [(200, {"data": {"status": "running", "data_origin": "synthetic"}})],
            "dataset": [(200, {"data": DATASET})],
            "finish": [(200, {"data": {"status": "published", "result": {"inserted": 3}}})],
            "fail": [(200, {"data": {"status": "failed", "result": None}})],
            **respuestas,
        }
        servidor = self

        class Manejador(BaseHTTPRequestHandler):
            def do_POST(self):
                cuerpo = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                servidor.llamadas.append((cuerpo, self.headers["x-ebim-forecast-key"]))
                cola = servidor.respuestas[cuerpo["action"]]
                estado, datos = cola.pop(0) if len(cola) > 1 else cola[0]
                self.send_response(estado)
                if estado == 307:
                    self.send_header("Location", datos)
                self.end_headers()
                if estado != 307:
                    self.wfile.write(json.dumps(datos).encode())

            def log_message(self, *_):
                pass

        self.http = HTTPServer(("127.0.0.1", 0), Manejador)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.http.server_port}/"

    def acciones(self):
        return [c["action"] for c, _ in self.llamadas]

    def cuerpo(self, accion):
        return next(c for c, _ in self.llamadas if c["action"] == accion)


class Proceso(unittest.TestCase):
    def correr(self, servidor, *args, **entorno):
        self.addCleanup(servidor.http.server_close)
        self.addCleanup(servidor.http.shutdown)
        salida = io.StringIO()
        variables = {"PREVISION_URL": servidor.url, "PREVISION_CLAVE": CLAVE, "PREVISION_TIENDA": "s", **entorno}
        with mock.patch.dict(os.environ, variables), mock.patch.object(ejecutar, "ESPERA", 0), \
                mock.patch("signal.signal"), contextlib.redirect_stdout(salida):
            codigo = ejecutar.main(list(args))
        self.assertNotIn(CLAVE, salida.getvalue())
        return codigo, [json.loads(linea) for linea in salida.getvalue().splitlines()]

    def test_publica_con_la_referencia(self):
        s = Servidor()
        codigo, log = self.correr(s, "--publicar")
        self.assertEqual(codigo, 0)
        self.assertEqual(s.acciones(), ["ping", "start", "dataset", "finish"])
        self.assertIs(s.cuerpo("start")["publish"], True)
        fin = s.cuerpo("finish")
        self.assertEqual(fin["model_code"], "weekly_avg4_v1")
        self.assertEqual(fin["evaluation"]["decision"], "recopilar_datos")
        self.assertGreater(len(fin["rows"]), 0)
        self.assertEqual(log[-1]["estado"], "published")

    def test_simular_no_pide_publicar(self):
        s = Servidor()
        self.assertEqual(self.correr(s, "--simular")[0], 0)
        self.assertIs(s.cuerpo("start")["publish"], False)

    def test_con_datos_reales_y_mejora_usa_el_candidato(self):
        s = Servidor(start=[(200, {"data": {"status": "running", "data_origin": "real"}})])
        self.assertEqual(self.correr(s, "--publicar")[0], 0)
        self.assertEqual(s.cuerpo("finish")["model_code"], "weekly_holt_v1")

    def test_reintenta_lo_temporal_con_la_misma_ejecucion(self):
        bien = (200, {"data": {"status": "published", "result": {"inserted": 3}}})
        s = Servidor(finish=[(503, {"error": {"code": "SERVICIO_NO_DISPONIBLE", "message": ""}}), bien])
        self.assertEqual(self.correr(s, "--publicar")[0], 0)
        cierres = [c for c, _ in s.llamadas if c["action"] == "finish"]
        self.assertEqual(len(cierres), 2)
        self.assertEqual(cierres[0], cierres[1])

    def test_no_reintenta_un_rechazo(self):
        s = Servidor(start=[(403, {"error": {"code": "PUBLICACION_NO_AUTORIZADA", "message": "no"}})],
                     fail=[(404, {"error": {"code": "EJECUCION_NO_ENCONTRADA", "message": ""}})])
        codigo, log = self.correr(s, "--publicar")
        self.assertEqual(codigo, 1)
        self.assertEqual(s.acciones(), ["ping", "start", "fail"])
        self.assertEqual(log[-1]["codigo"], "PUBLICACION_NO_AUTORIZADA")

    def test_si_falla_antes_de_publicar_no_llega_a_guardar(self):
        roto = copy.deepcopy(DATASET)
        del roto["movements"]
        s = Servidor(dataset=[(200, {"data": roto})])
        codigo, _ = self.correr(s, "--publicar")
        self.assertEqual(codigo, 1)
        self.assertNotIn("finish", s.acciones())
        self.assertEqual(s.cuerpo("fail")["code"], "ERROR_INTERNO")

    def test_ventas_viejas_no_tapan_la_prevision_anterior(self):
        for ds in ({**DATASET, "today": "2026-12-22"}, {**DATASET, "sales": []}):
            s = Servidor(dataset=[(200, {"data": ds})])
            self.assertEqual(self.correr(s, "--publicar")[0], 1)
            self.assertNotIn("finish", s.acciones())
            self.assertEqual(s.cuerpo("fail")["code"], "VENTAS_DESACTUALIZADAS")

    def test_clave_de_otra_tienda(self):
        s = Servidor()
        codigo, log = self.correr(s, "--publicar", PREVISION_TIENDA="otra")
        self.assertEqual((codigo, s.acciones()), (1, ["ping"]))
        self.assertEqual(log[-1]["codigo"], "TIENDA_DISTINTA")

    def test_si_se_guardo_y_se_perdio_la_respuesta_cuenta_como_hecho(self):
        s = Servidor(finish=[(502, {})], fail=[(200, {"data": {"status": "published", "result": {"inserted": 3}}})])
        codigo, log = self.correr(s, "--publicar")
        self.assertEqual((codigo, log[-1]["estado"]), (0, "published"))

    def test_una_redireccion_no_se_lleva_la_clave(self):
        otro = Servidor()
        self.addCleanup(otro.http.server_close)
        self.addCleanup(otro.http.shutdown)
        s = Servidor(ping=[(307, otro.url)])
        self.assertEqual(self.correr(s, "--simular")[0], 1)
        self.assertEqual(otro.llamadas, [])

    def test_configuracion_incompleta_o_insegura(self):
        s = Servidor()
        self.assertEqual(self.correr(s, "--simular", PREVISION_CLAVE="")[0], 2)
        for url in ("http://ejemplo.com/", "http://localhost.ejemplo.com/", "file:///x"):
            s = Servidor()
            self.assertEqual(self.correr(s, "--simular", PREVISION_URL=url)[0], 2)

    def test_hay_que_elegir_modo(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            ejecutar.main([])


if __name__ == "__main__":
    unittest.main()
