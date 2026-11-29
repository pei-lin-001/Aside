/**
 * The last pass over a finished translation, before it is stored.
 *
 * Models answer with fences, with `译文：`, with a leading blank line, and
 * occasionally with nothing at all. A stored block goes straight into the
 * reading page, so the shapes that would show as punctuation or as code are
 * removed here rather than in the view: one place, one rule.
 */
export function sanitizeTranslation(text: string): string {
  let value = String(text ?? '').trim()
  const fenced = value.match(/^```(?:[A-Za-z0-9_-]+)?\s*\n([\s\S]*?)\n?```$/i)
  if (fenced) value = fenced[1].trim()
  value = value.replace(/^\*\*(?:译文|翻译|中译|Translation|Chinese translation)\s*[：:]?\s*\*\*\s*/i, '')
  value = value.replace(/^(?:译文|翻译|中译|Translation|Chinese translation)\s*[：:]\s*/i, '')
  return value.trim()
}

/** `Fig. 4.` → `图 4.`, `TABLE II` → `表 II`: the one part of a caption that stays in ink. */
export function localizedCaptionLabel(label: string): string {
  return String(label ?? '')
    .replace(/^Fig(?:ure)?\.?\s*/i, '图 ')
    .replace(/^TABLE\s+/i, '表 ')
}
