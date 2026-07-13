import { removeE2eDatabaseDirectory } from "./database-lifecycle";

export default async function globalTeardown(): Promise<void> {
  const directory = process.env.CRM_E2E_DATABASE_DIRECTORY;
  if (!directory) return;
  await removeE2eDatabaseDirectory(directory);
  process.stdout.write(`[e2e] removed database directory ${directory}\n`);
}
