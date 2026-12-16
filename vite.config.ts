import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { PlanError, planWithClaude } from './server/plan.ts';
import { planStreamWithClaude } from './server/streamPlan.ts';
import { appleConfigured, developerToken } from './server/appleToken.ts';
import { handleStems } from './server/stems.ts';

// The app's server side, served by `npm run dev` and `npm run preview`, so
// keys stay on this computer:
//   POST /api/plan         plans a set from your own tracks with Claude
//   POST /api/plan-stream  plans a set from streaming songs with Claude
//   GET  /api/apple-token  an Apple Music developer token for MusicKit
//   /api/stems/...         high-quality stems with Demucs (server/stems.ts)
function planApi(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const send = (status: number, body: unknown) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    if (handleStems(req, res)) return;
    if (req.url === '/api/apple-token') {
      if (!appleConfigured()) {
        return send(404, {
          error:
            'Apple Music is not set up on this computer. It needs a MusicKit key from an Apple Developer account (see the README), or export a playlist from the Music app and open the file here instead.',
        });
      }
      try {
        return send(200, { token: developerToken() });
      } catch (error) {
        return send(500, { error: `Couldn't make an Apple Music token: ${error instanceof Error ? error.message : error}` });
      }
    }
    const stream = req.url === '/api/plan-stream';
    if (req.url !== '/api/plan' && !stream) return next();
    if (req.method !== 'POST') return send(405, { error: 'Use POST.' });
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', async () => {
      try {
        const body = JSON.parse(raw);
        if (typeof body?.vibe !== 'string' || !Array.isArray(body?.tracks)) {
          return send(400, { error: 'Expected a vibe and a list of tracks.' });
        }
        send(200, stream ? await planStreamWithClaude(body) : await planWithClaude(body));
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

export default defineConfig(({ mode }) => {
  // `npm run phone`: open to other devices on your Wi-Fi, over HTTPS. Phone
  // browsers only allow the audio-thread player (key lock), the screen wake
  // lock and Spotify sign-in on secure (https) pages. The certificate is
  // self-made, so the phone warns about it once.
  const phone = mode === 'phone';
  return {
    // The online demo lives in a folder (https://<user>.github.io/<repo>/);
    // its build sets BASE_PATH.
    base: process.env.BASE_PATH ?? '/',
    plugins: [react(), planApi(), ...(phone ? [basicSsl({ name: 'ai-dj' })] : [])],
    // 127.0.0.1 rather than "localhost": Spotify only signs in to loopback IP
    // addresses.
    server: { host: phone ? '0.0.0.0' : '127.0.0.1', port: 5173 },
    preview: { host: '127.0.0.1' },
    worker: { format: 'es' },
  };
});
