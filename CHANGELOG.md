# Changelog

All notable changes to this repo are recorded here. The format follows Keep a Changelog.

## [Unreleased]

### Added

- M2: `POST /v1/meters/:meterId/usage`, `GET /v1/meters/:meterId/command` and `GET /v1/gateway`, as in `docs/API.md`.
- M2: signed reports are checked like the contract checks them, kept on disk per meter and submitted in order; network failures are retried, rejections dropped.
- M2: `power_off` and `topped_up` events become signed on/off commands, with the grace period before off.
- M2: `npm run simulate`, a household meter that signs reports and checks and obeys commands; testnet run in the README.
- M0: meter protocol v1 (`docs/METER_PROTOCOL.md`) for signed usage reports and signed on/off commands, and the gateway API (`docs/API.md`).
- Validated configuration, `/health`, one error format and graceful shutdown.
- `src/protocol.ts`: the usage message (byte-for-byte the contract's), the command message and ed25519 checks, with tests.
- Container image running as a non-root user.
- CI: lint, typecheck, tests, build, container health check, dependency audit and secret scan.
