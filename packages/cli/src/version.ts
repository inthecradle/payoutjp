import { readFileSync } from "node:fs";

const packageManifest = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { readonly version: string };

/** Version embedded in CLI output and canonical validation reports. */
export const version: string = packageManifest.version;
