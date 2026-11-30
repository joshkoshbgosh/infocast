import * as Effect from "effect/Effect"
import * as Schedule from "effect/Schedule"

/**
 * Reference solution: retries `effect` up to `maxRetries` times with `Schedule.recurs`.
 */
export const withBoundedRetry = (effect, maxRetries) =>
  Effect.retry(effect, Schedule.recurs(maxRetries))
