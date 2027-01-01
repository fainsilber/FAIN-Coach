import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

/** Client names and URLs are chosen by whoever registered: always escape. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const STYLE = `
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:28rem;margin:0 auto;padding:2rem 1.25rem}
h1{font-size:1.35rem}
input{box-sizing:border-box;width:100%;padding:.65rem;font:inherit;margin:.35rem 0 1rem}
.check{display:flex;gap:.6rem;align-items:flex-start;margin-bottom:1rem}
.check input{width:auto;margin:.3rem 0 0}
button{padding:.65rem 1.1rem;font:inherit;margin-inline-end:.5rem}
.note{border-inline-start:3px solid #c80;padding-inline-start:.75rem}
.error{color:#c00}
@media(prefers-color-scheme:dark){.error{color:#f88}}`;

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body>${body}</body></html>`;
}

export function consentPage(details: ConsentDescription, handle: string, error?: string): string {
  const name = escapeHtml(details.clientName);
  const publisher = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>. `
    : '';
  return page(
    'Connect to FAIN Coach',
    `<h1>Let ${name} read your Garmin runs?</h1>
<p>${publisher}Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${
  details.redirectIsLoopback
    ? '<p class="note"><strong>This gives access to an app on this computer.</strong> Continue only if you just started connecting from it.</p>'
    : ''
}
<p><strong>It can read:</strong> run dates, names (these often include a town), distance, pace, heart rate, cadence, power, elevation, laps, running form, training effect and load, VO2 max, heart rate zones, weather and shoes.</p>
<p><strong>It cannot</strong> see your GPS routes or Garmin password, or change anything in Garmin.</p>
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<label for="code">Your FAIN Coach link code</label>
<input id="code" name="linkCode" type="password" placeholder="fc_…" autocomplete="off" spellcheck="false">
<label class="check"><input type="checkbox" name="health" value="yes">
<span><strong>Also share recovery and fitness data</strong> (optional): sleep, heart rate variability, resting heart rate, stress, Body Battery, training readiness and status, race predictions and personal records.</span></label>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<button name="decision" value="approve">Allow</button>
<button name="decision" value="deny">Cancel</button>
</form>
<p><small>Find the code in FAIN Coach under Upload → Import from Garmin. Disconnecting Garmin there also ends this access.</small></p>`,
  );
}

export function errorPage(message: string): string {
  return page('Could not connect', `<h1>Could not connect</h1><p>${escapeHtml(message)}</p>`);
}
