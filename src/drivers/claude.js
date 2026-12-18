import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { fail } from '../color.js';

const MODEL = 'claude-opus-5-5';
const SAVE_KEY = {
  name: 'saveKey',
  label: 'Save key',
  fields: [{ name: 'key', label: 'Claude API key', secret: true }],
};
const FORGET_KEY = { name: 'forgetKey', label: 'Forget the key', confirm: 'Tap again to forget it' };
const hex = z.string().describe('A colour as #rrggbb');
/** What Claude answers with. The server then fits each look to what its light takes. */
const Written = z.object({
  colors: z.array(hex).describe('The palette of the scene: two to five colours'),
  lights: z.array(
    z.object({
      light: z.string().describe('The key of the light'),
      on: z.boolean(),
      brightness: z.number().describe('1 to 100, relative to the brightest light of the scene'),
      kelvin: z.number().nullable().describe('A white in kelvin, or null'),
      color: hex.nullable(),
      segments: z.array(hex).nullable().describe('A colour for each segment, or null'),
      effect: z.string().nullable(),
    }),
  ),
});
const SYSTEM = `You set the lights of a room for a home lighting app. You are given the room's lights with what
each can show, the scene the person wants in their own words, and sometimes colours they picked. Answer with
what every light should show, so that the room as a whole is that scene.

Each light shows one look: a white ("kelvin", within its "white" range), a colour ("color"), a colour for each
of its segments ("segments", exactly as many as it has), or one of its "effects" by name. Set the other three
to null. A light that cannot show colour gets a white that suits the scene, or is switched off ("on": false)
where the scene is better without it. Colours are at full value: how bright a light is, is "brightness" alone.

A lamp with parts comes with "partOf" on each part. Give the lamp its power and brightness and no look, and
each part a look of its own, so that the lamp shows more than one colour of the scene; or give the lamp one of
its effects, and its parts nothing. A "note" on a light says what else to keep to.

Where the person picked colours, the scene is made of those: they are the palette, and lights that take
colour share them out. Where they picked none, choose a palette that fits their words. Use names and models to
judge where a light is and what it lights (a ceiling light fills the room; a strip or a floor lamp sets an
accent), and keep the room usable for what the scene is for.`;

/**
 * The scene writer: Claude, asked once for a look per light. It holds no devices. Its key is saved here by
 * the person, in Settings; without one, what the Anthropic SDK finds on this machine is used (an
 * ANTHROPIC_API_KEY in the environment, or a sign-in made with \`ant auth login\`).
 */
export function claudeDriver({ config, save, log }) {
  let changed = () => {};
  let refused = false; // the key in use was turned down
  let worked = false; // a request has been answered: there are credentials, wherever they come from
  const { env } = process;
  const client = (key = config.claude?.key) =>
    new Anthropic({ timeout: 60_000, maxRetries: 1, ...(key && { apiKey: key }) });
  const known = () => Boolean(config.claude?.key || env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);

  /** An SDK error as one a person can act on. The key is never in what is logged. */
  function explained(err, inUse = true) {
    // A sign-in made with `ant auth login` that is turned down is renewed first; one that cannot be is this:
    // nothing to renew it by (no status), or a renewal turned down. A busy or failing renewal is no refusal.
    const signIn = err?.name === 'WorkloadIdentityError' && [null, 400, 401, 403].includes(err.statusCode);
    const { AuthenticationError, PermissionDeniedError } = Anthropic;
    if (signIn || err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
      if (inUse) refused = true; // whatever it was: a saved key, one in the environment, a sign-in
      changed();
      return fail(401, 'unauthorized', 'Claude did not accept the key. Save a new one in Settings.');
    }
    if (err instanceof Anthropic.RateLimitError)
      return fail(429, 'busy', 'Claude is busy. Try again in a moment.');
    if (err instanceof Anthropic.APIConnectionError)
      return fail(502, 'device_unreachable', 'Claude is not answering. Check the internet connection.');
    if (!(err instanceof Anthropic.APIError) && !known() && !worked)
      return fail(503, 'not_set_up', 'Save a Claude API key in Settings to have scenes written.');
    log.warn({ status: err.status, error: err.message }, 'Claude could not write a scene');
    return fail(502, 'writer_failed', 'Claude could not write the scene. Try again.');
  }

  /** Asks for a scene: `{room, about, colors, lights}` in, `{colors, lights}` as `Written` out. */
  async function write({ room, about, colors, lights }) {
    const content = JSON.stringify({ room, scene: about, colours: colors, lights });
    const format = betaZodOutputFormat(Written);
    const response = await client()
      .beta.messages.create({
        model: MODEL,
        max_tokens: 16_000,
        // A request the model declines is tried on the model Anthropic names for that, within the same call.
        betas: ['server-side-fallback-2026-07-01', 'structured-outputs-2025-12-15'], // as the SDK's own parse sends
        fallbacks: 'default',
        system: SYSTEM,
        messages: [{ role: 'user', content }],
        output_config: { effort: 'medium', format },
      })
      .catch((err) => {
        throw explained(err);
      });
    // Why it stopped comes first: what a refusal or a cut-off answer holds is not a scene.
    if (response.stop_reason === 'refusal')
      throw fail(422, 'refused', 'Claude would not write that scene. Describe it another way.');
    const text = response.content.find((block) => block.type === 'text')?.text;
    const written = (() => {
      try {
        return format.parse(text);
      } catch {
        log.warn({ stop: response.stop_reason }, 'Claude answered with no scene');
        throw fail(502, 'writer_failed', 'Claude could not write the scene. Try again.');
      }
    })();
    const news = !worked || refused;
    [worked, refused] = [true, false];
    if (news) changed();
    return written;
  }

  const actions = {
    async saveKey({ key }) {
      const typed = String(key ?? '').trim();
      if (!typed) throw fail(400, 'bad_request', 'Enter a Claude API key.');
      // Asking for the model costs nothing and says whether the key is good.
      await client(typed)
        .models.retrieve(MODEL)
        .catch((err) => {
          throw explained(err, false);
        });
      config.claude = { key: typed };
      refused = false;
      await save();
      log.info('Saved a Claude API key');
    },
    async forgetKey() {
      delete config.claude;
      refused = false;
      await save();
    },
  };

  return {
    id: 'claude',
    name: 'Claude',
    actions,
    write,
    set: async () => {},
    status() {
      const kept = config.claude?.key ? [FORGET_KEY] : [];
      if (refused) {
        const message = config.claude?.key
          ? 'Claude no longer accepts the saved key. Save a new one.'
          : 'Claude no longer accepts the key or sign-in on this Mac. Save a key.';
        return { status: 'setup', message, actions: [SAVE_KEY, ...kept] };
      }
      if (known() || worked) return { status: 'ok', message: null, actions: kept };
      const message = 'Save a Claude API key to have scenes written from what you describe.';
      return { status: 'setup', message, actions: [SAVE_KEY] };
    },
    async start(_report, onChanged) {
      changed = onChanged;
      // With no key here, a sign-in made with `ant auth login` may still be found: asking for the model says so.
      const found = () => ((worked = true), changed());
      if (!known())
        client()
          .models.retrieve(MODEL)
          .then(found, () => {});
    },
    async stop() {},
  };
}
