import { readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesRoot = join(repositoryRoot, "packages");

const targets = [join(repositoryRoot, "coverage")];
for (const entry of readdirSync(packagesRoot, { withFileTypes: true })) {
  if (entry.isDirectory()) {
    targets.push(join(packagesRoot, entry.name, "coverage"));
  }
}

for (const target of targets) {
  rmSync(target, { recursive: true, force: true });
}
