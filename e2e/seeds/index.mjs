/**
 * The composable seeds: one name per situation, shared by `launchApp({ seed })`
 * and `pnpm dbg start --seed`.
 *
 * A seed is `{ name, launch?, write(context) }`:
 *
 * - `write` is the function a scenario has always passed as `seed` — it writes
 *   the throwaway profile before the app starts and returns whatever the
 *   scenario wants on `app.seed`;
 * - `launch` is what the window needs before the app reads anything (width,
 *   height, theme), so the same seed looks the same in an e2e run and in a
 *   standing `dbg` session.
 *
 * Names exist so that a seed can be chosen from a command line. A scenario that
 * builds its own data keeps passing a function; `resolveSeed` leaves it alone.
 */
import { empty, narrow, tour } from './tour.mjs'
import { long } from './long.mjs'
import { many } from './many.mjs'

export { empty, long, many, narrow, tour }
export { TOUR } from './tour.mjs'

export const SEEDS = { tour, empty, long, many, narrow }

export const SEED_NAMES = Object.keys(SEEDS)

/**
 * `seed` as the launch code needs it: a string name, a seed object, a bare
 * function (what scenarios have always passed), or nothing.
 */
export function resolveSeed(seed) {
  if (!seed) return null
  if (typeof seed === 'string') {
    const found = SEEDS[seed]
    if (!found) throw new Error(`没有名为 ${seed} 的种子，可用的是：${SEED_NAMES.join('、')}`)
    return found
  }
  if (typeof seed === 'function') return { name: 'custom', launch: {}, write: seed }
  if (typeof seed.write === 'function') return seed
  throw new Error('seed 必须是种子名、种子对象或函数')
}
