import assert from "node:assert/strict"
import test from "node:test"
import * as Effect from "effect/Effect"
import { withBoundedRetry } from "./retryClient.mjs"

test("retries transient failures and succeeds on attempt 3", async () => {
  let attempts = 0
  const flaky = Effect.suspend(() => {
    attempts += 1
    return attempts < 3 ? Effect.fail("transient-503") : Effect.succeed("ok-payload")
  })
  const result = await Effect.runPromise(withBoundedRetry(flaky, 3))
  assert.equal(result, "ok-payload")
  assert.equal(attempts, 3)
})

test("stops after maxRetries when failures persist", async () => {
  let attempts = 0
  const alwaysFails = Effect.suspend(() => {
    attempts += 1
    return Effect.fail("still-down")
  })
  const exit = await Effect.runPromiseExit(withBoundedRetry(alwaysFails, 2))
  assert.equal(exit._tag, "Failure")
  assert.equal(attempts, 3)
})
