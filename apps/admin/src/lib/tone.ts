/**
 * What a status says, the same everywhere in the panel: working (ok), needs a look (warn), failing (bad), or off and
 * not set up (idle). The rules choose a tone; the components draw it (a dot, a device light).
 */
export type Tone = 'ok' | 'warn' | 'bad' | 'idle';
