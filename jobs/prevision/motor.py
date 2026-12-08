"""Motor de la previsión semanal. Puro: recibe el dataset y devuelve cifras.

Es el mismo cálculo que `scripts/prevision/nucleo.ts` (la herramienta de análisis).
`tests/paridad.json` fija los resultados de los dos: si cambia una regla en un lado
y no en el otro, falla una prueba. Solo biblioteca estándar.

Un CORTE es el primer día que se prevé: se conoce todo lo anterior y nada más.
"""
from __future__ import annotations

import math
from bisect import bisect_right
from datetime import date

REFERENCIA = "weekly_avg4_v1"
CANDIDATO = "weekly_holt_v1"

SEMANAS_MINIMAS = 8
SEMANAS_CON_VENTA = 4
VENTANA = 26
MEJORA_MINIMA = 0.05
CORTES_GANADOS = 2 / 3
SESGO_EXTRA = 0.02
CORTES_MINIMOS = 8
SKUS_MINIMOS = 20

FI = 0.9
REJILLA = [(a, b) for a in (0.1, 0.2, 0.3, 0.5) for b in (0.0, 0.1, 0.2)]


def a_dia(fecha: str) -> int:
    return date.fromisoformat(fecha[:10]).toordinal()


def a_fecha(dia: int) -> str:
    return date.fromordinal(dia).isoformat()


class Producto:
    def __init__(self, datos: dict, ventas: list, libro):
        self.id = datos["id"]
        self.kind = datos["kind"]
        self.status = datos["status"]
        self.component = datos["component"]
        self.ventas = ventas  # (día, día de cancelación | inf, unidades)
        self.libro = libro  # (desde, [(días, saldos)], días con saldo positivo) | None
        self._sin: dict[int, bool] = {}

    def existencia(self, dia: int) -> float:
        total = 0.0
        for dias, saldos in self.libro[1]:
            i = bisect_right(dias, dia)
            total += saldos[i - 1] if i else 0.0
        return total

    def _dia_sin_stock(self, dia: int) -> bool:
        if dia not in self._sin:
            self._sin[dia] = (
                self.existencia(dia - 1) <= 0 and self.existencia(dia) <= 0 and dia not in self.libro[2]
            )
        return self._sin[dia]

    def dias_sin_stock(self, desde: int, hasta: int):
        if self.libro is None or desde - 1 < self.libro[0]:
            return None
        return sum(self._dia_sin_stock(d) for d in range(desde, hasta + 1))


def _libro(niveles: list, movimientos: dict):
    """Solo se da por bueno si cuadra entero; a medias inventaría quiebres."""
    if not niveles:
        return None
    desde = -math.inf
    series, positivos = [], set()
    for nivel, actual in niveles:
        asientos = movimientos.get(nivel)
        if not asientos:
            return None
        dias, saldos, previo = [], [], None
        for instante, cantidad, despues in asientos:
            if previo is not None and abs(previo + cantidad - despues) > 1e-6:
                return None
            previo = despues
            dia = a_dia(instante)
            dias.append(dia)
            saldos.append(despues)
            if despues > 0:
                positivos.add(dia)
        if abs(previo - actual) > 1e-6:
            return None
        desde = max(desde, dias[0])
        series.append((dias, saldos))
    return desde, series, positivos


def indexar(ds: dict) -> list[Producto]:
    ventas: dict[str, list] = {}
    for pid, dia, cancelada, unidades, *_ in ds["sales"]:
        ventas.setdefault(pid, []).append((a_dia(dia), a_dia(cancelada) if cancelada else math.inf, unidades))
    movimientos: dict[str, list] = {}
    for nivel, instante, cantidad, despues in ds["movements"]:
        movimientos.setdefault(nivel, []).append((instante, cantidad, despues))
    niveles: dict[str, list] = {}
    for nivel, pid, actual in ds["levels"]:
        niveles.setdefault(pid, []).append((nivel, actual))
    compartido = any(w["shared"] for w in ds["warehouses"])
    return [
        Producto(p, ventas.get(p["id"], []), None if compartido else _libro(niveles.get(p["id"], []), movimientos))
        for p in ds["products"]
    ]


def _por_semana(p: Producto, corte: int) -> tuple[list[float], float]:
    """Unidades de cada semana hacia atrás (0 = la última) y día de la primera venta.

    Un pedido cancelado el día del corte o después, entonces todavía era venta.
    """
    semanas = [0.0] * VENTANA
    primera = math.inf
    for dia, cancelada, unidades in p.ventas:
        if dia < corte and cancelada >= corte:
            primera = min(primera, dia)
            k = (corte - 1 - dia) // 7
            if k < VENTANA:
                semanas[k] += unidades
    return semanas, primera


def elegible(p: Producto, corte: int) -> bool:
    if p.kind != "simple" or p.component:
        return False
    semanas, primera = _por_semana(p, corte)
    con_venta = sum(u > 0 for u in semanas[:SEMANAS_MINIMAS])
    return corte - 7 * SEMANAS_MINIMAS >= primera and con_venta >= SEMANAS_CON_VENTA


def referencia(p: Producto, corte: int) -> float:
    """Promedio de las últimas 4 semanas."""
    return sum(_por_semana(p, corte)[0][:4]) / 4


def _serie(p: Producto, corte: int) -> list[float]:
    """Semanas de la más vieja a la más nueva; las de quiebre, corregidas o fuera."""
    semanas, primera = _por_semana(p, corte)
    salida = []
    for k in range(1, VENTANA + 1):
        desde = corte - 7 * k
        if desde < primera:
            break
        unidades = semanas[k - 1]
        sin = p.dias_sin_stock(desde, desde + 6) or 0
        if sin == 0:
            salida.append(unidades)
        elif sin <= 3:
            salida.append(unidades * 7 / (7 - sin))
    salida.reverse()
    return salida


def _holt(x: list[float], alfa: float, beta: float) -> tuple[float, float]:
    """Previsión y error a un paso dentro del historial."""
    if len(x) < 5:
        return math.nan, 0.0
    nivel = (x[0] + x[1] + x[2] + x[3]) / 4
    pendiente = error = 0.0
    for valor in x[4:]:
        previsto = nivel + FI * pendiente
        error += abs(valor - max(0.0, previsto))
        previo = nivel
        nivel = alfa * valor + (1 - alfa) * previsto
        pendiente = beta * (nivel - previo) + (1 - beta) * FI * pendiente
    return max(0.0, nivel + FI * pendiente), error


def candidato(productos: list[Producto], corte: int) -> dict[str, float]:
    """Holt amortiguado; los parámetros se eligen para toda la tienda y solo con el pasado."""
    series = [(p, _serie(p, corte)) for p in productos]
    mejor, menor = REJILLA[0], math.inf
    for parametros in REJILLA:
        error = sum(_holt(x, *parametros)[1] for _, x in series)
        if error < menor - 1e-9:
            menor, mejor = error, parametros
    salida = {}
    for p, x in series:
        previsto = _holt(x, *mejor)[0]
        salida[p.id] = referencia(p, corte) if math.isnan(previsto) else previsto
    return salida


def _medir(pares: list[tuple[float, float]]) -> dict:
    """wape = error absoluto / unidades reales; sesgo + sobreestima, − subestima."""
    suma = sum(r for _, r in pares)
    return {
        "n": len(pares),
        "wape": sum(abs(x - r) for x, r in pares) / suma if suma else math.nan,
        "sesgo": sum(x - r for x, r in pares) / suma if suma else math.nan,
    }


def backtest(ds: dict, n: int = 16) -> dict:
    """`n` cortes semanales sin solaparse; fuera las semanas con quiebre."""
    hoy = a_dia(ds["today"])
    productos = indexar(ds)
    cortes, todos, skus = [], [], set()
    for i in range(n, 0, -1):
        corte = hoy - 7 * i
        lista = [p for p in productos if elegible(p, corte)]
        cifras = candidato(lista, corte)
        filas = []
        for p in lista:
            if (p.dias_sin_stock(corte, corte + 6) or 0) > 0:
                continue
            real = sum(u for d, c, u in p.ventas if corte <= d <= corte + 6 and c == math.inf)
            filas.append((referencia(p, corte), cifras[p.id], real))
            skus.add(p.id)
        if not filas:
            continue
        todos += filas
        cortes.append({
            "corte": a_fecha(corte),
            "n": len(filas),
            "referencia": _medir([(r, v) for r, _, v in filas]),
            "candidato": _medir([(c, v) for _, c, v in filas]),
        })
    return {
        "cortes": cortes,
        "referencia": _medir([(r, v) for r, _, v in todos]),
        "candidato": _medir([(c, v) for _, c, v in todos]),
        "skus": len(skus),
    }


def decidir(bt: dict, origen: str) -> dict:
    """El candidato solo publica si gana con claridad Y con ventas reales."""
    ref, cand, cortes = bt["referencia"], bt["candidato"], bt["cortes"]
    # Con la referencia sin error no hay nada que mejorar.
    mejora = (ref["wape"] - cand["wape"]) / ref["wape"] if ref["wape"] else math.nan
    ganados = sum(c["candidato"]["wape"] < c["referencia"]["wape"] for c in cortes)
    gana = (
        mejora >= MEJORA_MINIMA
        and ganados / len(cortes) >= CORTES_GANADOS
        and abs(cand["sesgo"]) <= abs(ref["sesgo"]) + SESGO_EXTRA
    ) if cortes else False
    bastan = len(cortes) >= CORTES_MINIMOS and bt["skus"] >= SKUS_MINIMOS
    if origen != "real" or not bastan:
        decision = "recopilar_datos"
    else:
        decision = "promover" if gana else "conservar_referencia"
    return {
        "decision": decision,
        "modelo": CANDIDATO if decision == "promover" else REFERENCIA,
        "mejora": mejora,
        "cortes": len(cortes),
        "cortes_ganados": ganados,
        "skus": bt["skus"],
    }


def prever(ds: dict, modelo: str) -> list[dict]:
    """Lo que se publicaría hoy."""
    corte = a_dia(ds["today"])
    lista = [p for p in indexar(ds) if p.status == "published" and elegible(p, corte)]
    cifras = candidato(lista, corte) if modelo == CANDIDATO else {p.id: referencia(p, corte) for p in lista}
    return [{"product_id": p.id, "quantity": math.floor(cifras[p.id] * 1000 + 0.5) / 1000} for p in lista]


def ultima_venta(ds: dict) -> str | None:
    """Día de la venta no cancelada más reciente."""
    return max((dia for _, dia, cancelada, *_ in ds["sales"] if not cancelada and dia <= ds["today"]), default=None)
