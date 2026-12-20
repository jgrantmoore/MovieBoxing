/**
 * How an ad that did not load gets reported.
 *
 * WHY THIS EXISTS AT ALL
 * ----------------------
 * `InlineAd` logged a failed load with `console.error`, which in a debug
 * build raises the **red LogBox banner** over the app. The failure that
 * actually happens is `com.google.admob Code=2 "The network connection was
 * lost."` - a blip, not a fault - so testers were shown what reads as a crash
 * because the network hiccupped.
 *
 * Switching to `console.warn` is not the fix it looks like: LogBox shows
 * warnings too, just in yellow. Quieting this properly means not routing an
 * ordinary outcome through LogBox at all, while still being loud about the
 * failures that mean somebody has broken something.
 *
 * Note that LogBox exists only in development. A release build shows nothing
 * either way, so no end user has ever seen these - this is about the people
 * testing the app, which right now is the people shipping it.
 *
 * ROUTINE vs NOT
 * --------------
 * iOS `GADErrorCode`. An ad request that finds no ad, loses the network, hits
 * a server error or times out is an expected operational outcome: log it
 * where a developer can find it and move on. An **invalid request** (code 0)
 * is different - it means a wrong ad unit id, a malformed request or a broken
 * configuration, it will never fix itself, and it deserves a warning.
 */
const ROUTINE_CODES = new Set([
    1, // noFill - no ad available for this request
    2, // networkError - the observed one
    3, // serverError
    5, // timeout
]);

/** Error-code spellings this library has used, in place of a number. */
const ROUTINE_TEXT = ['no-fill', 'no_fill', 'network-error', 'network_error', 'timeout'];

/**
 * The numeric GADErrorCode, from whichever shape the error arrived in.
 * `error.code` may be a number, or a string like `googleMobileAds/no-fill`,
 * or absent - in which case the message itself carries `Code=2`.
 */
export function extractAdErrorCode(error: unknown): number | null {
    const raw = (error as { code?: unknown } | null)?.code;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;

    const message = (error as Error | null)?.message ?? '';
    const match = /Code=(-?\d+)/.exec(message);
    if (match) return Number(match[1]);

    return null;
}

export function isRoutineAdFailure(error: unknown): boolean {
    const code = extractAdErrorCode(error);
    if (code !== null) return ROUTINE_CODES.has(code);

    // No code to go on: fall back to the text of whichever field carries it.
    const text = `${(error as { code?: unknown } | null)?.code ?? ''} ${
        (error as Error | null)?.message ?? ''
    }`.toLowerCase();
    return ROUTINE_TEXT.some(t => text.includes(t));
}

/**
 * AdMob appends the whole `gad_response_info` dump to its messages, which
 * runs to many lines and buries the one line that says what happened.
 *
 * Taking the first line is not enough, and a test is what established that:
 * the dump starts on the SAME line, after `UserInfo={`, so the newline only
 * falls partway through it. The cut has to be at the marker, not the break.
 */
export function summarizeAdError(error: unknown): string {
    const message = (error as Error | null)?.message ?? String(error ?? 'unknown error');

    let summary = message.split('\n')[0];
    for (const marker of [' UserInfo={', 'UserInfo={', 'gad_response_info=']) {
        const at = summary.indexOf(marker);
        if (at !== -1) summary = summary.slice(0, at);
    }
    return summary.trim().replace(/[,\s]+$/, '');
}

export function reportAdFailure(source: string, error: unknown): void {
    const code = extractAdErrorCode(error);
    const line = `[${source}] no ad${code === null ? '' : ` (code ${code})`}: ${summarizeAdError(error)}`;

    // console.log does not raise a LogBox notification; console.warn does.
    if (isRoutineAdFailure(error)) console.log(line);
    else console.warn(line);
}
