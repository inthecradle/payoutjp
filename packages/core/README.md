# @payoutjp/core

Deterministic validation contracts, report aggregation, rule execution, Registry integrity checks,
and redaction primitives for PayoutJP.

Version `0.1.0-alpha.3` targets Node.js 22+ (Node.js 24 LTS tested in CI). It preserves
`ValidationReportV1` and adds `prepareRuleExecutor` and `prepareProfileExecution` for efficient
repeated rule execution. Adapters can use `ItemIdSchema` to validate report-visible identifiers
at the input boundary.

```sh
npm install @payoutjp/core@0.1.0-alpha.3
```

For reproducibility, reports identify the tool, Profile versions, and exact Registry digests, and
omit timestamps. Account holders are redacted, account numbers masked, and wallet addresses shortened.
Caller-provided IDs are metadata and must not contain sensitive values.

Use `calculateRegistryEnvelopeSha256` to hash a canonical Registry envelope with its `sha256` field
omitted. Integrity does not establish data freshness or authority. Core contains no rail-specific
rules, transfer execution, network access, or telemetry.

See the [PayoutJP repository](https://github.com/inthecradle/payoutjp) for API documentation, safety
boundaries, and examples. Licensed under Apache-2.0.
