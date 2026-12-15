// Plans a DJ set with Claude. Runs on the dev/preview server (see
// vite.config.ts), never in the browser, so the API key stays on your
// computer. Credentials come from the environment: `ant auth login`, or
// ANTHROPIC_API_KEY.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { PlanRequest, PlanStep } from '../src/music/setPlan';

const MODEL = 'claude-opus-5-5';

const SYSTEM = `You are an experienced club and event DJ planning a set from the user's own music library.

You get a description of the vibe they want and a numbered list of their tracks with tempo (BPM), key (with its Camelot code), an energy rating from 1 (calm) to 10 (peak) measured from the audio, and length.

Plan the set:
- Use only tracks from the list, each at most once, referred to by their number.
- Shape the energy over the set to match the vibe (for example a warm-up that builds to a peak, or a steady groove). Energy ratings are measured, so trust them over guesses from titles.
- Make each change mixable: neighbouring Camelot keys (same number, ±1 with the same letter, or the same number with the other letter) and tempos within about 6% (half or double time also works). Break these rules only when the vibe calls for a deliberate change, and say so.
- If a set length is given, choose tracks whose total length fits it, allowing about 30 seconds of overlap per transition. Otherwise use the tracks that suit the vibe; leaving tracks out is fine.
- Titles often include artist names. You may use what you know about a song or artist to judge its mood, but don't invent facts about tracks you don't recognise.
- If the library can't really deliver the vibe, plan the closest set you can and say what's missing in the summary.

Sometimes the set is already playing and the DJ asks for a change ("more energy", "the crowd loves vocals", "30 minutes left"). Then you get what has played, the track playing now, the time left, the DJ's update and only the tracks still available. Plan the rest of the set to start right after the track playing now: respond to the update, make the first change mixable from the track playing now, and move towards the requested energy over a track or two rather than jumping, unless the DJ asks for a sudden change. The summary should say what you changed.

Keep "why" to one short phrase a DJ would glance at mid-set (under 15 words). Write the summary in one or two plain sentences.`;

const PlanSchema = z.object({
  summary: z.string(),
  set: z.array(
    z.object({
      track: z.number(), // number in the list
      energy_target: z.number(), // 1-10: where the set should be at this point
      why: z.string(),
    }),
  ),
});

function formatDuration(s: number): string {
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

export class PlanError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function planWithClaude(req: PlanRequest): Promise<{ summary: string; steps: PlanStep[] }> {
  if (!req.tracks.length) {
    throw new PlanError(req.adapt ? 'Every track in your collection has been played.' : 'Your collection is empty.', 400);
  }
  const list = req.tracks
    .map(
      (t, i) =>
        `${i + 1}. ${t.title} | ${t.bpm} BPM | ${t.key} (${t.camelot}) | energy ${t.energy}/10 | ${formatDuration(t.duration)}`,
    )
    .join('\n');
  const length = req.minutes ? `Set length: about ${req.minutes} minutes.` : 'Set length: not specified.';
  const a = req.adapt;
  const content = a
    ? [
        `Original vibe: ${req.vibe}`,
        `Played so far, in order: ${a.played.length ? a.played.join('; ') : 'nothing yet'}`,
        a.nowPlaying
          ? `Playing now: ${a.nowPlaying.title} | ${a.nowPlaying.bpm} BPM | ${a.nowPlaying.key} (${a.nowPlaying.camelot}) | energy ${a.nowPlaying.energy}/10 | ${formatDuration(a.nowPlaying.secondsLeft)} left`
          : 'Playing now: nothing',
        a.minutesLeft !== null ? `Time left in the set: about ${Math.max(0, Math.round(a.minutesLeft))} minutes.` : 'Time left in the set: not specified.',
        `DJ's update: ${a.feedback}`,
        '',
        `Tracks still available (${req.tracks.length}):`,
        list,
      ].join('\n')
    : `Vibe: ${req.vibe}\n${length}\n\nLibrary (${req.tracks.length} tracks):\n${list}`;

  let client: Anthropic;
  try {
    client = new Anthropic();
  } catch {
    throw new PlanError('Claude is not set up on this computer (no API key or login found).', 401);
  }

  let response;
  try {
    response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // If the request is declined by a safety check, retry on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(PlanSchema) },
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content,
        },
      ],
    });
  } catch (error) {
    const notSetUp =
      'Claude is not set up on this computer. Run "ant auth login" (or set ANTHROPIC_API_KEY), then restart npm run dev.';
    if (error instanceof Anthropic.AuthenticationError) {
      throw new PlanError(notSetUp, 401);
    } else if (error instanceof Anthropic.RateLimitError) {
      throw new PlanError('Claude is busy right now (rate limited). Try again in a minute.', 429);
    } else if (error instanceof Anthropic.APIConnectionError) {
      throw new PlanError("Couldn't reach Claude. Check your internet connection.", 503);
    } else if (error instanceof Anthropic.APIError) {
      throw new PlanError(`Claude returned an error (${error.status}): ${error.message}`, 502);
    }
    // Anything else here is the SDK finding no credentials before sending.
    throw new PlanError(notSetUp, 401);
  }

  if (response.stop_reason === 'refusal') throw new PlanError('Claude declined to plan this set.', 422);
  const parsed = response.parsed_output;
  if (!parsed) throw new PlanError('Claude returned a plan that could not be read.', 502);

  // Check the plan against the library: real track numbers, each used once.
  const seen = new Set<number>();
  const steps: PlanStep[] = [];
  for (const s of parsed.set) {
    const n = Math.round(s.track);
    if (n < 1 || n > req.tracks.length || seen.has(n)) continue;
    seen.add(n);
    steps.push({
      trackId: req.tracks[n - 1].id,
      why: s.why.trim(),
      energyTarget: Math.max(1, Math.min(10, Math.round(s.energy_target))),
    });
  }
  if (!steps.length) throw new PlanError('Claude returned an empty plan.', 502);
  return { summary: parsed.summary.trim(), steps };
}
