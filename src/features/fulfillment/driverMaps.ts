export const texto = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** El punto exacto si el comprador lo marcó; si no, la dirección escrita. */
export function mapsUrl(address: Record<string, unknown>): string | null {
  const { latitude, longitude } = address
  const query =
    typeof latitude === 'number' && typeof longitude === 'number'
      ? `${latitude},${longitude}`
      : [texto(address.address), texto(address.city), texto(address.region)].filter(Boolean).join(', ')
  return query ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}` : null
}
