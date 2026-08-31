import React from 'react';
import { View, TouchableOpacity, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Trophy, Home, User, ArrowRightLeft } from 'lucide-react-native';
import { TourGuideZone } from 'rn-tourguide';
import { tutorialScrollBridge } from '../utils/tutorialScrollBridge';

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
    const TAB_ORDER = ['index', 'leagues', 'trades/index', 'profile/index'];

    return (
        <View style={{
            flexDirection: 'row',
            backgroundColor: '#020617',
            borderTopColor: '#1e293b',
            borderTopWidth: 1,
            height: 60 + (insets.bottom > 0 ? insets.bottom / 2 : 0), // Added fixed height
            paddingTop: 8,
            paddingBottom: insets.bottom || 8,
        }}>
            {TAB_ORDER.map((routeName) => {
                const route = state.routes.find(r => r.name === routeName);
                if (!route) return null;

                const isFocused = state.routes[state.index]?.name === route.name;
                const color = isFocused ? '#dc2626' : '#525252';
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
                        // Added alignItems and justifyContent to center the content vertically
                        style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                    >
                        {ICONS[route.name]?.(color)}
                        <Text style={{
                            color,
                            fontSize: 10,
                            marginTop: 4,
                            fontWeight: '700',
                            textAlign: 'center'
                        }}>
                            {label}
                        </Text>
                    </TouchableOpacity>
                );

                if (route.name === 'leagues') {
                    const handleLeaguesPress = () => {
                        onPress();
                        const nextSent = false;
                        while (!isFocused && !nextSent) {

                        }
                        if (tutorialScrollBridge.goToNext) {
                            // Tour is active on step 5 — advance it then navigate
                            tutorialScrollBridge.goToNext();
                        }

                    };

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
                                <Text style={{
                                    color,
                                    fontSize: 10,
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
    );
}