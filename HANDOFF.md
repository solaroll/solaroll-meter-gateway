# Handoff

The state of this repo for whoever works on it next, human or agent. Rewrite this file at the end of every working session; do not append a diary. Keep it under one screen.

Last updated: 2026-12-10

## Status

Owner accounts: the GitHub organization `solaroll` is owned by **OTimileyin** and **akinyemi07** (both owners). OTimileyin builds this repo and `solaroll-contracts`, committing as `OTimileyin <279148355+OTimileyin@users.noreply.github.com>`; akinyemi07 builds `solaroll-operator-web` under his own account. No AI co-author lines; merges are done locally (`docs/standards/11-wave-launch.md`, Part A).

M0 and M2 are done. The gateway accepts signed usage reports, checks them like the contract does, keeps them on disk and submits them in order as `solaroll-gateway`; it turns `power_off` and `topped_up` events into signed on/off commands with a grace period. `npm run simulate` is a household meter. On 2026-12-11 the full loop ran on testnet (README, "Testnet demo"): on after a top-up, off after credit ran out and the grace period passed, on again after a top-up.

## Done in the last session

- `src/chain.ts` (meter reads, `report_usage`, events), `src/store.ts` (JSON files per meter), `src/gateway.ts` (reports, queue, commands), routes in `src/server.ts`, the loop in `src/index.ts`, `src/simulator.ts`.
- 35 tests: config, store, event parsing, gateway behaviour with a fake chain, routes.

## In progress

- Nothing uncommitted. The local `.env` and `data/` are gitignored.

## Next step

Repo upkeep, spread out so the history grows steadily: security checks (Dependabot, dependency review, ClamAV scan) were added on 2026-12-17. Week of 2026-12-21: add a release workflow and tag `v0.1.0` (branch `chore/release-workflow`). Week of 2026-12-28: add `roadmap.md` (branch `docs/roadmap`). The release branch is prepared locally; before tagging, rename `## [Unreleased]` in CHANGELOG.md to `## [0.1.0] - <date>`, because the release workflow takes its notes from that section. The roadmap is written that week from the open issues.

M4 is done here: 11 Wave issues (#1 to #11, labelled `wave`), covering rate limiting, the emergency override, protocol v2 (blocked by solaroll/solaroll-contracts#6), metrics, backoff, an end-to-end CI run, SQLite storage, readiness and simulator work. The threat model is in `solaroll-contracts` `docs/THREAT_MODEL.md`. Next: apply to Drips Wave; during a Wave, review within 24 hours.

## Open questions

- Where the gateway runs for a public demo (a small container host or a laptop with a tunnel).

## Things that will bite you

- The usage message must stay byte-for-byte equal to `usage_message` in `solaroll-contracts`; the shared test vector is in both repos' tests.
- JSON integers are decimal strings; never parse them with `Number`.

## Do not change without asking

- The repo and organization names, and the message layouts in `docs/METER_PROTOCOL.md` once v1 is tagged.
