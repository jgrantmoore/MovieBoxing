import React from 'react';
import { View, TouchableOpacity, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Trophy, Home, User, ArrowRightLeft } from 'lucide-react-native';
import { TourGuideZone } from 'rn-tourguide';
import { tutorialScrollBridge } from '../utils/tutorialScrollBridge';
import { BannerAd, BannerAdSize, TestIds } from 'react-native-google-mobile-ads';
import { reportAdFailure } from '@/src/utils/adFailure';
import { useCanRequestAds } from '../utils/adsConsent';
import { text as tokenText, fontScale } from '../theme/tokens';

const ICONS: Record<string, (color: string) => React.ReactNode> = {
    index: (color) => <Home color={color} size={24} />,
    leagues: (color) => <Trophy color={color} size={24} />,
    'trades/index': (color) => <ArrowRightLeft color={color} size={24} />,
    'profile/index': (color) => <User color={color} size={24} />,
};

const LABELS: Record<string, string> = {
    index: 'Home',
    leagues: 'Leagues',
    'trades/index': 'Trades',
    'profile/index': 'Profile',
};

export function AppTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
    const insets = useSafeAreaInsets();
    const canRequestAds = useCanRequestAds();
    const TAB_ORDER = ['index', 'leagues', 'trades/index', 'profile/index'];
    const adUnitId = __DEV__ ? TestIds.ADAPTIVE_BANNER : 'ca-app-pub-1695673969939729/2758331710';

    return (
        /* Outer container stacks the navigation bar vertically above the banner ad */
        <View style={{
            backgroundColor: '#020617',
            borderTopColor: '#1e293b',
            borderTopWidth: 1,
        }}>
            {/* 1. Tab Bar Row */}
            <View style={{
                flexDirection: 'row',
                height: 60,
                paddingTop: 8,
            }}>
                {TAB_ORDER.map((routeName) => {
                    const route = state.routes.find(r => r.name === routeName);
                    if (!route) return null;

                    const isFocused = state.routes[state.index]?.name === route.name;
                    // #525252 measured 2.58:1 against the #020617 bar - it failed AA outright,
                    // and it is the label telling you where you are in the app.
                    const color = isFocused ? '#dc2626' : tokenText.muted;
                    const label = LABELS[route.name];

                    const onPress = () => {
                        const event = navigation.emit({
                            type: 'tabPress',
                            target: route.key,
                            canPreventDefault: true,
                        });
                        if (!isFocused && !event.defaultPrevented) {
                            navigation.navigate(route.name);
                        }
                    };

                    const buttonContent = (
                        <TouchableOpacity
                            onPress={onPress}
                            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                        >
                            {ICONS[route.name]?.(color)}
                            <Text
                                maxFontSizeMultiplier={fontScale.tab}
                                numberOfLines={1}
                                style={{
                                color,
                                fontSize: 11,
                                marginTop: 4,
                                fontWeight: '700',
                                textAlign: 'center'
                            }}>
                                {label}
                            </Text>
                        </TouchableOpacity>
                    );

                    if (route.name === 'leagues') {
                        return (
                            <TourGuideZone
                                key={route.key}
                                zone={5}
                                text="Check out the leagues page!"
                                shape="rectangle"
                                style={{ flex: 1 }}
                            >
                                <TouchableOpacity
                                    onPress={onPress}
                                    style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                                >
                                    {ICONS[route.name]?.(color)}
                                    <Text
                                    maxFontSizeMultiplier={fontScale.tab}
                                    numberOfLines={1}
                                    style={{
                                        color,
                                        fontSize: 11,
                                        marginTop: 4,
                                        fontWeight: '700',
                                        textAlign: 'center'
                                    }}>
                                        {label}
                                    </Text>
                                </TouchableOpacity>
                            </TourGuideZone>
                        );
                    }

                    return (
                        <View key={route.key} style={{ flex: 1 }}>
                            {buttonContent}
                        </View>
                    );
                })}
            </View>

            {/* 2. Banner Ad Section directly below.

                MB-024. Mounting BannerAd requests an ad, so it is gated on
                consent exactly as InlineAd is. This one matters more than it
                looks: the tab bar is on every logged-in screen, so before the
                gate this was the app's most frequent ad request, and it went
                out while the consent form was still on screen. */}
            {canRequestAds && (
                <View style={{
                    width: '100%',
                    alignItems: 'center',
                    paddingBottom: 10,
                }}>
                    {/* ANCHORED_ADAPTIVE_BANNER, not BANNER. BANNER is a
                        fixed 320x50, so it left a gap either side on every
                        iPhone and looked lost on an iPad; the adaptive size
                        fills the width it is given and picks a sensible
                        height for the device. The test id beside it has said
                        ADAPTIVE_BANNER the whole time - the size was simply
                        not kept in step with it. */}
                    <BannerAd
                        unitId={adUnitId}
                        size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
                        onAdFailedToLoad={(error) => reportAdFailure('BannerAd', error)}
                    />
                </View>
            )}
        </View>
    );
}