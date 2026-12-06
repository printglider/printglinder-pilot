import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Rejection } from './rejection.ts';

const run = promisify(execFile);

/**
 * External programs, run as separate processes with a timeout (D-084, D-085):
 * - qpdf (Apache 2.0): repairs broken PDFs, removes owner-password encryption, draws printable
 *   annotations and filled form fields into the page content;
 * - pdftoppm from poppler-utils (GPL, used as a separate program): renders preview images.
 * Both are installed in the Docker image; on a developer machine without them, the tests that need
 * them are skipped.
 */
export interface PdfTools {
  normalize(pdf: Uint8Array): Promise<Uint8Array>;
  renderPreviews(pdf: Uint8Array, pages: number): Promise<Uint8Array[]>;
}

export function cliPdfTools(options: { timeoutMs: number }): PdfTools {
  return {
    async normalize(pdf) {
      return withTempDir(async (dir) => {
        const input = join(dir, 'in.pdf');
        const output = join(dir, 'out.pdf');
        await writeFile(input, pdf);
        try {
          await run(
            'qpdf',
            [
              '--decrypt', // works only when no password is needed to OPEN the file (owner password only)
              '--generate-appearances', // so filled form fields have something to draw
              '--flatten-annotations=print', // draw what would print into the page, drop the rest later
              '--object-streams=disable',
              input,
              output,
            ],
            { timeout: options.timeoutMs, maxBuffer: 1024 * 1024 },
          );
        } catch (error) {
          const e = error as { code?: number | string; stderr?: string; killed?: boolean };
          // qpdf exit code 3 = succeeded with warnings (typical of slightly broken files): accept.
          if (e.code !== 3) {
            if (e.killed) throw new Error('qpdf timed out'); // retried, then PROCESSING_FAILED
            if (/password/i.test(e.stderr ?? '')) throw new Rejection('ENCRYPTED', 'PDF needs a password to open');
            throw new Rejection('CORRUPT', `qpdf could not read the file: ${(e.stderr ?? '').slice(0, 300)}`);
          }
        }
        return new Uint8Array(await readFile(output));
      });
    },

    async renderPreviews(pdf, pages) {
      if (pages < 1) return [];
      return withTempDir(async (dir) => {
        const input = join(dir, 'in.pdf');
        await writeFile(input, pdf);
        // Small images for a phone screen: longest side 400 px.
        await run('pdftoppm', ['-png', '-scale-to', '400', '-f', '1', '-l', String(pages), input, join(dir, 'p')], {
          timeout: options.timeoutMs,
          maxBuffer: 1024 * 1024,
        });
        // pdftoppm names files p-1.png, p-01.png or p-001.png depending on the page count: sort by number.
        const files = (await readdir(dir))
          .filter((f) => /^p-\d+\.png$/.test(f))
          .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
        return Promise.all(files.map(async (f) => new Uint8Array(await readFile(join(dir, f)))));
      });
    },
  };
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'selfprint-doc-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** True if a program is on the PATH; used to skip tests on machines without qpdf/poppler. */
export async function hasProgram(name: string, versionFlag = '--version'): Promise<boolean> {
  try {
    await run(name, [versionFlag], { timeout: 5000 });
    return true;
  } catch (error) {
    // pdftoppm prints its version and exits 99 with -v: present all the same.
    return (error as { code?: number | string }).code !== 'ENOENT';
  }
}
