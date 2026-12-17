import { BankAccountTypeSchema } from "@payoutjp/bank";
import { PayoutJpConfigurationError } from "@payoutjp/core";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { CliInputError, parseJson, readUtf8 } from "../io.js";
import { type AuditRow, bankDestinationFields } from "./types.js";

const MappingFieldSchema = z.enum([...bankDestinationFields, "id"]);
const CsvMappingSchema = z.strictObject({
  schemaVersion: z.literal("1"),
  columns: z
    .partialRecord(MappingFieldSchema, z.string().min(1))
    .refine((columns) => bankDestinationFields.every((field) => columns[field] !== undefined)),
  values: z
    .strictObject({ accountType: z.record(z.string(), BankAccountTypeSchema).optional() })
    .optional(),
  ignoreColumns: z.array(z.string().min(1)).optional(),
});
type CsvMapping = z.infer<typeof CsvMappingSchema>;

const CsvRecordSchema = z.object({
  record: z.array(z.string()),
  raw: z.string(),
  info: z.object({ lines: z.number() }),
});

export interface LoadCsvAuditRowsOptions {
  readonly mappingPath?: string;
  readonly stripBom?: boolean;
}

async function loadCsvMapping(mappingPath: string): Promise<CsvMapping> {
  const result = CsvMappingSchema.safeParse(
    parseJson(await readUtf8(mappingPath, undefined, 1024 * 1024)),
  );
  if (!result.success) {
    throw new PayoutJpConfigurationError("PJP_CONFIG_INVALID");
  }
  return result.data;
}

/** Parses bounded canonical Bank CSV text into row descriptors with physical start line numbers. */
export async function loadCsvAuditRows(
  text: string,
  options: LoadCsvAuditRowsOptions = {},
): Promise<AuditRow[]> {
  const mapping =
    options.mappingPath === undefined ? undefined : await loadCsvMapping(options.mappingPath);

  let decoded: unknown;
  try {
    decoded = parse(text, {
      bom: options.stripBom ?? true,
      cast: false,
      trim: false,
      raw: true,
      info: true,
      relax_column_count: true,
      max_record_size: 64 * 1024,
      skip_empty_lines: false,
      on_record: (record: string[], context: { records: number }) => {
        if (context.records > 100_001) throw new CliInputError("batch_size");
        return record;
      },
    });
  } catch {
    throw new CliInputError("csv_syntax");
  }

  const parsed = z.array(CsvRecordSchema).max(100_001).safeParse(decoded);
  if (!parsed.success || parsed.data.length < 2) {
    throw new CliInputError("empty_or_large_batch");
  }

  const header = parsed.data[0]?.record ?? [];
  const headerIndex = new Map<string, number>();
  for (let index = 0; index < header.length; index += 1) {
    const column = header[index];
    if (column === undefined || headerIndex.has(column)) {
      throw new CliInputError("duplicate_header");
    }
    headerIndex.set(column, index);
  }

  const columns =
    mapping?.columns ??
    Object.fromEntries([...bankDestinationFields, "id"].map((field) => [field, field]));
  const ignored = mapping?.ignoreColumns ?? [];
  const activeColumns = Object.entries(columns).filter(
    ([field, column]) => field !== "id" || headerIndex.has(column),
  );
  const named = activeColumns.map(([, column]) => column);
  const namedSet = new Set(named);
  const ignoredSet = new Set(ignored);

  if (
    namedSet.size !== named.length ||
    ignoredSet.size !== ignored.length ||
    ignored.some((column) => namedSet.has(column)) ||
    bankDestinationFields.some((field) => !headerIndex.has(columns[field] ?? "")) ||
    (mapping !== undefined && Object.values(columns).some((column) => !headerIndex.has(column))) ||
    ignored.some((column) => !headerIndex.has(column)) ||
    header.some((column) => !namedSet.has(column) && !ignoredSet.has(column))
  ) {
    throw new CliInputError("header_mapping", "columns");
  }

  const activeColumnIndexes: readonly (readonly [field: string, columnIndex: number])[] =
    activeColumns.map(([field, column]) => [field, headerIndex.get(column) ?? -1]);
  const accountTypeMap = mapping?.values?.accountType;

  let nextLine = 1 + (parsed.data[0]?.raw.match(/\r\n|\r|\n/gu)?.length ?? 0);
  return parsed.data.slice(1).map(({ record, raw }) => {
    if (
      Buffer.byteLength(raw, "utf8") > 64 * 1024 ||
      record.some((field) => Buffer.byteLength(field, "utf8") > 8 * 1024)
    ) {
      throw new CliInputError("record_size");
    }
    const newlineCount = raw.match(/\r\n|\r|\n/gu)?.length ?? 0;
    const line = nextLine;
    nextLine += newlineCount;
    const destination: Record<string, unknown> = { schemaVersion: "1", rail: "bank_transfer" };
    for (const [field, columnIndex] of activeColumnIndexes) {
      destination[field] = record[columnIndex] ?? "";
    }
    if (accountTypeMap !== undefined && typeof destination.accountType === "string") {
      destination.accountType = Object.hasOwn(accountTypeMap, destination.accountType)
        ? accountTypeMap[destination.accountType]
        : undefined;
    }
    return {
      destination,
      line: Math.max(1, line),
      malformed: record.length !== header.length || (record.length === 1 && record[0] === ""),
    };
  });
}
