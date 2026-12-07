import { beforeEach, describe, expect, it } from 'vitest'
import { parseVehicleSheet } from '@/features/catalog/pim/vehicleSheet'
import { MAX_RECENT, forgetViewed, readRecent, rememberViewed } from './recentlyViewed'
import { fitmentSelection, sizesForYear, yearsOf, type Fitment } from './vehicleFinder'

const fit = (over: Partial<Fitment> = {}): Fitment => ({
  version: '', year_from: 2018, year_to: 2020, width: '185', profile: '60', rim: '15', verified: false, ...over,
})
const facet = (code: string, names: string[]) => ({
  code,
  name: code,
  values: names.map((name) => ({ code: `v-${name}`, name, count: 1 })),
})
const ATTRS = {
  width: facet('ancho', ['185', '7.50']),
  profile: facet('perfil', ['60', '65']),
  rim: facet('aro', ['15', 'R16']),
}

describe('medida por vehículo', () => {
  it('traduce la medida a los atributos del catálogo', () => {
    expect(fitmentSelection(ATTRS, fit())).toEqual({ ancho: ['v-185'], perfil: ['v-60'], aro: ['v-15'] })
    expect(fitmentSelection(ATTRS, fit({ width: '7.5', profile: '', rim: '16' }))).toEqual({
      ancho: ['v-7.50'],
      aro: ['v-R16'],
    })
  })

  it('nunca ofrece una medida parecida: si falta una parte, no hay', () => {
    expect(fitmentSelection(ATTRS, fit({ profile: '55' }))).toBeNull()
    expect(fitmentSelection(ATTRS, fit({ rim: '17' }))).toBeNull()
    expect(fitmentSelection({ ...ATTRS, profile: null }, fit())).toBeNull()
  })

  it('años y medidas sin repetir', () => {
    const list = [fit({ version: 'GLI' }), fit({ version: 'XLI' }), fit({ year_from: 2021, year_to: 2021, rim: '16' })]
    expect(yearsOf(list)).toEqual([2021, 2020, 2019, 2018])
    expect(sizesForYear(list, 2019)).toHaveLength(1)
    expect(sizesForYear(list, 2019)[0]?.version).toBe('GLI, XLI')
  })
})

describe('hoja de vehículos', () => {
  const HEAD = ['MARCA', 'modelo', 'Version', 'Desde', 'Hasta', 'Ancho', 'Perfil', 'Aro', 'Comprobada']

  it('lee la hoja y señala las filas malas', () => {
    const result = parseVehicleSheet([
      HEAD,
      ['Kia', 'Rio', null, 2018, 2022, 185, 65, 'R15', 'Sí'],
      [null],
      ['Kia', '', '', 2018, 2022, 185, 65, 15],
    ])
    expect(result.rows).toEqual([
      { make: 'Kia', model: 'Rio', version: '', year_from: 2018, year_to: 2022, width: '185', profile: '65', rim: '15', is_verified: true },
    ])
    expect(result.badRows).toEqual([4])
  })

  it('dice qué columnas faltan', () => {
    expect(parseVehicleSheet([['Marca', 'Modelo']]).missingHeaders).toEqual(['Desde', 'Hasta', 'Ancho', 'Aro'])
  })
})

describe('lo último que viste', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  beforeEach(() => localStorage.clear())

  it('lo más nuevo primero, sin repetir y con tope; cada tienda lo suyo', () => {
    for (let n = 0; n < 20; n++) rememberViewed('a', id(n))
    rememberViewed('a', id(15))
    expect(readRecent('a')).toHaveLength(MAX_RECENT)
    expect(readRecent('a').slice(0, 2)).toEqual([id(15), id(19)])
    expect(readRecent('b')).toEqual([])
    forgetViewed('a')
    expect(readRecent('a')).toEqual([])
  })

  it('un almacenamiento manipulado no rompe la consulta', () => {
    localStorage.setItem('ebim.recent.a', JSON.stringify(['x),or', 3, id(1)]))
    expect(readRecent('a')).toEqual([id(1)])
    localStorage.setItem('ebim.recent.a', '{')
    expect(readRecent('a')).toEqual([])
  })
})
