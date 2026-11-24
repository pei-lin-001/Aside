import { useEffect } from 'react'
import { useChat } from './store'

const usd = (value: number) => `$${value.toFixed(value < 1 ? 3 : 2)}`

/** Balance and 24h usage, only shown when the provider reports them. */
export function ProviderAccount({ providerId }: { providerId: string }) {
  const account = useChat((s) => s.accounts[providerId])
  const cacheVersion = useChat((s) => s.cacheVersion)
  const ensure = useChat((s) => s.ensureAccount)

  useEffect(() => {
    void ensure(providerId)
  }, [providerId, cacheVersion, ensure])

  if (!account) return null

  const parts: string[] = []
  if (account.includedUsd !== undefined && account.allowanceUsd !== undefined)
    parts.push(`${usd(account.includedUsd)} / ${usd(account.allowanceUsd)}`)
  if (account.sessionPercent !== undefined) parts.push(`会话 ${Math.round(account.sessionPercent)}%`)
  if (account.weeklyPercent !== undefined) parts.push(`本周 ${Math.round(account.weeklyPercent)}%`)
  if (account.purchasedUsd) parts.push(`${usd(account.purchasedUsd)}`)
  if (account.usage) parts.push(`24h ${account.usage.requests} 次 · ${usd(account.usage.usd)}`)

  if (parts.length === 0) return null
  return <p className="provider-account">{parts.join(' · ')}</p>
}
