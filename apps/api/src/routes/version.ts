import { readFileSync } from 'node:fs';
import { Router } from 'express';

interface PackageInfo {
  name: string;
  version: string;
}

// Read the name and version from apps/api/package.json.
// The relative URL works both from src/routes/ (development) and dist/routes/ (production build).
const packageInfo = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as PackageInfo;

export const versionRouter = Router();

versionRouter.get('/version', (_request, response) => {
  response.json({ name: packageInfo.name, version: packageInfo.version });
});
