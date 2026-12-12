// No `node:module` import here: `nephdev plugin test` loads this on Node 20.6, which has no registerHooks.

export const isNephdevSpecifier = (specifier: string): boolean =>
  specifier === 'nephdev' || specifier.startsWith('nephdev/')

/** Why a worker cannot import `nephdev` at run time; `nephdev plugin test` says the same. */
export function pluginWorkerNephdevImportMessage(specifier: string): string {
  return `cannot import "${specifier}" at run time: it only provides types. Write \`import type { NephdevWorkerApi } from 'nephdev/worker'\` and use the \`nephdev\` object passed to activate(nephdev).`
}
