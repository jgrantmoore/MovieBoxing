/**
 * The first tokens in this app.
 *
 * Before this file every colour and every type size was a literal in whichever
 * file used it, which is why Dark Mode, Increased Contrast and a future light
 * appearance were all blocked by the same missing piece. This is deliberately
 * small: it covers the leagues page and the movie card, and the rest of the app
 * still uses literals. Grow it as screens are touched rather than in one sweep.
 *
 * `/impeccable audit` findings A3, A7 and A13.
 */

/**
 * Text colours, measured against the surfaces they are actually used on.
 *
 * The greys below are NOT the Tailwind neutral ramp. The audit measured the old
 * values and four of them failed WCAG AA:
 *
 *   old #525252 on #020617 -> 2.58:1   (the "TEAM TOTAL" label, the inactive tab)
 *   old #404040 on #171717 -> 1.73:1   (an empty slot's "$0.0" - all but invisible)
 *   old #737373 on #020617 -> 4.25:1   ("MANAGE YOUR ROSTERS")
 *   old #dc2626 on #171717 -> 3.71:1   (the selected sort row, at 12px)
 *
 * Normal text needs 4.5:1. Large text (>=18.66px bold, or >=24px) needs 3:1,
 * which is why `accent` stays exactly as it was for the big team total - that
 * one measured 4.18:1 and passes as large text. The brand red is unchanged; it
 * is only *paired* differently.
 */
export const text = {
    /** Primary copy on any surface here. 20.17:1 page, 17.93:1 card. */
    primary: '#ffffff',
    /** Secondary copy. 8.00:1 page, 7.11:1 card. */
    secondary: '#a3a3a3',
    /**
     * Micro-labels - the mono uppercase kickers. Replaces #737373 and #525252.
     * 7.17:1 page, 6.37:1 card. These need the full 4.5:1 and get no large-text
     * allowance: at 11px they are normal text however bold they look.
     */
    muted: '#9a9a9a',
    /**
     * Disabled / empty-slot text. Replaces #404040, which measured 1.73:1 on a
     * card - effectively invisible. This is the darkest grey that still clears
     * AA on the *card*, which is the surface it is used on: 4.54:1 card,
     * 5.11:1 page. Anything quieter fails somewhere.
     */
    disabled: '#808080',
    /** The brand red, unchanged. Large text only - see `accentReadable`. */
    accent: '#dc2626',
    /**
     * The brand red for text below 18.66px bold. #dc2626 measures 3.71:1 on a
     * card and 4.18:1 on the page, both of which fail for normal text. This
     * clears it on both - 5.86:1 page, 5.21:1 card - while staying
     * recognisably the same red.
     */
    accentReadable: '#f05454',
} as const;

/** Surfaces. Unchanged values: the audit flagged the slate/neutral mix (A13) as
 *  a friction to report, not to fix, because the user asked for the incumbent
 *  look to be preserved. Named here so the inconsistency is at least visible in
 *  one place instead of spread across twenty files. */
export const surface = {
    /** The page. Tailwind slate-950 - blue-black, unlike the cards. */
    page: '#020617',
    /** Cards and controls. Tailwind neutral-900 - a true grey. */
    card: '#171717',
    /** Raised controls. Tailwind neutral-800. */
    raised: '#262626',
} as const;

/**
 * Caps on Dynamic Type growth.
 *
 * React Native scales every `fontSize` by the reader's text setting by default,
 * and nothing in this app capped it. At `accessibility-extra-large` the result
 * was not "large text" but a broken screen: "YOUR LEAGUES" wrapped mid-word to
 * "YOUR / LEAG / UES", the whole viewport filled with the title and the sort
 * control, no league was visible at all, and the tab bar labels overlapped each
 * other and grew down into the banner ad.
 *
 * So the fix is not to switch scaling on - it was always on - but to bound it,
 * and to let the containers flex. A cap is a last resort the HIG tolerates for
 * dense, fixed-geometry UI; it is not a licence to pin text.
 *
 * ---
 *
 * THE IMPORTANT PART: these are caps on GEOMETRY, not on role.
 *
 * A first attempt gave each role its own cap - display 1.3, heading 1.5, body
 * 2.0, micro 1.4 - which was wrong, and visibly so. Different caps mean
 * different growth rates, so as the reader turns text up, body text closes on
 * the headings and the type hierarchy inverts. The page stops looking designed.
 *
 * Everything that shares a column and can reflow therefore shares ONE cap, and
 * the hierarchy holds at every size. The exceptions are the two places where
 * the container genuinely cannot give: a fixed-width card and a four-across tab
 * bar. `display` is a third exception for one measured reason, not a stylistic
 * one - see below.
 */
export const fontScale = {
    /**
     * Everything in the page's main column: headings, body, controls and the
     * mono micro-labels. One number, so relative sizes never change.
     */
    content: 1.6,
    /**
     * The 5xl page title only. At 48px it is the one string wide enough to
     * break *inside a word* rather than wrap between words - measured: at 1.6
     * "LEAGUES" alone exceeds the column. 1.3 is the largest that still wraps
     * on a word boundary on a 402pt-wide phone.
     */
    display: 1.3,
    /** Text inside the 120pt movie card, which cannot reflow sideways. */
    card: 1.3,
    /** Tab bar labels: four across one row, so they collide before anything else. */
    tab: 1.2,
} as const;

/**
 * The smallest type size this app ships.
 *
 * iOS sets an 11pt floor. The leagues page had `text-[8px]`, `text-[9px]` and
 * `text-[10px]` labels, all below it before any scaling is considered.
 *
 * APPLIED on the leagues page, the movie card and the tab bar (2026-12-17).
 * It was applied once before and reverted in 7a56a0c, so the history is worth
 * knowing: raising these sizes is NOT free. The card is 120pt wide and cannot
 * reflow sideways, so the date line and the roster badge are the two places
 * that feel it first. Check those before raising anything else.
 *
 * Every other screen is still below the floor - see UI-004. Raise them when
 * the screen is touched, not in one sweep, and look at the result each time.
 */
export const MIN_FONT_SIZE = 11;

/**
 * The height of a social sign-in button.
 *
 * It is a token because two of them sit together and the pair has to match.
 * Apple's `AppleAuthenticationButton` is a native view that takes a numeric
 * height, so it cannot be sized by Tailwind padding like everything else on
 * those screens; the Google button next to it was `py-4`, which left its
 * height depending on its label's line height. The two happened to land close
 * enough to look almost right, which is the worst kind of close.
 *
 * 52 clears Apple's 44pt minimum touch target with room for the border.
 *
 * APPLIED on the login and register screens (2026-12-19).
 */
export const SOCIAL_BUTTON_HEIGHT = 52;
