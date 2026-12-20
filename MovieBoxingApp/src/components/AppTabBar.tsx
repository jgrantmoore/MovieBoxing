import React from 'react';
import { View, TouchableOpacity, Text, useWindowDimensions } from 'react-native';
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

/** Clears the display's corner radius at the sides. */
const BANNER_EDGE_MARGIN = 12;
/** iOS regular width class, the same boundary useContentWidth uses. */
const REGULAR_WIDTH = 768;

export function AppTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
    const insets = useSafeAreaInsets();
    const { width: windowWidth } = useWindowDimensions();
    const canRequestAds = useCanRequestAds();

    // A FIXED size, chosen per width class, rather than an adaptive one.
    //
    // ANCHORED_ADAPTIVE_BANNER was tried and cannot do what is wanted here:
    // on iOS it takes its HEIGHT from the device, not from the `width` you
    // pass, so narrowing it to 600 on an iPad left the slot just as tall -
    // measured, not assumed. There is no height prop for an anchored banner,
    // so a fixed size is the only way to make it shorter.
    //
    // 320x50 on a phone is what this was before and what Grant chose; 468x60
    // gives a tablet something proportionate without the 728x90 leaderboard.
    // Both are IAB standard sizes, so inventory is not a worry.
    const bannerSize = windowWidth >= REGULAR_WIDTH
        ? BannerAdSize.FULL_BANNER   // 468x60
        : BannerAdSize.BANNER;       // 320x50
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
                    // `insets` was read on line 28 and then never used, so the
                    // banner sat in the home-indicator strip and ran into the
                    // display's rounded corners. That is the actual cause of
                    // the overlap, and shrinking the ad was working around it.
                    paddingBottom: Math.max(insets.bottom, 10),
                    paddingLeft: insets.left + BANNER_EDGE_MARGIN,
                    paddingRight: insets.right + BANNER_EDGE_MARGIN,
                }}>
                    <BannerAd
                        unitId={adUnitId}
                        size={bannerSize}
                        onAdFailedToLoad={(error) => reportAdFailure('BannerAd', error)}
                    />
                </View>
            )}
        </View>
    );
}