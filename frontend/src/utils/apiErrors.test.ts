import { describe, it, expect } from 'vitest';
import { ApiRequestError } from '@api/client';
import { parseLoadError } from './apiErrors';

const opts = {
  notFound: 'Note not found',
  failedFallback: 'Failed to load note',
};

describe('parseLoadError', () => {
  it('returns notFound for ApiRequestError with 404', () => {
    const err = new ApiRequestError(404, null);
    expect(parseLoadError(err, opts)).toBe('Note not found');
  });

  it('formats other ApiRequestError statuses with the status code and message', () => {
    const err = new ApiRequestError(500, { error: 'Internal Server Error' }, 'boom');
    expect(parseLoadError(err, opts)).toBe('Error 500: boom');
  });

  it('returns err.message for plain Error', () => {
    expect(parseLoadError(new Error('network'), opts)).toBe('network');
  });

  it('falls back to failedFallback for non-Error values', () => {
    expect(parseLoadError('string', opts)).toBe('Failed to load note');
    expect(parseLoadError(null, opts)).toBe('Failed to load note');
    expect(parseLoadError(undefined, opts)).toBe('Failed to load note');
    expect(parseLoadError({ some: 'object' }, opts)).toBe('Failed to load note');
  });

  it('uses the per-call options labels', () => {
    const dbOpts = {
      notFound: 'Database not found',
      failedFallback: 'Failed to load database',
    };
    expect(parseLoadError(new ApiRequestError(404, null), dbOpts)).toBe(
      'Database not found',
    );
    expect(parseLoadError(123, dbOpts)).toBe('Failed to load database');
  });
});
