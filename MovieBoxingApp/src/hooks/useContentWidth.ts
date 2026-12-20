import { useWindowDimensions } from 'react-native';

/**
 * UI-008. How wide the content column should be, and how far it sits from the
 * edges, at whatever width the app currently has.
 *
 * `app.json` sets `ios.supportsTablet: true`, so this ships to iPad as a
 * first-class target. Every screen but the leagues page was a fixed phone
 * layout, which on an 1194pt-wide iPad means a login form stretched across
 * the whole display - measured at 1198pt in landscape before this change.
 *
 * WIDTH, NOT DEVICE, AND NOT ORIENTATION. Read from `useWindowDimensions`
 * rather than `Dimensions.get` so it tracks changes rather than freezing at
 * whatever the app launched with. That matters because the shipped binary has
 * `UIRequiresFullScreen: false`, so the app can be dragged into Split View and
 * handed an arbitrary width at any moment - and because iPad landscape is
 * permitted whatever `app.json` says (Expo's prebuild writes all four
 * orientations into `UISupportedInterfaceOrientations~ipad`).
 *
 * 768 is the iOS regular-width-class boundary. Below it - every iPhone, and a
 * narrow Split View pane - the gutter is whatever the screen already used, so
 * ADOPTING THIS CHANGES NOTHING ON A PHONE. That is why `compactGutter` is a
 * parameter rather than a constant: screens here do not agree on their phone
 * padding (the dashboard is `px-3`, most others `px-6`), and quietly unifying
 * them would be a visual change to every iPhone screen, which is not what this
 * item is for.
 */

/** The iOS regular width class begins here. */
export const REGULAR_WIDTH_BREAKPOINT = 768;

/**
 * The widest the content column is allowed to get.
 *
 * Not a round number for its own sake: much past this a line of body text
 * stops being comfortable to read, and the page starts to look like a phone
 * layout that has been pulled apart rather than a tablet one.
 */
export const CONTENT_MAX_WIDTH = 760;

export interface ContentWidth {
    /** True at iPad widths and wide Split View panes. */
    isRegularWidth: boolean;
    /** Horizontal padding: the phone value below the breakpoint. */
    gutter: number;
    /** Cap for the centred column. */
    maxWidth: number;
    /**
     * The column itself, ready to apply.
     *
     * Goes on a plain `View`'s `style` or straight onto a `ScrollView`'s
     * `contentContainerStyle` - most screens here scroll, and on those the
     * content container IS the column, so there is nothing to wrap.
     *
     * `alignSelf` is the part that matters and the part that is easy to drop:
     * `maxWidth` alone leaves the column pinned to the left of a wide screen,
     * which looks more broken than stretching did.
     */
    columnStyle: {
        paddingHorizontal: number;
        maxWidth: number;
        width: '100%';
        alignSelf: 'center';
    };
    /**
     * The same column WITHOUT horizontal padding, for screens that already pad
     * their own rows.
     *
     * The league arena is the case: its list header and every row carry
     * `px-6`. Adding a gutter on top would double the padding on iPhone, which
     * is a visible change to a phone layout this item has no business making.
     * Capping and centring is all those screens need.
     */
    columnBounds: {
        maxWidth: number;
        width: '100%';
        alignSelf: 'center';
    };
}

/**
 * @param compactGutter the screen's existing phone padding, in points, so it
 *   is preserved below the breakpoint. Defaults to 24 (`px-6`), the common case.
 */
export function useContentWidth(compactGutter: number = 24): ContentWidth {
    const { width } = useWindowDimensions();
    const isRegularWidth = width >= REGULAR_WIDTH_BREAKPOINT;

    const gutter = isRegularWidth ? 40 : compactGutter;

    return {
        isRegularWidth,
        gutter,
        maxWidth: CONTENT_MAX_WIDTH,
        columnStyle: {
            paddingHorizontal: gutter,
            maxWidth: CONTENT_MAX_WIDTH,
            width: '100%',
            alignSelf: 'center',
        },
        columnBounds: {
            maxWidth: CONTENT_MAX_WIDTH,
            width: '100%',
            alignSelf: 'center',
        },
    };
}
