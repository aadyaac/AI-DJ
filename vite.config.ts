import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { PlanError, planWithClaude } from './server/plan';

// POST /api/plan: plans a set with Claude. Served by `npm run dev` and
// `npm run preview`, so the API key stays on this computer.
function planApi(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (req.url !== '/api/plan') return next();
    const send = (status: number, body: unknown) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') return send(405, { error: 'Use POST.' });
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', async () => {
      try {
        const body = JSON.parse(raw);
        if (typeof body?.vibe !== 'string' || !Array.isArray(body?.tracks)) {
          return send(400, { error: 'Expected a vibe and a list of tracks.' });
        }
        send(200, await planWithClaude(body));
      } catch (error) {
        if (error instanceof PlanError) send(error.status, { error: error.message });
        else send(500, { error: error instanceof Error ? error.message : String(error) });
      }
    });
  };
  return {
    name: 'ai-dj-plan-api',
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
  };
}

export default defineConfig({
  plugins: [react(), planApi()],
  worker: { format: 'es' },
});
