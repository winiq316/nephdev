/** JSX element factory for the guest `nephdev` module. Elements are plain data until rendered. */

export const NEPHDEV_ELEMENT = Symbol.for('nephdev.declarative.element')
export const Fragment = Symbol.for('nephdev.declarative.fragment')

export type NephdevProps = Record<string, unknown>
/** Loosely typed on purpose: author-facing prop types live in the published `nephdev` typings. */
export type NephdevComponent = (props: NephdevProps) => unknown
export type NephdevElementType = string | typeof Fragment | NephdevComponent

export type NephdevElement = {
  readonly $$typeof: typeof NEPHDEV_ELEMENT
  readonly type: NephdevElementType
  readonly props: NephdevProps
  readonly key: string | undefined
}

export function isNephdevElement(value: unknown): value is NephdevElement {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    value.$$typeof === NEPHDEV_ELEMENT
  )
}

function createElement(type: NephdevElementType, props: NephdevProps, key: unknown): NephdevElement {
  return Object.freeze({
    $$typeof: NEPHDEV_ELEMENT,
    type,
    props,
    key: key === undefined || key === null ? undefined : String(key)
  })
}

/** Automatic runtime (`jsx`/`jsxs`/`jsxDEV`): children arrive inside `props`. */
export function jsx(type: NephdevElementType, props: NephdevProps | null, key?: unknown): NephdevElement {
  const { key: propKey, ...rest } = props ?? {}
  return createElement(type, rest, key ?? propKey)
}

/** Classic runtime (`h`, `jsxFactory`): children arrive as trailing arguments. */
export function h(
  type: NephdevElementType,
  props: NephdevProps | null,
  ...children: unknown[]
): NephdevElement {
  const { key, ...rest } = props ?? {}
  if (children.length > 0) {
    rest.children = children.length === 1 ? children[0] : children
  }
  return createElement(type, rest, key)
}
