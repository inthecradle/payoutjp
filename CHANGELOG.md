# Changelog

All notable changes to published PayoutJP packages are documented here.

The project follows Semantic Versioning. Before `1.0.0`, minor releases may contain documented
breaking changes.

## [Unreleased]

## [0.1.0-alpha.3] - 2026-12-18

Published to npm under the `alpha` tag. Public package scope remains Core/Bank/CLI.

### Added

- Explicit `--encoding cp932` (Shift_JIS / Windows-31J) CSV input support for Bank `audit`
  (UTF-8 remains default; invalid bytes and UTF-8 BOM under CP932 fail with exit code 2 without
  silent replacement characters).
- Reusable `prepareRuleExecutor`, `prepareProfileExecution`, `freezeSnapshot`, `validateItemIndex`,
  and `resolveItemId` primitives in `@payoutjp/core`, and `prepareJpycDestinationValidatorV1` in
  `@payoutjp/jpyc`.
- Root `clean` script (`scripts/clean.mjs`) to remove build and coverage artifacts across packages.

### Changed

- Refactored rule execution and prepared validators to eliminate per-row Zod parameter re-parsing,
  per-row charset `Set` allocation, repeated rule sorting, and repeated CSV header index lookups,
  and added O(1) bank-branch membership indexing (`bankBranchSetIndex`), improving 10,000-row
  synthetic Bank CSV audit throughput and lowering peak RSS.
- Relaxed `engines.node` and `doctor` runtime checks from Node.js 24-only (`>=24 <25`) to
  Node.js `>=22` (Node.js 24 LTS remains the primary CI target).
- Split CLI `audit` batch CSV/JSON loaders, per-command option schemas, and localized Japanese
  error/omission diagnostics (`--locale ja`) into dedicated modules.
- Single-sourced the CLI version from `packages/cli/package.json` and synchronized packed-consumer
  dependency overrides automatically.
- Updated workspace toolchain dependencies (`pnpm` 12.29.0, `vitest` 5.1.2, `vite` 8.4.4, `zod`
  `^4.6.7`).

## [0.1.0-alpha.2] - 2026-10-03

Published to npm under the `alpha` tag. Public package scope remains Core/Bank/CLI.

### Added

- Bank-only JSON/CSV batch `audit` using one Profile, explicit column/account-type mappings,
  quoted multiline UTF-8 CSV, stdin, source locations, generated IDs, and complete report v1 output.
- Per-row `INPUT-SCHEMA-001` errors that keep processing other rows; malformed files, conflicting
  Profiles, unsupported rails, explicit-ID violations, and resource limits abort the command.
- Japanese human diagnostics via `--locale ja`; `init`, `doctor`, `profiles list/show`, and
  `registry status` for synthetic samples and local configuration inspection.
- `prepareBankTransferValidatorV1` with owned immutable Profile/Registry snapshots and lookup
  indexes for repeated validation; public `ItemIdSchema` for input adapters.
- Node 24 Ubuntu/macOS/Windows CI matrix, synthetic Bank benchmarks, and packed-consumer CSV checks.

### Changed

- File/stdin input is bounded; audit limits are 50 MiB, 100,000 rows/findings, 64 KiB CSV record,
  and 8 KiB field. Limit failures never produce a truncated success report.
- Report writes are atomic and protect input/config/mapping/Profile/Registry files, including
  aliases. Audit requires `--overwrite-report` to replace a report; single `validate` replacement
  remains supported.
- Audit text displays at most 100 findings plus an omitted count. JSON preserves the complete report.
- Bank/branch observations are metadata-only, including when sensitive data is mapped into a code
  field. Parser/schema/argument diagnostics do not echo raw values or arbitrary unknown keys.

### Fixed

- Invalid destination IDs return input errors (exit 2) instead of internal errors (exit 3).
- Prepared validators isolate caller-owned Profile parameters and Registry data from later mutations.
- Windows checkouts preserve LF for formatter inputs and deterministic fixtures. CI runs each OS
  to completion independently so one platform failure does not cancel the other results.

### Compatibility and verification

- Report schema remains version 1; bundled Profile and Registry versions/contents are unchanged.
- Node 24 verification passed on Ubuntu/macOS/Windows. Linux production dependency audit,
  packed Core/Bank/CLI consumers, and synthetic performance checks passed in
  [GitHub CI](https://github.com/inthecradle/payoutjp/actions/runs/37106310595).
  Independent usability evaluation remains pending.
- No production Bank Registry is bundled. YAML/JPYC CLI input, mixed-rail/Profile batches,
  Scanner, and the dedicated Action remain deferred.

## [0.1.0-alpha.1] - 2026-09-05

First free OSS alpha published to npm and released from the public source repository.

### Added

- deterministic runtime contracts, validation reports, rule execution, and redaction in
  `@payoutjp/core`;
- conservative structural Bank destination validation with injected local Registries in
  `@payoutjp/bank`;
- UTF-8 JSON single-Bank-destination validation with text/JSON output and CI exit codes in
  `@payoutjp/cli`;
- Apache-2.0 licensing, security reporting, release documentation, and packed-consumer checks.

### Limitations

- No production Bank Registry is bundled.
- The CLI does not support JPYC, YAML/CSV input, batch audit, Scanner, or a dedicated GitHub Action.
- Validation does not prove account existence, recipient identity, wallet ownership, or payment
  success.

There is no migration from an earlier published version.

[Unreleased]: https://github.com/inthecradle/payoutjp/compare/v0.1.0-alpha.3...HEAD
[0.1.0-alpha.3]: https://github.com/inthecradle/payoutjp/releases/tag/v0.1.0-alpha.3
[0.1.0-alpha.2]: https://github.com/inthecradle/payoutjp/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/inthecradle/payoutjp/releases/tag/v0.1.0-alpha.1
