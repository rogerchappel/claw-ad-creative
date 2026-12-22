# Release Tasks

## Current Release Candidate

- Keep OpenClaw and CrewCMD installation docs aligned with `scripts/install-mcps.sh`.
- Verify bundled skill metadata and references with `npm run release:check`.
- Confirm the package dry run includes docs, examples, scripts, support docs, and skill assets.
- Review generated release notes before creating a GitHub release.

## Not In Scope

- Publishing to npm is disabled for this reviewed release path.
- MCP setup remains opt-in: no install or user-config mutation is performed by CI/package checks. `npm run release:check` invokes `setup:check` (`install-mcps.sh check`, a local prerequisite/environment diagnostic) and `setup:print-config` (`install-mcps.sh print-config`, emits a config snippet to stdout). Neither mode installs an MCP or changes user configuration; actual client setup remains an explicit user action.
