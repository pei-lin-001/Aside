/**
 * The seed data `pnpm dbg start --seed tour` boots and the e2e scenarios reuse.
 *
 * The content lives in `e2e/seeds/tour.mjs` so that every situation the harness
 * can boot (`tour`, `empty`, `long`, `many`, `narrow`) sits side by side.
 * Scenarios that import `seedTour` and `TOUR` from here keep working unchanged.
 */
export { seedTour, TOUR } from './seeds/tour.mjs'
export { hsisrManuscript, hsisrReferences } from './seeds/tour.mjs'
