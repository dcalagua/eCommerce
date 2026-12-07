/** La hoja «Vehículos»: cabeceras y lectura. Puro, sin Excel ni red. */
export const VEHICLE_HEADERS = [
  'Marca',
  'Modelo',
  'Versión',
  'Desde',
  'Hasta',
  'Ancho',
  'Perfil',
  'Aro',
  'Comprobada',
] as const
type Header = (typeof VEHICLE_HEADERS)[number]

const OPTIONAL: ReadonlySet<Header> = new Set<Header>(['Versión', 'Perfil', 'Comprobada'])

export interface VehicleRow {
  make: string
  model: string
  version: string
  year_from: number
  year_to: number
  width: string
  profile: string
  rim: string
  is_verified: boolean
}

export interface VehicleSheetResult {
  rows: VehicleRow[]
  /** Filas del Excel (empezando en 1) que no se pueden cargar. */
  badRows: number[]
  missingHeaders: string[]
}

const text = (value: unknown) => String(value ?? '').trim()
const plain = (value: unknown) => text(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const between = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max

export function parseVehicleSheet(data: readonly (readonly unknown[])[]): VehicleSheetResult {
  const header = (data[0] ?? []).map(plain)
  const column = (name: Header) => header.indexOf(plain(name))
  const missingHeaders = VEHICLE_HEADERS.filter((name) => !OPTIONAL.has(name) && column(name) < 0)
  if (missingHeaders.length > 0) return { rows: [], badRows: [], missingHeaders }

  const rows: VehicleRow[] = []
  const badRows: number[] = []
  data.slice(1).forEach((cells, index) => {
    if (cells.every((cell) => text(cell) === '')) return
    const get = (name: Header) => (column(name) < 0 ? '' : text(cells[column(name)]))
    const row: VehicleRow = {
      make: get('Marca'),
      model: get('Modelo'),
      version: get('Versión'),
      year_from: Number(get('Desde')),
      year_to: Number(get('Hasta')),
      width: get('Ancho'),
      profile: get('Perfil'),
      rim: get('Aro').toUpperCase().replace(/^R/, ''),
      is_verified: ['si', 'x', '1', 'true'].includes(plain(get('Comprobada'))),
    }
    const valid =
      between(row.make.length, 1, 60) &&
      between(row.model.length, 1, 80) &&
      row.version.length <= 80 &&
      between(row.year_from, 1950, 2100) &&
      between(row.year_to, row.year_from, 2100) &&
      /^\d{1,3}(\.\d{1,2})?$/.test(row.width) &&
      /^(\d{1,3}(\.\d{1,2})?)?$/.test(row.profile) &&
      /^\d{1,2}(\.\d{1,2})?C?$/.test(row.rim)
    if (valid) rows.push(row)
    else badRows.push(index + 2)
  })
  return { rows, badRows, missingHeaders: [] }
}
