# Handoff

The state of this repo for whoever works on it next, human or agent. Rewrite this file at the end of every working session; do not append a diary. Keep it under one screen.

Last updated: 2026-12-10

## Status

Owner accounts: the GitHub organization `solaroll` is owned by **OTimileyin** and **akinyemi07** (both owners). OTimileyin builds this repo and `solaroll-contracts`, committing as `OTimileyin <279148355+OTimileyin@users.noreply.github.com>`; akinyemi07 builds `solaroll-operator-web` under his own account. No AI co-author lines; merges are done locally (`docs/standards/11-wave-launch.md`, Part A).

M0 bootstrap is done: protocol v1 and the API are specified, the service starts with validated config and `/health`, the usage and command messages are encoded and checked with tests, and CI runs lint, typecheck, tests, build, a container health check, audit and secret scan.

## Done in the last session

- `docs/METER_PROTOCOL.md` v1: usage reports, signed on/off commands, retries, grace period, emergency override.
- `docs/API.md`: guarantees, configuration (M0 and M2), routes and errors.
- `src/config.ts`, `src/server.ts`, `src/protocol.ts` with tests; Dockerfile; CI.

## In progress

- Nothing uncommitted.

## Next step

M2 starts after `solaroll-contracts` M1 is deployed to testnet. Then, in order: add `@stellar/stellar-sdk`; `src/chain.ts` (submit `report_usage`, read `power_off` and `topped_up` events); `src/queue.ts` (on-disk queue per meter, ordered resubmission); the usage and command routes; `src/commands.ts` with the grace period; `src/simulator/` and `npm run simulate`; a scripted testnet test: top-up turns the simulated meter on, usage runs credit out, the meter turns off.

## Open questions

- Where the gateway runs for the M2 demo (a small container host or a laptop with a tunnel).

## Things that will bite you

- The usage message must stay byte-for-byte equal to `usage_message` in `solaroll-contracts`; the shared test vector is in both repos' tests.
- JSON integers are decimal strings; never parse them with `Number`.

## Do not change without asking

- The repo and organization names, and the message layouts in `docs/METER_PROTOCOL.md` once v1 is tagged.
