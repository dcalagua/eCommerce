import { z } from 'zod'
import { buildTextSearchFilter } from '@/shared/lib/search'
import { catalogClient } from '../api/client'
import { catalogErrorFromDb } from '../api/errors'
import type { VehicleRow } from './vehicleSheet'

const TABLE = 'vehicle_fitments'
/** La base admite 5000 filas por llamada; un libro más largo va en tandas. */
const BATCH = 2000

const rowSchema = z.object({
  id: z.string(),
  make: z.string(),
  model: z.string(),
  version: z.string(),
  year_from: z.number(),
  year_to: z.number(),
  width: z.string(),
  profile: z.string(),
  rim: z.string(),
  is_verified: z.boolean(),
})

/** La RLS limita a las sociedades del usuario; aquí se elige la ACTIVA. */
export async function fetchVehicles(input: { companyId: string; search: string; page: number; pageSize: number }) {
  let query = catalogClient()
    .from(TABLE)
    .select('id, make, model, version, year_from, year_to, width, profile, rim, is_verified', { count: 'exact' })
    .eq('company_id', input.companyId)
  const filter = buildTextSearchFilter(input.search, ['make', 'model', 'version'])
  if (filter) query = query.or(filter)
  const { data, error, count } = await query
    .order('make')
    .order('model')
    .order('year_from', { ascending: false })
    .order('id')
    .range(input.page * input.pageSize, (input.page + 1) * input.pageSize - 1)
  if (error) throw catalogErrorFromDb(error)
  return { rows: rowSchema.array().parse(data ?? []), total: count ?? 0 }
}

export async function importVehicles(rows: readonly VehicleRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const { error } = await catalogClient().rpc('import_vehicle_fitments', { p_rows: rows.slice(i, i + BATCH) })
    if (error) throw catalogErrorFromDb(error)
  }
}

export async function toggleVehicleVerified(row: { id: string; is_verified: boolean }): Promise<void> {
  const { error } = await catalogClient().from(TABLE).update({ is_verified: !row.is_verified }).eq('id', row.id)
  if (error) throw catalogErrorFromDb(error)
}

export async function deleteVehicle(id: string): Promise<void> {
  const { error } = await catalogClient().from(TABLE).delete().eq('id', id)
  if (error) throw catalogErrorFromDb(error)
}
