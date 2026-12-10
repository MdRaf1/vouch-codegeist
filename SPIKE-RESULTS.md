# Vouch Day-1 Spike Results

## Environment & App

- **Demo site URL:** https://one-atlas-zlxa.atlassian.net
- **App ID:** `ari:cloud:ecosystem::app/11c2cd48-bf0d-4ff6-a626-576877a3d357`
- **Sharing install link:** Deferred to Dec 18 (needs company name + privacy policy URL)

## Spike Summary

| Step | Pass/fail | Notes (route chosen, errors, timings) |
| --- | --- | --- |
| 1. Skeleton + panel + app.rovo + sharing | Pass | Panel verified on portal (ITS-6265). Production deployed. Sharing deferred to Dec 18 (needs company name + privacy policy URL). |
| 2. unpdf bundles and runs in Forge | Pass | Panel showed 'parser OK: 2 pages' on ITS-6265 (first load ~10-15 s cold start). unpdf/pdfjs entrypoint. |
| 3. Portal reply with attachment, no unwanted status change | | |
| 4. Event → download → per-page KVS → status → customer-visible comment | | |
| 5. asUser action in Rovo and over MCP, negative check | | |
| 6. Fresh customer sees request via organisation | | |
| Environment | Pass | Dev installs are contributor-only; demo site and judge path use production. |

## Known Issues for Main Plan

- **Non-atomic `nextSequence` in KVS:** `store.nextSequence(issueKey)` does a read-modify-write (`get` then `set`), so two trigger runs ~250 ms apart (e.g. `avi:jira:created:attachment` and `avi:jira:commented:issue`) can read the same sequence number. The worker's attachment-set dedupe covers the spike; the main plan must replace this with collision-safe/atomic sequencing or queue grouping.
