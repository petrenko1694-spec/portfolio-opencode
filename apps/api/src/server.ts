import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { createApp } from './app.ts';
import { closePool, getPool, safeErrorMessage } from './db/pool.ts';
import { initializeDatabase } from './db/seed.ts';
import { readStarterPack } from './db/starterPack.ts';
import { readDictionaryWords } from './dictionary.ts';
import { createPostgresAttemptsRepository } from './repositories/attempts.ts';
import { createPostgresPatternsRepository } from './repositories/patterns.ts';
import { createPostgresStatsRepository } from './repositories/stats.ts';
import type { Repository } from './repositories/types.ts';

const repository: Repository = {
  ...createPostgresPatternsRepository(getPool, readStarterPack()),
  ...createPostgresAttemptsRepository(getPool),
  ...createPostgresStatsRepository(getPool),
};

// The Express app is exported so tests can call it without opening a network port.
// The repository only calls getPool() inside its methods, so importing this module needs no
// DATABASE_URL and opens no database connection.
export const app = createApp({
  repository,
  dictionaryWords: readDictionaryWords(),
});

// Production: serve the built frontend (apps/web/dist) from Express, so the whole
// application runs as one service on one port. Unknown /api routes still return 404,
// every other GET request gets index.html (the React app decides what to show).
// In development Vite serves the frontend instead, so this is not used there.
export function serveFrontend(target: Express, distDir: string) {
  target.use(express.static(distDir));
  target.use((request, response, next) => {
    if (request.method !== 'GET' || request.path.startsWith('/api')) {
      next();
      return;
    }
    response.sendFile(path.join(distDir, 'index.html'));
  });
}

// Start the HTTP server only when this file is run directly
// (`npm run dev` / `npm start`), not when it is imported by tests.
async function startServer() {
  // Hosting platforms usually pass the port in PORT. Locally API_PORT or 3001 is used.
  const port = Number(process.env.PORT) || Number(process.env.API_PORT) || 3001;

  try {
    await initializeDatabase(getPool());

    // Serve the frontend only from the production build (`npm run build`, then `npm start`
    // runs dist/server.js). `npm run dev` runs src/server.ts and leaves the frontend to Vite.
    const runningBuild = path.basename(path.dirname(fileURLToPath(import.meta.url))) === 'dist';
    const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));
    if (runningBuild && existsSync(path.join(webDist, 'index.html'))) {
      serveFrontend(app, webDist);
      console.log(`Serving the frontend from ${webDist}`);
    }

    await new Promise<void>((resolve, reject) => {
      const server = app.listen(port, (error?: Error) => {
        // Express 5 reports startup problems here, for example "port already in use".
        if (error) {
          reject(error);
          return;
        }
        console.log(`API server listening on http://localhost:${port}`);
        resolve();
      });
      server.once('error', reject);
    });
  } catch (error) {
    console.error(safeErrorMessage(error));
    process.exitCode = 1;
    await closePool().catch(() => undefined);
  }
}

if (import.meta.main) {
  await startServer();
}
