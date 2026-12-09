import { describe, expect, it } from 'vitest';
import { ApiRequestError } from './client';
import { commonErrorMessage, ERROR_TEXT, errorText } from './error-messages';

describe('commonErrorMessage', () => {
  it.each([
    ['ADMIN_TOKEN_REQUIRED', ERROR_TEXT.sessionExpired],
    ['ADMIN_TOKEN_INVALID', ERROR_TEXT.sessionExpired],
    ['NO_ACCOUNT', ERROR_TEXT.noAccount],
    ['TENANT_NOT_FOUND', ERROR_TEXT.shopNotFound],
    ['OWNER_ONLY', ERROR_TEXT.ownerOnly],
    ['VALIDATION_FAILED', ERROR_TEXT.validation],
    ['NETWORK_ERROR', ERROR_TEXT.network],
    ['INTERNAL_ERROR', ERROR_TEXT.unexpected],
    ['UNEXPECTED_RESPONSE', ERROR_TEXT.unexpected],
    ['A_CODE_ADDED_LATER', ERROR_TEXT.unexpected],
  ])('%s', (code, text) => {
    expect(commonErrorMessage(code)).toBe(text);
  });
});

describe('errorText', () => {
  it('uses the route mapping for an API error', () => {
    const error = new ApiRequestError('revokeAgent', 404, 'AGENT_NOT_FOUND');
    expect(errorText(error, (code) => (code === 'AGENT_NOT_FOUND' ? ERROR_TEXT.agentNotFound : ERROR_TEXT.unexpected))).toBe(
      ERROR_TEXT.agentNotFound,
    );
  });

  it('falls back to the common codes without a mapping', () => {
    expect(errorText(new ApiRequestError('getAdminMe', 403, 'NO_ACCOUNT'))).toBe(ERROR_TEXT.noAccount);
  });

  it('never shows what a bug threw', () => {
    expect(errorText(new Error('Cannot read properties of undefined'))).toBe(ERROR_TEXT.unexpected);
  });
});
