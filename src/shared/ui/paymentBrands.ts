import amex from './payment-logos/amex.svg'
import bbva from './payment-logos/bbva.svg'
import bcp from './payment-logos/bcp.svg'
import diners from './payment-logos/diners.svg'
import interbank from './payment-logos/interbank.svg'
import mastercard from './payment-logos/mastercard.svg'
import plin from './payment-logos/plin.png'
import scotiabank from './payment-logos/scotiabank.svg'
import visa from './payment-logos/visa.svg'
import yape from './payment-logos/yape.svg'

export interface PaymentMethodLike {
  code: string
  kind: string
  display_name: string
  instructions?: string | null
  accepts_yape?: boolean | null
  checkout_public_key?: string | null
}

export interface PaymentBrand {
  id: string
  label: string
  src: string
}

const MARCAS: readonly (PaymentBrand & { familia: 'wallet' | 'card' | 'bank'; re: RegExp })[] = [
  { id: 'yape', label: 'Yape', src: yape, familia: 'wallet', re: /\byape\b/i },
  { id: 'plin', label: 'Plin', src: plin, familia: 'wallet', re: /\bplin\b/i },
  { id: 'visa', label: 'Visa', src: visa, familia: 'card', re: /\bvisa\b/i },
  { id: 'mastercard', label: 'Mastercard', src: mastercard, familia: 'card', re: /\bmaster ?card\b/i },
  { id: 'amex', label: 'American Express', src: amex, familia: 'card', re: /\b(american express|amex)\b/i },
  { id: 'diners', label: 'Diners Club', src: diners, familia: 'card', re: /\bdiners\b/i },
  { id: 'bcp', label: 'BCP', src: bcp, familia: 'bank', re: /\bbcp\b/i },
  { id: 'interbank', label: 'Interbank', src: interbank, familia: 'bank', re: /\binterbank\b/i },
  { id: 'bbva', label: 'BBVA', src: bbva, familia: 'bank', re: /\bbbva\b/i },
  { id: 'scotiabank', label: 'Scotiabank', src: scotiabank, familia: 'bank', re: /\bscotiabank\b/i },
]

/**
 * Las marcas que el COMERCIO nombró en su medio de pago; nunca una supuesta.
 *
 * Anunciar una tarjeta que la tienda no acepta es un pedido que no se cobra, así
 * que «Tarjeta» a secas no enseña Visa: hay que haberla escrito. En las
 * instrucciones se buscan los bancos de una transferencia y las tarjetas; las
 * billeteras solo en el nombre o el código («envía tu Yape a…» no es el medio).
 */
export function paymentBrands(method: PaymentMethodLike): PaymentBrand[] {
  // Los códigos llevan `_`, que para `\b` es letra.
  const nombre = `${method.code} ${method.display_name}`.replace(/[_-]/g, ' ')
  const todo = `${nombre} ${method.instructions ?? ''}`
  return MARCAS.filter((marca) => {
    if (marca.re.test(nombre)) return true
    if (marca.familia === 'card') return method.kind !== 'bank_transfer' && marca.re.test(todo)
    if (marca.familia === 'bank') return method.kind === 'bank_transfer' && marca.re.test(todo)
    return marca.id === 'yape' && method.accepts_yape === true && Boolean(method.checkout_public_key)
  })
}
