import {
    extractAdErrorCode,
    isRoutineAdFailure,
    summarizeAdError,
} from '../utils/adFailure';

/** The real one, as Metro logged it on 2026-12-20. */
const OBSERVED = Object.assign(
    new Error(
        'Error Domain=com.google.admob Code=2 "The network connection was lost." ' +
        'UserInfo={NSLocalizedDescription=The network connection was lost., gad_response_info=  ** Response Info **\n' +
        '    Response ID: (null)\n' +
        '  ** Loaded Adapter Response **'
    ),
    {}
);

describe('extractAdErrorCode', () => {
    it('reads a numeric code off the error', () => {
        expect(extractAdErrorCode({ code: 3 })).toBe(3);
    });

    it('parses the code out of the message when there is no code field', () => {
        expect(extractAdErrorCode(OBSERVED)).toBe(2);
    });

    it('returns null when there is nothing to read', () => {
        expect(extractAdErrorCode(new Error('something went wrong'))).toBeNull();
        expect(extractAdErrorCode(null)).toBeNull();
        expect(extractAdErrorCode(undefined)).toBeNull();
    });
});

describe('isRoutineAdFailure', () => {
    it('treats the observed network error as routine', () => {
        expect(isRoutineAdFailure(OBSERVED)).toBe(true);
    });

    it('treats no fill, server error and timeout as routine', () => {
        expect(isRoutineAdFailure({ code: 1 })).toBe(true);
        expect(isRoutineAdFailure({ code: 3 })).toBe(true);
        expect(isRoutineAdFailure({ code: 5 })).toBe(true);
    });

    it('does NOT treat an invalid request as routine, because it never fixes itself', () => {
        expect(isRoutineAdFailure({ code: 0 })).toBe(false);
    });

    it('falls back to the text when no numeric code is present', () => {
        expect(isRoutineAdFailure({ code: 'googleMobileAds/no-fill' })).toBe(true);
        expect(isRoutineAdFailure({ code: 'googleMobileAds/network-error' })).toBe(true);
        expect(isRoutineAdFailure({ code: 'googleMobileAds/invalid-request' })).toBe(false);
    });

    it('is not routine when there is nothing to go on, so it stays loud', () => {
        expect(isRoutineAdFailure(new Error('mystery'))).toBe(false);
    });
});

describe('summarizeAdError', () => {
    it('keeps only the first line, dropping the response-info dump', () => {
        const summary = summarizeAdError(OBSERVED);
        expect(summary).toContain('The network connection was lost.');
        expect(summary).not.toContain('Response Info');
        expect(summary.split('\n')).toHaveLength(1);
    });

    it('survives a non-Error', () => {
        expect(summarizeAdError('plain string')).toBe('plain string');
        expect(summarizeAdError(null)).toBe('unknown error');
    });
});
