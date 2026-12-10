import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { TenantCtx, type TenantContextValue } from '@/features/tenant/tenant-context'
import { useCan } from '@/features/tenant/useCan'
import { can as roleCan, type AppRole } from '@/shared/lib/roles'
import { CapabilitiesCtx, type CapabilitiesContextValue } from './capabilities-context'
import { useEntitlement } from './useEntitlement'

function tenantWith(role: AppRole | null) {
  const value = { role, can: (p: Parameters<typeof roleCan>[1]) => roleCan(role, p) } as unknown as TenantContextValue
  return ({ children }: { children: ReactNode }) => <TenantCtx.Provider value={value}>{children}</TenantCtx.Provider>
}

function capabilitiesWith(status: CapabilitiesContextValue['status'], active: readonly string[]) {
  const value: CapabilitiesContextValue = {
    status,
    context: null,
    has: (id) => status === 'ready' && active.includes(id),
    error: null,
    refetch: () => undefined,
  }
  return ({ children }: { children: ReactNode }) => <CapabilitiesCtx.Provider value={value}>{children}</CapabilitiesCtx.Provider>
}

describe('useCan (F-06)', () => {
  it('pregunta por permiso, con el mapa de roles de shared/lib/roles', () => {
    const { result } = renderHook(() => useCan(), { wrapper: tenantWith('catalog') })
    expect(result.current('catalog.write')).toBe(true)
    expect(result.current('tenant.manage')).toBe(false)
  })

  it('sin rol no hay permiso', () => {
    const { result } = renderHook(() => useCan(), { wrapper: tenantWith(null) })
    expect(result.current('catalog.write')).toBe(false)
  })
})

describe('useEntitlement (F-07)', () => {
  it('activo solo si la base lo resolvió', () => {
    const { result } = renderHook(() => useEntitlement('promotions'), { wrapper: capabilitiesWith('ready', ['promotions']) })
    expect(result.current).toEqual({ enabled: true, loading: false })
  })

  it('mientras carga dice «no», pero avisa que carga', () => {
    const { result } = renderHook(() => useEntitlement('promotions'), { wrapper: capabilitiesWith('loading', ['promotions']) })
    expect(result.current).toEqual({ enabled: false, loading: true })
  })

  it('no contratado', () => {
    const { result } = renderHook(() => useEntitlement('payments'), { wrapper: capabilitiesWith('ready', ['promotions']) })
    expect(result.current.enabled).toBe(false)
  })
})
