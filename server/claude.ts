// One Claude request with a structured answer, and friendly errors. Runs on
// the dev/preview server only, so credentials stay on this computer:
// `ant auth login`, or ANTHROPIC_API_KEY.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';

const MODEL = 'claude-opus-5-5';

export class PlanError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function askClaude<S extends z.ZodType>(system: string, content: string, schema: S): Promise<z.infer<S>> {
  const notSetUp =
    'Claude is not set up on this computer. Run "ant auth login" (or set ANTHROPIC_API_KEY), then restart npm run dev.';
  let client: Anthropic;
  try {
    client = new Anthropic();
  } catch {
    throw new PlanError(notSetUp, 401);
  }

  let response;
  try {
    response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // If the request is declined by a safety check, retry on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: 'user', content }],
    });
  } catch (error) {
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
  if (response.stop_reason === 'max_tokens') throw new PlanError('The plan was too long to finish. Try a shorter set.', 502);
  const parsed = response.parsed_output;
  if (!parsed) throw new PlanError('Claude returned a plan that could not be read.', 502);
  return parsed as z.infer<S>;
}
