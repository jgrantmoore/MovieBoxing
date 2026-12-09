import React, { useEffect } from 'react';
import { Tabs } from 'expo-router';
import { Trophy, Home, User, ArrowRightLeft } from 'lucide-react-native';
import { HeaderLogo } from '../../src/components/HeaderLogo';
import { TourGuideZone } from 'rn-tourguide';
import { AppTabBar } from '../../src/components/AppTabBar';

import { View } from 'react-native';

export default function TabLayout() {

  return (
    <Tabs
      tabBar={(props) => <AppTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: '#020617', borderBottomColor: '#1e293b', borderBottomWidth: 1 },
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '900' },
        headerTitleAlign: 'center',
        headerTitle: () => <HeaderLogo />,
        headerBackButtonDisplayMode: "minimal"
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => <Home color={color} size={24} />,
        }}
      />
      <TourGuideZone zone={4} text="Check out the leagues page!" shape="rectangle">
        <Tabs.Screen
          name="leagues"
          options={{
            title: 'Leagues',
            tabBarIcon: ({ color }) => <Trophy color={color} size={24} />,
          }}
        />
      </TourGuideZone>
      <Tabs.Screen
        name="leagues/[id]"
        options={{
          href: null, // <--- Makes it not show in tab bar
        }}
      />
      <Tabs.Screen
        name="trades/index"
        options={{
          title: 'Trades',
          tabBarIcon: ({ color }) => <ArrowRightLeft color={color} size={24} />,
        }}
      />
      <Tabs.Screen
        name="profile/index"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color }) => <User color={color} size={24} />,
        }}
      />
      <Tabs.Screen
        name="profile/[id]"
        options={{
          href: null, // <--- Makes it not show in tab bar
        }}
      />
      <Tabs.Screen
        name="profile/settings"
        options={{
          href: null, // <--- Makes it not show in tab bar
        }}
      />
      <Tabs.Screen
        name="profile/edit"
        options={{
          href: null, // <--- Makes it not show in tab bar
        }}
      />
      
    </Tabs>
  );
}