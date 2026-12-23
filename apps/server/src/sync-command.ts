import { requestHeadless } from '../../cli/src/headless.js';
import { getDataPaths } from './paths.js';
try {
  const result = await requestHeadless(getDataPaths().directory, 'POST', '/api/headless/sync');
  console.log(JSON.stringify(result));
  if (result && typeof result === 'object' && 'state' in result && result.state !== 'complete') process.exitCode = 1;
} catch {
  console.error('Cannot synchronize GitHub. Check the local backend, bound account, gh authentication and network.');
  process.exitCode = 1;
}
