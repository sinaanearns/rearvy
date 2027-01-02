# Subscription checkout sandbox

All accounts retain enterprise access. The sandbox has no entitlement writes,
payment webhooks, production keys, pricing defaults or customer-facing UI.
Stripe Connect credentials for merchant integrations are independent.

Configure the Node server with three private environment values.

| Variable | Value |
| --- | --- |
| `REARVY_STRIPE_TEST_KEY` | A Stripe sandbox secret key starting with `sk_test_` |
| `REARVY_STRIPE_TEST_PRICE` | A recurring test price ID from the same sandbox |
| `REARVY_BILLING_TEST_UID` | The one Firebase UID authorized to test |

Send an empty POST to `/api/billing/test-checkout` with the tester's Firebase
Bearer token and a UUID in `Idempotency-Key`. Reuse that UUID on transport
retries. Start a new attempt with a fresh UUID. The response contains a
short-lived Stripe checkout URL. Keep it out of logs. Use Stripe test payment
details only. Both completion and cancellation return to Rearvy Chat.

Expect 401 without authentication, 404 for another account or an incomplete
configuration, 400 for a malformed attempt ID and 502 on provider failure.
Verify the test subscription in the Stripe sandbox and cancel it there after
the test. Remove the three variables to disable the route. Confirm
`/api/billing/entitlement` returns the same access before and after testing.

Run the offline checks from `website`.

```sh
node --require ./scripts/test-register.cjs --import tsx --test "src/lib/billing/*.test.ts"
```
