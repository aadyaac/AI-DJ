// Plans a set from streaming songs (Spotify, Apple Music or a playlist
// file). There's no audio to analyse, so Claude estimates each song's tempo,
// key and energy from what it knows about it, and says when it's guessing.

import { z } from 'zod';
import type { StreamPlanRequest, StreamStep } from '../src/stream/types';
import { askClaude, PlanError } from './claude.ts';

const SYSTEM = `You are an experienced club and event DJ planning a set from songs on the user's streaming service.

You get a description of the vibe they want and a numbered list of songs (title, artist, album, length). There is no audio analysis: use what you know about each song to estimate its tempo (BPM), key (as a Camelot code like 8A or 11B) and energy from 1 (calm) to 10 (peak).

Plan the set:
- Use only songs from the list, each at most once, referred to by their number.
- Shape the energy over the set to match the vibe (for example a warm-up that builds to a peak, or a steady groove).
- Order songs so each change flows: neighbouring Camelot keys and tempos within about 6% (half or double time also works) where you can. Streaming apps can only crossfade, not beat-match, so smooth changes of tempo and mood matter more than perfect keys.
- If a set length is given, choose songs whose total length fits it. Otherwise use the songs that suit the vibe; leaving songs out is fine.
- Be honest about what you know: set "known" to false for a song you don't recognise, give null for a tempo or key you can't estimate, and judge its energy from the title, artist and album.
- If the songs can't really deliver the vibe, plan the closest set you can and say what's missing in the summary.

Keep "why" to one short phrase (under 15 words). Write the summary in one or two plain sentences.`;

const Schema = z.object({
  summary: z.string(),
  set: z.array(
    z.object({
      track: z.number(),
      bpm: z.number().nullable(),
      camelot: z.string().nullable(),
      energy: z.number(),
      known: z.boolean(),
      why: z.string(),
    }),
  ),
});

function clock(seconds: number | null): string {
  if (!seconds) return '?';
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
}

export async function planStreamWithClaude(req: StreamPlanRequest): Promise<{ summary: string; steps: StreamStep[] }> {
  if (!req.tracks.length) throw new PlanError('Pick a playlist with some songs in it first.', 400);
  const tracks = req.tracks.slice(0, 500);
  const list = tracks
    .map((t, i) => `${i + 1}. ${t.title} | ${t.artist || 'unknown artist'}${t.album ? ` | ${t.album}` : ''} | ${clock(t.seconds)}`)
    .join('\n');
  const length = req.minutes ? `Set length: about ${req.minutes} minutes.` : 'Set length: not specified (at most about 40 songs).';
  const parsed = await askClaude(SYSTEM, `Vibe: ${req.vibe}\n${length}\n\nSongs (${tracks.length}):\n${list}`, Schema);

  const seen = new Set<number>();
  const steps: StreamStep[] = [];
  for (const s of parsed.set) {
    const n = Math.round(s.track);
    if (n < 1 || n > tracks.length || seen.has(n)) continue;
    seen.add(n);
    const camelot = s.camelot && /^(1[0-2]|[1-9])[AB]$/i.test(s.camelot.trim()) ? s.camelot.trim().toUpperCase() : null;
    steps.push({
      trackId: tracks[n - 1].id,
      bpm: s.bpm && s.bpm > 40 && s.bpm < 220 ? Math.round(s.bpm) : null,
      camelot,
      energy: Math.max(1, Math.min(10, Math.round(s.energy))),
      known: s.known,
      why: s.why.trim(),
    });
  }
  if (!steps.length) throw new PlanError('Claude returned an empty plan.', 502);
  return { summary: parsed.summary.trim(), steps };
}
