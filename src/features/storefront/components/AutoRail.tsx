import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded'
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded'
import PauseRoundedIcon from '@mui/icons-material/PauseRounded'
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded'
import { Box } from '@mui/material'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '@/shared/i18n/i18n-context'

const CADA_MS = 3500
const quieto = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false

/**
 * Carrusel que avanza solo y, al llegar al final, vuelve al principio.
 *
 * Se detiene al apuntar, al enfocar, al tocar y con su botón de pausa (WCAG
 * 2.2.2); no arranca si el sistema pide menos movimiento. Las flechas no
 * desaparecen nunca: en el borde dan la vuelta.
 */
export function AutoRail({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const pista = useRef<HTMLDivElement | null>(null)
  const barra = useRef<HTMLSpanElement | null>(null)
  const [cabe, setCabe] = useState(true)
  const [encima, setEncima] = useState(false)
  const [pausado, setPausado] = useState(quieto)

  const medir = useCallback(() => {
    const nodo = pista.current
    if (!nodo) return
    setCabe(nodo.scrollWidth <= nodo.clientWidth + 4)
    if (barra.current && nodo.scrollWidth > 0) {
      barra.current.style.width = `${(nodo.clientWidth / nodo.scrollWidth) * 100}%`
      barra.current.style.left = `${(nodo.scrollLeft / nodo.scrollWidth) * 100}%`
    }
  }, [])

  // Sin lista de dependencias: los productos y los logotipos llegan después.
  useEffect(medir)
  useEffect(() => {
    const nodo = pista.current
    if (!nodo || typeof ResizeObserver !== 'function') return
    const observador = new ResizeObserver(medir)
    observador.observe(nodo)
    return () => observador.disconnect()
  }, [medir])

  const mover = useCallback((sentido: 1 | -1) => {
    const nodo = pista.current
    if (!nodo) return
    const fin = nodo.scrollWidth - nodo.clientWidth
    const pieza = nodo.querySelector<HTMLElement>('.eb-card, .sf-dep-brand')
    const siguiente = nodo.scrollLeft + sentido * ((pieza?.offsetWidth ?? nodo.clientWidth * 0.8) + 12)
    const destino =
      sentido > 0 ? (nodo.scrollLeft >= fin - 8 ? 0 : Math.min(siguiente, fin)) : nodo.scrollLeft <= 8 ? fin : Math.max(siguiente, 0)
    nodo.scrollTo?.({ left: destino, behavior: quieto() ? 'auto' : 'smooth' })
  }, [])

  useEffect(() => {
    if (pausado || encima || cabe) return
    const reloj = window.setInterval(() => mover(1), CADA_MS)
    return () => window.clearInterval(reloj)
  }, [pausado, encima, cabe, mover])

  return (
    <Box
      className="cx-rail"
      onMouseEnter={() => setEncima(true)}
      onMouseLeave={() => setEncima(false)}
      onTouchStart={() => setEncima(true)}
      onTouchEnd={() => setEncima(false)}
      onFocus={() => setEncima(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEncima(false)
      }}
    >
      <div ref={pista} className="cx-rail-track" onScroll={medir}>
        {children}
      </div>
      <div className="cx-rail-nav" hidden={cabe}>
        <span className="cx-rail-bar" aria-hidden>
          <span ref={barra} />
        </span>
        <button type="button" aria-label={t('store.scroll.prev')} onClick={() => mover(-1)}>
          <ChevronLeftRoundedIcon />
        </button>
        <button
          type="button"
          aria-label={t(pausado ? 'store.departments.play' : 'store.departments.pause')}
          onClick={() => setPausado(!pausado)}
        >
          {pausado ? <PlayArrowRoundedIcon /> : <PauseRoundedIcon />}
        </button>
        <button type="button" aria-label={t('store.scroll.next')} onClick={() => mover(1)}>
          <ChevronRightRoundedIcon />
        </button>
      </div>
    </Box>
  )
}
