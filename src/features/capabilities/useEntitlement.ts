import type { CapabilityId } from '@/domain'
import { useCapabilities } from './capabilities-context'

export interface EntitlementState {
  /** ¿La sociedad activa tiene el módulo? `false` mientras carga o si falló: la duda es «no». */
  readonly enabled: boolean
  /** Para distinguir «todavía no sé» de «no lo tienes» (un guard de ruta, por ejemplo). */
  readonly loading: boolean
}

/**
 * ¿La cuenta CONTRATÓ este módulo? (EBIM-STD-FE-001 · F-07)
 *
 * Lee el snapshot que la base ya resolvió con el contexto del hub
 * (`useCapabilities`): entitlement + `app_active` + flags. No decide nada por
 * su cuenta; la autoridad es `ebim.has_capability` dentro de las policies.
 *
 * Sin `limit`/`used`: el contrato de plataforma no entrega cupos por módulo.
 * El único cupo que existe, el de IA, se lee con `useAiEntitlement`.
 */
export function useEntitlement(capability: CapabilityId): EntitlementState {
  const { has, status } = useCapabilities()
  return { enabled: has(capability), loading: status === 'loading' }
}
