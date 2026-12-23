import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const getDataPaths = () => {
  const directory = process.env.GH_STARS_DATA_DIR ? resolve(process.env.GH_STARS_DATA_DIR) : join(PROJECT_ROOT, '.data');
  return { directory, database: join(directory, 'stars.sqlite'), materials: join(directory, 'public') };
};
