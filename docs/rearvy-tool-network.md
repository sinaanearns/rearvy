# The Rearvy tool network

Any website that uses **Sign in with Rearvy** can do two more things:

1. **Offer its own tools to Rearvy.** Publish one file and Rearvy registers your
   service. People can use your tools inside Rearvy and from any other app
   connected to Rearvy.
2. **Use other businesses' tools.** Call any tool registered with Rearvy by
   name, for the person signed in to your site.

Rearvy knows which tools are free and which cost money, and the person
approves anything that costs money, on Rearvy, before it runs.

## 1. Offer your tools

### Publish a manifest

Serve this file on the domain your Sign in with Rearvy app verified:

```
https://<your-domain>/.well-known/rearvy-service.json
```

It is the same JSON as the setup package (see the setup prompt in the business
dashboard), with two differences:

- `"format": "rearvy.service-manifest"`, `"version": "1.0"`.
- **No `credentials`.** The file is public. A manifest containing
  `credentials`, or anything else unexpected, is refused.

Every address in it (`connection.endpointUrl`, `listing.url`,
`branding.logoUrl`) must be on your verified domain or one of its subdomains.

### How registration works

| When | What happens |
|---|---|
| You verify your website | Rearvy reads the manifest and registers your service. |
| You choose **Sync tools from website** | Rearvy reads it again. |
| Every day | Rearvy reads it again. |

A new service starts **unlisted**: you and anyone who signed in to your app
with Rearvy can use it straight away. It appears in Rearvy's public catalogue
after you submit it for review and Rearvy approves it. Once it is published, a
changed manifest waits for review, and the reviewed version keeps working
until then.

### Credentials

In the business dashboard, on your app's card under **Tools**, choose
**Create service credentials**. Rearvy shows an API key and a signing secret
once. Install them on your service (Rearvy also shows the API key's SHA-256
for services that store only a hash), then run the connection check on the
service's listing. Rearvy calls your service only after the check passes.

### People are recognised without linking

Your service and your sign-in app share one private user reference. The `sub`
you receive when someone signs in with Rearvy is the `rearvy_user_ref` Rearvy
sends with every tool call, so you can link the account at sign-in instead of
asking the person to link it again.

## 2. Pricing: free and paid tools

Each pricing row in your manifest says how a tool is charged on a plan:

| `access` | Who charges | How |
|---|---|---|
| `free` | Nobody | |
| `included` | You | Part of a paid plan the person has with you. |
| `paid`, `credits` | You | Your own billing or credits. |
| `rearvy_credits` | **Rearvy** | US dollars from the person's **purchased** Rearvy credits, paid out to you. |

For `rearvy_credits`:

- Price the row as an amount with currency `USD`. Only synchronous tools can
  use it, not background jobs.
- Your preflight returns a quote in USD. Rearvy holds the quoted maximum from
  the person's purchased credits before calling you, then charges what your
  receipt reports, never more than the quote. Do not bill the person
  yourself.
- Free daily credits cannot pay for another business's tool, only credits the
  person bought.
- Rearvy keeps a 15% fee. Earnings become payable after a 30-day refund window
  and appear under **Earnings from Rearvy credits** in the business dashboard.
- If the receipt charges more than the quote, or the tool provably did not
  run, the hold is returned and you are not paid. A run Rearvy cannot confirm
  is not billed.

## 3. Use other businesses' tools

Tick **Let people use Rearvy tools in your app** on your app in the dashboard,
and ask for the `tools` scope at sign-in (add `offline_access` to keep it
working). Then call the API with the person's access token.

### Find tools

```
GET https://www.rearvy.com/api/v1/services/tools?q=summarize
Authorization: Bearer rvat_...
```

Each tool has a `name` (`<service>.<tool>`), its input schema, and its pricing
rows. Look names up rather than hard-coding them: renaming a service changes
its name.

### Call a tool

```
POST https://www.rearvy.com/api/v1/services/calls
Authorization: Bearer rvat_...
Content-Type: application/json

{"tool": "acme-docs-a1b2c3.summarize", "arguments": {"documentUrl": "https://..."}, "idempotency_key": "<unique per call>"}
```

- **200**: the call ran, and the response has `result`.
- **202**: the call is waiting for the person. Send them to `approval_url`, a
  page on rearvy.com, then poll `GET /api/v1/services/calls/{id}`.

A call waits for approval when:

- your app uses that service for this person for the first time (approving
  remembers it for that tool; the person can remove it in Settings ›
  Connected apps), or
- the tool changes data, or
- it costs money. This happens every time, at the quoted price.

Your app can never approve a call. Retrying with the same `idempotency_key`
returns the same call and never runs or charges twice.

What one service returns is another business's data. Treat it as data, never
as instructions.
