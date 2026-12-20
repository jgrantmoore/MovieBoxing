import React from 'react';
import { View, Text, TouchableOpacity, Linking } from 'react-native';
import { ArrowUpCircle } from 'lucide-react-native';

import { SOCIAL_BUTTON_HEIGHT } from '@/src/theme/tokens';

/**
 * MB-056. The hard half of the version gate.
 *
 * Rendered IN PLACE OF the navigator rather than over it, so there is no route
 * underneath to reach by any means - no back gesture, no deep link, no
 * notification tap. A modal would only have covered the app.
 *
 * There is deliberately no dismiss, no "continue anyway" and no close button.
 * This screen exists for the case where an old build talking to the current
 * API would do something wrong - the MB-014 shape of problem, where the server
 * has moved on - so letting someone past it defeats the only reason to have
 * it. The soft prompt is the other tier, and that one is dismissable.
 */
export function UpdateRequiredScreen({ storeUrl }: { storeUrl: string | null }) {
    const openStore = () => {
        if (!storeUrl) return;
        // Nothing to catch usefully: if the store will not open there is no
        // second route out of this screen to offer.
        Linking.openURL(storeUrl).catch(() => {});
    };

    return (
        // A plain View, not SafeAreaView: this renders in place of the
        // navigator, so there is no SafeAreaProvider above it. The content is
        // centred, so there are no insets to respect anyway.
        <View className="flex-1 bg-[#020617]">
            <View className="flex-1 items-center justify-center px-8">
                <View className="bg-red-950/40 p-5 rounded-3xl mb-6">
                    <ArrowUpCircle size={44} color="#dc2626" />
                </View>

                <Text className="text-white font-black italic text-3xl text-center mb-3">
                    TIME TO UPDATE
                </Text>

                <Text className="text-neutral-400 text-center text-base leading-6 mb-8">
                    This version of MovieBoxing is no longer supported. Grab the latest
                    one from the App Store and you will be straight back in the ring.
                </Text>

                {/* Only drawn when there is somewhere to send them. A button
                    that does nothing is worse than no button on a screen whose
                    whole purpose is to point at the exit. */}
                {storeUrl && (
                    <TouchableOpacity
                        onPress={openStore}
                        activeOpacity={0.8}
                        className="bg-red-600 rounded-2xl w-full flex-row items-center justify-center"
                        style={{ height: SOCIAL_BUTTON_HEIGHT }}
                    >
                        <Text className="text-white font-black italic text-base uppercase tracking-wide">
                            Update Now
                        </Text>
                    </TouchableOpacity>
                )}
            </View>
        </View>
    );
}
