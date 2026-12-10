# Changelog

All notable changes to this repo are recorded here. The format follows Keep a Changelog.

## [Unreleased]

### Added

- M0: meter protocol v1 (`docs/METER_PROTOCOL.md`) for signed usage reports and signed on/off commands, and the gateway API (`docs/API.md`).
- Validated configuration, `/health`, one error format and graceful shutdown.
- `src/protocol.ts`: the usage message (byte-for-byte the contract's), the command message and ed25519 checks, with tests.
- Container image running as a non-root user.
- CI: lint, typecheck, tests, build, container health check, dependency audit and secret scan.
