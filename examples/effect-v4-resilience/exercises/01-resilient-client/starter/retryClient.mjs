import * as Effect from "effect/Effect"
import * as Schedule from "effect/Schedule"

/**
 * TODO: Retry `effect` up to `maxRetries` times using an Effect v4 Schedule.
 * Currently this runs `effect` only once without retrying!
 */
export const withBoundedRetry = (effect, _maxRetries) => {
  void Schedule
  return effect
}
