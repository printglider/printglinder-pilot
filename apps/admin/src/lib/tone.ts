/**
 * What a status says, the same everywhere in the panel: working (ok), needs a look (warn), failing (bad), or off and
 * not set up (idle). The rules choose a tone and, for a device, a glyph (lib/glyph.ts); the components draw them (a
 * glyph, a dot, a device light).
 */
export type Tone = 'ok' | 'warn' | 'bad' | 'idle';

/** Most urgent first: failing, needs a look, off or waiting, working. For lists of things to check (D-157). */
export const TONE_URGENCY: Readonly<Record<Tone, number>> = { bad: 0, warn: 1, idle: 2, ok: 3 };
