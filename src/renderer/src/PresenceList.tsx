import { AnimatePresence } from 'motion/react'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

/**
 * The container a list of `<Row>`s needs so a removed row can finish leaving.
 *
 * Motion keeps a child alive after its state is gone only while an
 * `AnimatePresence` still lists it; `initial={false}` is the other half — a
 * restored list appears, it does not arrive.
 *
 * The rows it holds are told when the list has settled. A row's arrival is a
 * CSS animation (`Row.tsx`), which no `initial={false}` can suppress, so a
 * window that boots into forty conversations would otherwise play forty
 * entrances at once. After the container's first commit only genuinely new
 * rows arrive; the ones that were already there are just painted.
 */
const Settled = createContext(true)

/** False for the very first commit of a `<PresenceList>`: nothing is arriving. */
export function useListSettled(): boolean {
  return useContext(Settled)
}

export function PresenceList({ children }: { children: ReactNode }) {
  const [settled, setSettled] = useState(false)
  // After the first paint: anything that mounts from here on is new.
  useEffect(() => setSettled(true), [])
  return (
    <Settled.Provider value={settled}>
      <AnimatePresence initial={false}>{children}</AnimatePresence>
    </Settled.Provider>
  )
}
