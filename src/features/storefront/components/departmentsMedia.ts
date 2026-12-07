/** La foto de una campaña: `https://` tal cual; una ruta del bucket, ya firmada. */
export function fuenteDeCampana(referencia: string | null, firmadas: Record<string, string>): string | null {
  if (!referencia) return null
  return /^https:\/\//i.test(referencia) ? referencia : (firmadas[referencia] ?? null)
}
