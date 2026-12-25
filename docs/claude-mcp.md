# Use your Garmin runs in Claude

FAIN Coach's Worker is also an **MCP server**: a standard way for Claude to
fetch data from another service. Once connected you can ask things like *"How
have my long runs progressed over the last six weeks?"*

## Connect

You need a Garmin link code first ([one-time setup](connect-garmin.md)). In FAIN
Coach, **Upload → Import from Garmin → Use with Claude** has buttons to copy both
the address and your code.

**Claude on web, desktop or mobile:** Settings → Connectors → add a custom
connector with this address, then press Connect. Once added, it is available on
your other devices too.

```
https://coach.fainsilber.co.il/mcp
```

**Claude Code:**

```bash
claude mcp add --transport http fain-coach https://coach.fainsilber.co.il/mcp
```

Then run `/mcp` inside Claude Code and choose to authenticate.

Either way a FAIN Coach page opens. Check who is asking, paste your link code
there, and press Allow. **Never paste the code into a chat with Claude.**

## What Claude can do

| Tool | Returns |
|---|---|
| `list_runs` | Runs in a date range (up to 366 days) |
| `get_run` | One run, lap by lap |
| `get_training_summary` | Weekly totals |

All read-only. Claude sees dates, run names (Garmin often puts a town in them),
distance, pace, heart rate, cadence, power and elevation. It never receives GPS
coordinates. RPE, notes, shoes and plans are not included: they live in your
browser, where the Worker can't read them.

## Stop access

- **Disconnect Garmin** in FAIN Coach ends everything, Claude included.
- Removing the connector in Claude stops Claude using it. Access also lapses
  after 30 days without use.

## Security model

| Risk | Protection |
|---|---|
| Claude, or its config, leaks a credential | Claude never gets the link code, only its own token: one hour, read-only, valid only for `/mcp` |
| The KV database leaks | Garmin tokens are encrypted (AES-256-GCM) with a key derived from the link code, which is stored only as a hash. The copy inside an OAuth grant is encrypted with that grant's token |
| A fake app calls itself "Claude" | Access is only ever sent to Claude's own callback or an app on the user's own computer (`isAllowedRedirect`) |
| Login code intercepted | PKCE (S256) is mandatory |
| Forged or framed consent page | Single-use form handle bound to a browser cookie; strict CSP |
| Flooding | Rate limits per IP and per user (approximate, per Cloudflare location) |
| Garmin adds sensitive fields | Responses are built from a field whitelist |

What this does **not** protect against: someone who has the link code itself, or
malicious code deployed to the Worker, which necessarily handles decrypted
tokens while serving a request.

## Maintainer notes

- **Nothing to create in Cloudflare.** `OAUTH_KV` reuses the existing namespace,
  and rate limits need no setup.
- **Rolling back:** stored links are upgraded to the encrypted format on first
  use, which older Worker versions can't read. After a rollback, affected users
  must run the helper with `--link` again.
- **Idle links expire** after 180 days; every token refresh restarts the clock.
- Only `PUBLIC_ORIGIN` works for MCP. The `workers.dev` address serves the app
  but its MCP tokens won't match.
- **App shows instead of the sign-in page?** That browser still has the old
  service worker. Accept the app's update prompt, then retry.
- Local run: `npm run build`, then
  `npx wrangler dev --port 8787 --local --var PUBLIC_ORIGIN:http://localhost:8787`
- **Not yet checked against a live account:** the field names in
  `/activity-service/activity/{id}` and `/splits`. An unexpected name shows up as
  a missing metric, not a wrong one.
