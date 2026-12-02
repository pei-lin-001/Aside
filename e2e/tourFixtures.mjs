/**
 * Where the tour's fixtures used to live.
 *
 * The content moved to `e2e/seeds/tour.mjs` so that every situation the harness
 * can boot (`tour`, `empty`, `long`, `many`, `narrow`) sits side by side and
 * `pnpm dbg start --seed tour` opens the same library the tour photographs.
 * Scenarios that import `seedTour` and `TOUR` from here keep working unchanged.
 */
export { empty, narrow, seedTour, TOUR, tour } from './seeds/tour.mjs'
export { hsisrManuscript, hsisrPdf, hsisrReferences } from './seeds/tour.mjs'
