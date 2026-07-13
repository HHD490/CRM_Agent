import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const E2E_DATABASE_PREFIX = "crm-agent-e2e-";

export function createE2eDatabaseDirectory(): string {
  return mkdtempSync(path.join(tmpdir(), E2E_DATABASE_PREFIX));
}

export async function removeE2eDatabaseDirectory(directory: string): Promise<void> {
  const resolved = path.resolve(directory);
  if (
    path.dirname(resolved) !== path.resolve(tmpdir()) ||
    !path.basename(resolved).startsWith(E2E_DATABASE_PREFIX)
  ) {
    throw new Error(`Refusing to remove non-E2E database directory: ${directory}`);
  }
  await rm(resolved, { recursive: true, force: true });
}
