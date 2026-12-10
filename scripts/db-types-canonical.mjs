/**
 * Formato estable de `database.types.ts` (EBIM-STD-FE-001 · F-02).
 *
 * Cada versión de la CLI de Supabase escribe distinto: uniones en una línea o
 * en varias, nombres entre comillas o no, todas las columnas en una sola línea
 * (3.x). Así el archivo no se puede revisar en un diff y comparar texto da
 * falsos positivos. Las dos funciones de aquí pasan la salida por el compilador
 * de TypeScript, que imprime siempre igual: una propiedad por línea.
 *
 *  - `formatTypes`: lo que se escribe en el repo.
 *  - `canonicalTypes`: lo que se compara en CI. Además quita comentarios y
 *    `__InternalSupabase`, que depende de la versión de PostgREST de la base
 *    (local o remota) y no del esquema.
 */
import ts from 'typescript'

const IDENT = /^[A-Za-z_$][\w$]*$/

function print(text, { forCompare }) {
  const source = ts.createSourceFile('database.types.ts', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
  const normalize = (context) => {
    const visit = (node) => {
      if (ts.isPropertySignature(node) && node.name) {
        if (forCompare && ts.isIdentifier(node.name) && node.name.text === '__InternalSupabase') return undefined
        if (ts.isStringLiteral(node.name) && IDENT.test(node.name.text)) {
          const named = ts.factory.updatePropertySignature(
            node,
            node.modifiers,
            ts.factory.createIdentifier(node.name.text),
            node.questionToken,
            node.type,
          )
          return ts.visitEachChild(named, visit, context)
        }
      }
      return ts.visitEachChild(node, visit, context)
    }
    return (root) => ts.visitNode(root, visit)
  }
  const [clean] = ts.transform(source, [normalize]).transformed
  return ts.createPrinter({ removeComments: forCompare, newLine: ts.NewLineKind.LineFeed }).printFile(clean)
}

export const formatTypes = (text) => print(text, { forCompare: false })
export const canonicalTypes = (text) => print(text, { forCompare: true })
