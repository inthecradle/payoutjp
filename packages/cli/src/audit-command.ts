import { BankTransferDestinationV1Schema, prepareBankTransferValidatorV1 } from "@payoutjp/bank";
import {
  type CompatibilityProfileV1,
  createItemId,
  createRuleId,
  createValidationReportV1,
  type FindingV1,
  ItemIdSchema,
  PayoutJpConfigurationError,
  type ValidationItemInputV1,
} from "@payoutjp/core";
import { resolveBankProfile, resolveBankRegistries } from "./artifacts.js";
import type { ResolvedCliConfig } from "./config.js";
import { CliInputError, type InputEncoding, type InputSource, readText } from "./io.js";
import { loadJsonAuditRows } from "./loaders/batch-json.js";
import { loadCsvAuditRows } from "./loaders/csv.js";
import { bankDestinationFields } from "./loaders/types.js";
import { baseSafetyNotice, experimentalProfileNotice } from "./notices.js";
import { version } from "./version.js";

/** Options for a bounded single-Profile Bank audit; identifiers are private by default. */
export interface AuditCommandOptions {
  readonly path: string;
  readonly format: "json" | "csv";
  readonly encoding?: InputEncoding;
  readonly source?: InputSource;
  readonly selector?: string;
  readonly mapping?: string;
  readonly idPolicy: "generated" | "input";
  readonly experimental: boolean;
  readonly config: ResolvedCliConfig;
}

function asPlainObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function schemaFindings(
  profile: CompatibilityProfileV1,
  index: number,
  paths: readonly string[],
): FindingV1[] {
  return paths.map((path) => ({
    schemaVersion: "1",
    ruleId: createRuleId("INPUT-SCHEMA-001"),
    severity: "error",
    messageKey: "input.schema.invalid",
    message: "Input field does not match the Bank destination contract.",
    path,
    profileId: profile.id,
    profileVersion: profile.version,
    location: { itemIndex: index },
    remediation: {
      code: "review_input_field",
      message: "Review the indicated field and CSV mapping without converting or padding values.",
    },
  }));
}

/** Runs every interpretable row and returns the existing complete, canonical report contract. */
export async function runAuditCommand(options: AuditCommandOptions) {
  const encoding: InputEncoding = options.encoding ?? "utf8";
  if (options.mapping !== undefined && options.format !== "csv") {
    throw new PayoutJpConfigurationError("PJP_CONFIG_INVALID");
  }
  if (encoding !== "utf8" && options.format !== "csv") {
    throw new PayoutJpConfigurationError("PJP_CONFIG_INVALID");
  }

  const text = await readText(options.path, options.source, { encoding });
  const rows =
    options.format === "csv"
      ? await loadCsvAuditRows(text, {
          ...(options.mapping === undefined ? {} : { mappingPath: options.mapping }),
          stripBom: encoding === "utf8",
        })
      : loadJsonAuditRows(text);
  if (rows.length === 0 || rows.length > 100_000) {
    throw new CliInputError("batch_size");
  }

  const selectors = new Set(rows.flatMap((row) => (row.profileId ? [row.profileId] : [])));
  if (options.selector) selectors.add(options.selector);
  if (selectors.size !== 1) {
    throw new PayoutJpConfigurationError(
      selectors.size === 0 ? "PJP_PROFILE_NOT_FOUND" : "PJP_CONFIG_INVALID",
    );
  }
  const selector = [...selectors][0];
  if (
    !selector ||
    (options.format === "json" &&
      options.selector === undefined &&
      rows.some((row) => !row.malformed && row.profileId === undefined))
  ) {
    throw new PayoutJpConfigurationError("PJP_CONFIG_INVALID");
  }

  const profile = await resolveBankProfile(
    selector,
    options.config.profilePaths,
    options.experimental,
  );
  const registries = await resolveBankRegistries(profile, options.config.registryPaths);
  const validate = prepareBankTransferValidatorV1({
    profile,
    registries,
    allowExperimental: options.experimental,
  });

  const seenIds = new Set<string>();
  const knownFields: readonly string[] = [...bankDestinationFields, "schemaVersion", "rail"];
  let totalFindings = 0;

  const items: ValidationItemInputV1[] = rows.map((row, index) => {
    const raw = asPlainObject(row.destination);
    if (raw?.rail !== undefined && raw.rail !== "bank_transfer") {
      throw new CliInputError("unsupported_rail");
    }

    let id = createItemId(`item-${String(index + 1).padStart(6, "0")}`);
    if (options.idPolicy === "input") {
      const supplied = row.id ?? raw?.id;
      const result = ItemIdSchema.safeParse(supplied);
      if (
        !result.success ||
        result.data.length > 128 ||
        seenIds.has(result.data) ||
        (row.id !== undefined && raw?.id !== undefined && row.id !== raw.id)
      ) {
        throw new CliInputError("invalid_or_duplicate_id", "id");
      }
      id = result.data;
      seenIds.add(id);
    }

    const destination = raw
      ? Object.fromEntries(Object.entries(raw).filter(([key]) => key !== "id"))
      : row.destination;
    const parsed = BankTransferDestinationV1Schema.safeParse(destination);
    let findings: readonly FindingV1[];
    if (row.malformed || !parsed.success) {
      const paths =
        row.malformed || parsed.success
          ? ["destination"]
          : [
              ...new Set(
                parsed.error.issues.map((issue) => {
                  const field = issue.path[0];
                  return typeof field === "string" && knownFields.includes(field)
                    ? `destination.${field}`
                    : "destination";
                }),
              ),
            ];
      findings = schemaFindings(profile, index, paths);
    } else {
      if (
        bankDestinationFields.some((field) => Buffer.byteLength(parsed.data[field], "utf8") > 8192)
      ) {
        throw new CliInputError("field_size");
      }
      findings = validate(parsed.data, index);
    }

    findings = findings.map((finding) => ({
      ...finding,
      location: {
        ...finding.location,
        ...(row.line === undefined ? {} : { line: row.line }),
        ...(options.format === "json"
          ? { jsonPointer: `/items/${index}/${finding.path.replaceAll(".", "/")}` }
          : {}),
      },
    }));

    totalFindings += findings.length;
    if (totalFindings > 100_000) {
      throw new CliInputError("finding_limit");
    }
    return { id, index, rail: "bank_transfer", findings };
  });

  return createValidationReportV1({
    tool: { name: "payoutjp", version },
    profiles: [{ id: profile.id, version: profile.version, status: profile.status }],
    registries: profile.registries,
    notices:
      profile.status === "experimental"
        ? [baseSafetyNotice, experimentalProfileNotice]
        : [baseSafetyNotice],
    items,
  });
}
