import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { runManagementCli, managementExitCode } from './management-cli.js';
import { runCli } from './cli.js';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const directory = process.env.GH_STARS_DATA_DIR ? resolve(process.env.GH_STARS_DATA_DIR) : join(PROJECT_ROOT, '.data');
const args = process.argv.slice(2);
try {
  if (['plan', 'sync', 'backend-stop'].includes(args[0])) {
    const data = await runManagementCli(args, directory);
    process.exitCode = managementExitCode(data);
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  } else {
  const result = runCli(args, directory, args[0] === 'submit' && args[1] === '-' ? readFileSync(0, 'utf8') : '');
  process.stdout.write(`${JSON.stringify(result.data, null, 2)}\n`);
  process.exitCode = result.exitCode;
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error && error.name === 'WorkbenchError' ? error.message : 'Local CLI failed. Check command arguments, JSON and permissions.'}\n`);
  process.exitCode = 1;
}
