# Demo video script (3 minutes)

A shot-by-shot script for the SNH'26 submission video. Record on the live app
(<https://webpulse-eight.vercel.app>) at 1920×1080, in one Chrome window, with the bookmarks bar hidden. Times are targets; the whole video should stay under 3:00.

**Before recording**

- Open the live app once and wait about 10 s, so the service worker has installed and the function is warm.
- Add two tasks and a note in **Workspace**, so it isn't empty.
- Open **Sim Lab** in the same tab and check that no scenario is running.
- Practise the Sim Lab run once: the switch to offline-first comes about 22 s into `degrading-network`, and the outage at 40 s.

## 0:00–0:20 · The hook: offline-first _before_ the outage

**Screen:** Sim Lab. Press **Run** on `degrading-network`. Stay on the "What WebPulse sees" panel.

**Say:** "Most web apps find out the network is gone when a request fails. WebPulse sees it coming. Watch the latency ramp up and the forecast risk climb… and there: it has switched to offline-first. The outage hasn't even started yet; it starts about 17 seconds from now."

**Show:** the mode badge turning to Critical while the scenario phase still says _ramp_, and the event list naming each adaptation as it switches on.

**Then (if time allows, or at 0:45 once the outage starts):** Overview → **Proactive response**. "This is the brief's example, live: the forecast warned, and it downloaded the resources it needs, queued non-critical requests, compressed its payloads and went offline-first, each one timed, and each one before the first request failed."

## 0:20–0:45 · What the problem is

**Screen:** Landing page (`/welcome`), scroll through the hero slowly.

**Say:** "This is SNH-WD-04: build an app that anticipates degradation and restructures how it works before it happens. WebPulse measures every request, forecasts the next 15 seconds, adapts, keeps working offline, and syncs without losing or duplicating anything."

## 0:45–1:20 · Working through the outage

**Screen:** Workspace while the Sim Lab outage is running.

**Say:** "Now we're in the outage. I can keep adding and editing: everything is saved on the device and queued. Search runs locally, because the server is unreachable."

**Show:** add a task, edit a note, the `pending` status chips, a local search.

**Then:** wait for recovery (or cut to it). "When the network comes back, the queue drains: every write is confirmed exactly once."

**Show:** the chips turning `synced`, then Sync Center with every op acknowledged.

## 1:20–1:40 · Conflicts

**Screen:** Sync Center → "Demo: create a conflict".

**Say:** "If someone else changed the same item while I was offline, nothing is silently overwritten. I choose: keep mine, keep the server's, or merge."

## 1:40–2:25 · The proof

**Screen:** Benchmark page, reference results card.

**Say:** "Here's the measurement. Same seeded scenario, three clients. A conventional app lost 144 of 420 writes. A plain offline queue lost none, and so did WebPulse. So what does the prediction add? **The queue gives safety; the forecast gives efficiency.** With the same queue, WebPulse sent 1 failing sync request instead of 18 and 61% fewer bytes, because it switched to offline-first before the outage instead of finding out by failing."

**Then, without waiting to be asked:** "It has a cost, and we show it. While the network is degrading WebPulse syncs less often, so a write waits about 1.7 seconds longer for server confirmation. It's safe in the local queue the whole time. And on the flaky-commute scenario, where outages start with no warning signs, the forecast can't help much: 21 failed requests against 29. A forecaster that claimed to see those coming would be overfitted."

**Show:** point at the lead-time note: "The 15 seconds is how far the forecast looks ahead. It warned about 4 seconds before the network counted as degraded, and switched to offline-first about 17 seconds before the actual outage."

## 2:25–2:45 · How it works

**Screen:** Overview: the forecast horizon chart and the risk contributors.

**Say:** "The forecaster is not machine learning. It's a logistic score over eight hand-weighted network features, and every forecast shows which features drove it. The weights were set before the scenarios existed and never tuned to them. It drives all seven adaptation areas: resource loading, API calls, sync frequency, media quality, compression, caching and where computation runs."

## 2:45–3:00 · Close

**Screen:** DevTools → Network → Offline, then reload. The app opens with the data.

**Say:** "Even with no network at all, it reloads with your work. 139 unit tests, 26 end-to-end tests, open source, and live at webpulse-eight.vercel.app."

## After recording

- Check the audio level and that every number on screen is readable.
- Upload it, then put the link at the top of the README and in the submission form.
