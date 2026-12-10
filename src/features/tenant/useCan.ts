import type { Permission } from '@/shared/lib/roles'
import { useTenant } from './tenant-context'

/**
 * ¿El rol de la sesión puede hacer esto? (EBIM-STD-FE-001 · F-06)
 *
 * Es EXPERIENCIA, no seguridad: decide qué botón se muestra. La misma regla
 * vive en el servidor —RLS con `ebim.has_role`, las RPC y las Edge
 * Functions con `_shared/roles.ts`—, que la vuelve a validar aunque alguien
 * fuerce la llamada desde la consola. Un permiso nuevo en `ROLE_PERMISSIONS`
 * sin su par en el servidor no se aprueba.
 *
 * Los componentes preguntan por PERMISO, nunca por el nombre del rol: así el
 * mapa rol → permisos vive en un solo sitio (`shared/lib/roles.ts`).
 */
export function useCan(): (permission: Permission) => boolean {
  return useTenant().can
}
