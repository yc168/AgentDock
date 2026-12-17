/**
 * Model ids can be very long (`custom-local:kilo/nvidia/...`).
 * Keep enough of the tail to stay identifiable, but fit a phone chip.
 */
export function shortModelName(model) {
  const full = String(model ?? '').trim()
  if (!full) return '未选择'
  const withoutPrefix = full.replace(/^custom-local:/i, '')
  const parts = withoutPrefix.split('/').filter(Boolean)
  return parts.length > 2 ? parts.slice(-2).join('/') : withoutPrefix
}

/** Family used to group the model picker: provider for routed ids, prefix otherwise. */
export function modelFamily(model) {
  const full = String(model ?? '').trim()
  if (!full) return '其它'
  const withoutPrefix = full.replace(/^custom-local:/i, '')
  const family = withoutPrefix.includes('/')
    ? withoutPrefix.split('/')[0]
    : withoutPrefix.match(/^[a-z]+/i)?.[0] || withoutPrefix.split('-')[0] || '其它'
  return family.toLowerCase()
}
