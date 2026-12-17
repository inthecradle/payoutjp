import { z } from "zod";
import { CliInputError, parseJson } from "../io.js";
import type { AuditRow } from "./types.js";

const BatchSchema = z.strictObject({
  schemaVersion: z.literal("1"),
  items: z.array(z.unknown()).min(1).max(100_000),
});

const ItemSchema = z.strictObject({
  id: z.unknown().optional(),
  profileId: z.string().min(1).optional(),
  destination: z.unknown(),
});

/** Decodes a bounded Bank JSON batch without exposing parser excerpts or raw field values. */
export function loadJsonAuditRows(text: string): AuditRow[] {
  const batch = BatchSchema.safeParse(parseJson(text));
  if (!batch.success) {
    throw new CliInputError("batch_schema");
  }
  return batch.data.items.map((input) => {
    const item = ItemSchema.safeParse(input);
    if (!item.success) {
      return { destination: undefined, malformed: true };
    }
    return {
      destination: item.data.destination,
      ...(item.data.id === undefined ? {} : { id: item.data.id }),
      ...(item.data.profileId === undefined ? {} : { profileId: item.data.profileId }),
    };
  });
}
