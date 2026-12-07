import { describe, expect, it } from 'vitest'
import { buildBrandLogoPath } from '@/features/catalog/api/brandLogos'
import { publicBrandSchema } from './types'

const ID = '11111111-1111-4111-8111-111111111111'
const logo = (logo_url: string) =>
  publicBrandSchema.parse({ brand_id: ID, store_id: ID, code: 'm', name: 'M', logo_url }).logo_url

describe('logo de marca en la vitrina', () => {
  it('acepta la ruta que escribe el backoffice', () => {
    const ruta = buildBrandLogoPath({ organizationId: ID, companyId: ID, mimeType: 'image/png' })
    expect(logo(ruta)).toBe(ruta)
  })

  it('descarta lo que no es una ruta de marca', () => {
    for (const malo of [
      'javascript:alert(1)',
      'http://x.com/a.png',
      `${ID}/company/${ID}/otra/a.png`,
      `${ID}/company/${ID}/brands/../a.png`,
    ]) {
      expect(logo(malo)).toBeNull()
    }
  })
})
