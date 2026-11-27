/**
 * Browser-only: rewrites a figure's `<style>` so it can live in the page.
 *
 * A figure used to hide in a shadow root; now it is part of the prose DOM, so
 * its CSS has to be fenced instead. `@layer figure` puts it below the app's own
 * unlayered rules, and `@scope` stops it matching anything outside the figure.
 * Prose styles still flow in, which is the point.
 *
 * The browser's own parser does the reading (`CSSStyleSheet`), not a regex: CSS
 * has strings, comments, escapes and nesting that regexes get wrong. It does not
 * exist in Node, which is why this lives apart from the hast transform.
 */

import { cssIsSafe } from './figureHtml.ts'

/** Rules that cannot sit inside `@scope` and are global by nature. */
const HOISTED = /^@(?:font-face|property)\b/i

/** Selectors that mean "the whole page" in a stand-alone document. */
const PAGE_SELECTOR = /(^|[\s>+~(,])(?::root|html|body)(?![\w-])/gi

function escapeIdent(value: string) {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Splits on commas that are not inside parentheses, brackets or strings. */
function splitSelectors(selector: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '\\') i++
    else if (char === '(' || char === '[') depth++
    else if (char === ')' || char === ']') depth--
    else if (char === ',' && depth === 0) {
      parts.push(selector.slice(start, i))
      start = i + 1
    }
  }
  parts.push(selector.slice(start))
  return parts
}

function scopeSelector(selector: string, figId: string): string {
  return splitSelectors(selector)
    .map((part) =>
      part
        .trim()
        // `body` has no meaning inside a figure; the figure root is the closest
        // thing, so a model's page-level rules style the figure itself.
        .replace(PAGE_SELECTOR, '$1:scope')
        // `html body` would otherwise become `:scope :scope`, which matches nothing.
        .replace(/:scope(?:\s+:scope)+/g, ':scope')
        // Ids are prefixed in the markup, so the selectors must follow.
        .replace(/#((?:[\w-]|[^\x00-\x7f]|\\.)+)/g, (_, name: string) => `#${figId}-${name}`)
    )
    .join(', ')
}

/** `url(#x)` points at an id the markup has just had prefixed. */
function prefixUrlRefs(css: string, figId: string) {
  return css.replace(
    /url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g,
    (_, quote: string, name: string) => `url(${quote}#${figId}-${name}${quote})`
  )
}

export function scopeCss(css: string, figId: string): string {
  let sheet: CSSStyleSheet
  try {
    sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
  } catch {
    // A stream is routinely cut mid-rule; showing nothing beats throwing.
    return ''
  }

  const outside: string[] = []
  const inside: string[] = []
  const renamed = new Map<string, string>()

  // Keyframe names are page-global, so two figures both writing `@keyframes
  // spin` would overwrite each other. Collect them first: the rule using a name
  // may come before the rule defining it.
  const collect = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSKeyframesRule) {
        renamed.set(rule.name, escapeIdent(`${figId}-${rule.name}`))
      } else if ('cssRules' in rule) {
        collect((rule as CSSGroupingRule).cssRules)
      }
    }
  }
  collect(sheet.cssRules)

  const serialize = (rule: CSSRule): string => {
    const text = rule.cssText

    // A scoped selector limits what a rule *matches*, not where its element
    // ends up: `position: fixed` inside a figure still covers the window, and
    // `url(https://…)` still fetches. Grouping rules are left to their children
    // so one bad declaration does not discard a whole @media block.
    if ((rule instanceof CSSStyleRule || rule instanceof CSSKeyframesRule) && !cssIsSafe(text))
      return ''

    if (rule instanceof CSSKeyframesRule) {
      const name = renamed.get(rule.name) ?? escapeIdent(rule.name)
      // @keyframes is not allowed inside @scope, so it leaves the scope.
      outside.push(`@keyframes ${name}{${Array.from(rule.cssRules, (r) => r.cssText).join('')}}`)
      return ''
    }
    if (HOISTED.test(text)) {
      outside.push(text)
      return ''
    }
    // A figure may not pull in remote CSS, and a bare layer-order statement
    // would reorder the app's own layers.
    if (/^@import\b/i.test(text) || (/^@layer\b/i.test(text) && !text.includes('{'))) return ''

    if (rule instanceof CSSStyleRule) {
      const selector = scopeSelector(rule.selectorText, figId)
      // Everything after the selector (declarations and nested rules) is kept
      // exactly as the browser serialised it.
      const body = text.startsWith(rule.selectorText) ? text.slice(rule.selectorText.length) : null
      return body === null ? text : `${selector}${body}`
    }

    if ('cssRules' in rule) {
      // @media, @supports, @container: keep the condition, scope what is inside.
      const open = text.indexOf('{')
      if (open < 0) return text
      const children = Array.from((rule as CSSGroupingRule).cssRules, serialize).join('')
      return `${text.slice(0, open)}{${children}}`
    }
    return text
  }

  for (const rule of Array.from(sheet.cssRules)) inside.push(serialize(rule))

  let body = prefixUrlRefs(inside.join(''), figId)
  if (renamed.size) {
    const names = Array.from(renamed.keys(), (name) => escapeRegExp(escapeIdent(name)))
    const reference = new RegExp(`(?<![\\w-])(?:${names.join('|')})(?![\\w-])`, 'g')
    body = body.replace(
      /(^|[;{\s])(animation(?:-name)?)(\s*:\s*)([^;}]*)/gi,
      (_, lead: string, prop: string, colon: string, value: string) =>
        `${lead}${prop}${colon}${value.replace(reference, (hit) => {
          for (const [from, to] of renamed) if (escapeIdent(from) === hit) return to
          return hit
        })}`
    )
  }

  return `${outside.join('')}@layer figure{@scope([data-fig="${figId}"]){${body}}}`
}
