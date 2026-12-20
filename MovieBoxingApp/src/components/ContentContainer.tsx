import React from 'react';
import { View, type ViewProps } from 'react-native';

import { useContentWidth } from '@/src/hooks/useContentWidth';

/**
 * UI-008. A centred column that stops content stretching across an iPad.
 *
 * Wrap a screen's content in this instead of repeating the width maths. On a
 * phone it is a no-op in all but name: the gutter is the 24pt the app already
 * used and the max width is never reached, so phone layouts are untouched.
 *
 * `self-center` is what actually centres it - `maxWidth` alone would leave the
 * column pinned to the left on a wide screen, which looks more broken than
 * stretching did.
 */
export function ContentContainer({ style, children, ...rest }: ViewProps) {
    const { columnStyle } = useContentWidth();

    return (
        <View {...rest} style={[columnStyle, style]}>
            {children}
        </View>
    );
}
