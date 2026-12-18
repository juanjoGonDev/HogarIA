import { readCalendarErrorCode } from './calendar-error';

describe('readCalendarErrorCode', () => {
  it('reads a code from the wrapped HTTP error used by the error interceptor', () => {
    expect(
      readCalendarErrorCode({ original: { error: { code: 'PARTICIPANT_RESTRICTION_CONFLICT' } } })
    ).toBe('PARTICIPANT_RESTRICTION_CONFLICT');
  });

  it('reads a direct HTTP error response code', () => {
    expect(
      readCalendarErrorCode({ error: { code: 'PARTICIPANT_RESTRICTIONS_UNVERIFIABLE' } })
    ).toBe('PARTICIPANT_RESTRICTIONS_UNVERIFIABLE');
  });

  it('does not treat arbitrary message text or malformed values as a code', () => {
    expect(readCalendarErrorCode({ message: 'La respuesta no respeta el contrato' })).toBeNull();
    expect(readCalendarErrorCode(null)).toBeNull();
  });
});
