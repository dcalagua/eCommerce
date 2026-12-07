import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
import { normalizeHomeLayout, sanitizeHomeLayout } from '@/features/storefront/theme/presets'
import { blockHref, inkOver, sanitizeHomeBlocks } from '@/features/storefront/theme/blocks'
import { I18nProvider } from '@/shared/i18n/I18nProvider'
import { FeedbackProvider } from '@/shared/ui/FeedbackProvider'
import { HomeBlocksEditor } from './HomeBlocksEditor'
import { toForm, type StoreFormValues } from './types'

let ultimo: StoreFormValues['home_layout']

function Taller() {
  const form = useForm<StoreFormValues>({
    defaultValues: { ...toForm('Tienda', null), home_layout: { version: 3, sections: [], custom: true, blocks: [] } },
  })
  ultimo = form.watch('home_layout')
  return <HomeBlocksEditor form={form} organizationId={null} storeId={null} />
}

const pintar = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initial="es">
        <FeedbackProvider>
          <Taller />
        </FeedbackProvider>
      </I18nProvider>
    </QueryClientProvider>,
  )

const agregar = async (user: ReturnType<typeof userEvent.setup>, nombre: RegExp) => {
  await user.click(screen.getByRole('button', { name: 'Agregar bloque' }))
  await user.click(within(screen.getByRole('menu')).getByText(nombre))
}
const tipos = () => (ultimo.blocks ?? []).map((b) => b.type)

describe('el armador de la portada', () => {
  it('agrega, escribe, repite, ordena, oculta y elimina bloques', async () => {
    const user = userEvent.setup()
    pintar()
    expect(screen.getByText('Tu portada está en blanco')).toBeInTheDocument()

    await agregar(user, /^Banner$/)
    const titulo = screen.getByRole('textbox', { name: 'Título' })
    await user.clear(titulo)
    await user.type(titulo, 'Gran venta de fin')
    expect(ultimo.blocks?.[0]?.settings.title).toBe('Gran venta de fin')

    await agregar(user, /^Productos$/)
    expect(tipos()).toEqual(['banner', 'products'])

    // Las flechas hacen lo mismo que arrastrar.
    await user.click(screen.getByRole('button', { name: 'Subir: Productos (2)' }))
    expect(tipos()).toEqual(['products', 'banner'])

    await user.click(screen.getByRole('button', { name: 'Duplicar: Productos (1)' }))
    expect(tipos()).toEqual(['products', 'products', 'banner'])
    expect(new Set(ultimo.blocks?.map((b) => b.id)).size).toBe(3)

    await user.click(screen.getByRole('checkbox', { name: 'Mostrar: Productos (1)' }))
    expect(ultimo.blocks?.[0]?.enabled).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Eliminar: Productos (2)' }))
    expect(tipos()).toEqual(['products', 'banner'])
  }, 20_000)

  it('empieza con un ejemplo que se puede guardar tal cual', async () => {
    const user = userEvent.setup()
    pintar()
    await user.click(screen.getByRole('button', { name: 'Empezar con un ejemplo' }))
    expect(tipos()).toEqual(['banner', 'categories', 'products', 'brands', 'benefits'])
    expect(sanitizeHomeLayout(ultimo).blocks).toEqual(ultimo.blocks)
  })
})

describe('los bloques guardados', () => {
  it('se conservan al volver a un tema y no aparecen donde no los hay', () => {
    const blocks = [{ id: 'a', type: 'text' as const, enabled: true, settings: { title: 'Hola' } }]
    expect(sanitizeHomeLayout({ version: 3, sections: [], custom: false, blocks })).toMatchObject({ version: 3, custom: false, blocks })
    expect(normalizeHomeLayout({ version: 1, sections: [] })).not.toHaveProperty('blocks')
  })

  it('descartan lo que no está en el contrato', () => {
    expect(
      sanitizeHomeBlocks([
        { id: 'a', type: 'html', settings: {} },
        { id: 'b', type: 'text', settings: { href: 'javascript:alert(1)', background: 'url(x)', title: '<b>Hola', columns: 99 } },
        { id: 'b', type: 'text', settings: {} },
        null,
      ]),
    ).toEqual([{ id: 'b', type: 'text', enabled: true, settings: { title: 'b>Hola', columns: 6 } }])
  })

  it('enlazan dentro de la tienda y eligen una tinta legible', () => {
    expect(blockHref('?ver=todo', 'jch')).toBe('/s/jch?ver=todo')
    expect(blockHref('//otro.com', 'jch')).toBeNull()
    expect(inkOver('#172a68')).toBe('#ffffff')
    expect(inkOver('#ffd500')).toBe('#14171c')
  })
})
