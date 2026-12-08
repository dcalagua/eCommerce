import json
import math
import unittest
from pathlib import Path

import motor

CASOS = json.loads((Path(__file__).parent / "paridad.json").read_text(encoding="utf-8"))


class Paridad(unittest.TestCase):
    """Los mismos resultados que `scripts/prevision/nucleo.ts`."""

    def igual(self, a, b, donde=""):
        if isinstance(b, dict):
            for k in b:
                self.igual(a[k], b[k], f"{donde}.{k}")
        elif isinstance(b, list):
            self.assertEqual(len(a), len(b), donde)
            for i, (x, y) in enumerate(zip(a, b)):
                self.igual(x, y, f"{donde}[{i}]")
        elif b is None:
            self.assertTrue(a is None or not math.isfinite(a), donde)
        elif isinstance(b, (int, float)):
            self.assertAlmostEqual(a, b, places=9, msg=donde)
        else:
            self.assertEqual(a, b, donde)

    def test_mismo_resultado(self):
        self.assertEqual(set(CASOS), {"tendencia", "estable"})
        for nombre, caso in CASOS.items():
            ds, esperado = caso["dataset"], caso["esperado"]
            bt = motor.backtest(ds)
            actual = {
                **bt,
                "real": motor.decidir(bt, "real"),
                "sintetico": motor.decidir(bt, "synthetic"),
                "filas": {m: motor.prever(ds, m) for m in (motor.REFERENCIA, motor.CANDIDATO)},
            }
            self.igual(actual, esperado, nombre)


class Decision(unittest.TestCase):
    def test_con_datos_sinteticos_siempre_la_referencia(self):
        bt = motor.backtest(CASOS["tendencia"]["dataset"])
        self.assertEqual(motor.decidir(bt, "real")["modelo"], motor.CANDIDATO)
        self.assertEqual(motor.decidir(bt, "synthetic")["modelo"], motor.REFERENCIA)

    def test_sin_historial_la_referencia(self):
        vacio = {**CASOS["estable"]["dataset"], "sales": []}
        veredicto = motor.decidir(motor.backtest(vacio), "real")
        self.assertEqual((veredicto["decision"], veredicto["modelo"]), ("recopilar_datos", motor.REFERENCIA))


if __name__ == "__main__":
    unittest.main()
