# Use your Garmin runs in Claude or Mistral

FAIN Coach's Worker is also an **MCP server**: a standard way for an
AI assistant to fetch data from another service. Once connected you can ask things like *"How
have my long runs progressed over the last six weeks?"*

## Connect

You need a Garmin link code first ([one-time setup](connect-garmin.md)). In FAIN
Coach, **Upload → Import from Garmin → Use with Claude or Mistral** has buttons to copy both
the address and your code.

**Claude on web, desktop or mobile:** Settings → Connectors → add a custom
connector with this address, then press Connect. Once added, it is available on
your other devices too.

```
https://coach.fainsilber.co.il/mcp
```

**Mistral (Le Chat / Vibe), in a browser:** open Connectors, add a **Custom MCP
Connector**, enter a name and the same address, then press Connect. Mistral's
terms require users to be 13 or over, with a parent's permission where needed.

**Claude Code:**

```bash
claude mcp add --transport http fain-coach https://coach.fainsilber.co.il/mcp
```

Then run `/mcp` inside Claude Code and choose to authenticate.

Each way, a FAIN Coach page opens. Check who is asking, paste your link code
there, and press Allow. **Never paste the code into a chat.** To share sleep and other
recovery data too, tick the box on that page.

**Connected before this box existed?** Your connection shares runs only. Disconnect and
reconnect the connector in your assistant to add the rest.

## What the assistant can do

| Tool | Returns |
|---|---|
| `list_runs` | Runs in a date range (up to 366 days) |
| `get_run` | One run, lap by lap, with time in heart rate zones, weather and shoes |
| `get_training_summary` | Weekly totals |
| `get_recovery` * | Day by day (up to 28 days): sleep, HRV, resting heart rate, stress, Body Battery, training readiness |
| `get_fitness` * | VO2 max, training status and load, race predictions, heart rate zones, personal records |

\* Only if you ticked **Also share recovery and fitness data**. What appears depends on your watch.

All read-only. The assistant sees dates, run names (Garmin often puts a town in them),
distance, pace, heart rate, cadence, power, elevation, running form, training effect and
load, VO2 max, weather and the shoes recorded in Garmin. It never receives GPS
coordinates. RPE, notes, plans and shoes from FAIN Coach itself are not included: they live in your
browser, where the Worker can't read them.

## Stop access

- **Disconnect Garmin** in FAIN Coach ends everything, the assistant's access included.
- Removing the connector in the assistant stops it using your runs. Access also lapses
  after 30 days without use.

## Security model

| Risk | Protection |
|---|---|
| The assistant, or its config, leaks a credential | It never gets the link code, only its own token: one hour, read-only, valid only for `/mcp` |
| The KV database leaks | Garmin tokens are encrypted (AES-256-GCM) with a key derived from the link code, which is stored only as a hash. The copy inside an OAuth grant is encrypted with that grant's token |
| A fake app calls itself "Claude" | Access is only ever sent to Claude's or Mistral's own callback, or an app on the user's own computer (`isAllowedRedirect`) |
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
- **Adding another assistant:** add its exact callback to `ASSISTANT_CALLBACKS` in
  `worker/oauth.ts`. If it then redirects to another host, `formActionFor` must
  allow that host too, or the browser blocks the last step.
- Mistral's callback address comes from third-party setup guides, not Mistral's
  docs. If sign-in is refused, compare it with the one Mistral shows.
- **Not yet checked against a live account:** the field names in
  `/activity-service/activity/{id}` and `/splits`. An unexpected name shows up as
  a missing metric, not a wrong one. The same goes for everything in
  `worker/garminHealth.ts` and the zones, weather and gear in `get_run`: paths come from the
  `garminconnect` Python library (0.3.24), many field names from general knowledge.
- Weather assumes Garmin always sends Fahrenheit and mph. If temperatures look wrong,
  check `toWeather` first: this is the one place a wrong guess gives a wrong number.
