import { describe, expect, it } from 'vitest';
import { assertUploadAllowed, DEFAULT_MAX_UPLOAD_BYTES, isDocumentRejectReason } from './upload-policy.ts';

describe('assertUploadAllowed', () => {
  it.each(['application/pdf', 'image/jpeg', 'image/png'])('accepts %s', (contentType) => {
    expect(assertUploadAllowed({ contentType, sizeBytes: 1000 })).toBe(contentType);
  });

  it.each(['text/html', 'image/svg+xml', 'application/zip', 'image/heic', ''])('rejects %s', (contentType) => {
    expect(() => assertUploadAllowed({ contentType, sizeBytes: 1000 })).toThrow(
      expect.objectContaining({ code: 'UNSUPPORTED_FILE_TYPE' }),
    );
  });

  it('accepts exactly the limit and rejects one byte more', () => {
    expect(() => assertUploadAllowed({ contentType: 'application/pdf', sizeBytes: DEFAULT_MAX_UPLOAD_BYTES })).not.toThrow();
    expect(() => assertUploadAllowed({ contentType: 'application/pdf', sizeBytes: DEFAULT_MAX_UPLOAD_BYTES + 1 })).toThrow(
      expect.objectContaining({ code: 'FILE_TOO_LARGE' }),
    );
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects a nonsense size: %s', (sizeBytes) => {
    expect(() => assertUploadAllowed({ contentType: 'application/pdf', sizeBytes })).toThrow(
      expect.objectContaining({ code: 'FILE_TOO_LARGE' }),
    );
  });

  it('uses a custom limit when given', () => {
    expect(() => assertUploadAllowed({ contentType: 'image/png', sizeBytes: 11 }, 10)).toThrow(
      expect.objectContaining({ code: 'FILE_TOO_LARGE' }),
    );
  });
});

describe('isDocumentRejectReason', () => {
  it('knows the reasons of the doc-worker, and nothing else', () => {
    expect(isDocumentRejectReason('ENCRYPTED')).toBe(true);
    expect(isDocumentRejectReason('encrypted')).toBe(false);
    expect(isDocumentRejectReason('VIRUS')).toBe(false);
  });
});
