import { Stack, useRouter, useSegments } from 'expo-router';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { storage } from '../src/utils/storage';
import { useEffect, useState } from 'react';
import { registerForPushNotificationsAsync } from '../src/utils/notifications';
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { useColorScheme, Platform } from 'react-native';
import mobileAds from 'react-native-google-mobile-ads';
import {
  getTrackingPermissionsAsync,
  requestTrackingPermissionsAsync,
  PermissionStatus,
} from 'expo-tracking-transparency';
import { apiRequest } from '../src/api/client';
import { DashboardTutorial } from '@/src/components/DashboardTutorial';
// 1. Swapped out the copilot provider import
import { TourGuideProvider } from 'rn-tourguide';
import { TutorialTooltip } from '@/src/components/TutorialTooltip';
import { tutorialScrollBridge } from '@/src/utils/tutorialScrollBridge';
import "../global.css";
import { FirstLaunchProvider, useFirstLaunch } from '@/src/context/FirstLaunchContext';

function RootLayoutNav() {
  const { session, loading } = useAuth();
  const { isFirstLaunch } = useFirstLaunch();
  const [routedToRegister, setRoutedToRegister] = useState(false);
  const segments = useSegments();
  const router = useRouter();
  const [preventOutside, setPreventOutside] = useState(true);

  useEffect(() => {
    tutorialScrollBridge.setPreventOutside = setPreventOutside;
    return () => { tutorialScrollBridge.setPreventOutside = null; };
  }, []);

  useEffect(() => {
    const setupNotifications = async () => {
      const token = await registerForPushNotificationsAsync();

      if (token) {
        // Send token to your PostgreSQL DB table (e.g., UserPushTokens)
        try {
          await apiRequest('/user/save-push-token', {
            method: 'POST',
            body: JSON.stringify({ pushToken: token }),
          });
        } catch (err) {
          console.error("Failed to sync push token with backend:", err);
        }
      }
    };

    setupNotifications();
  }, []);

  // Initialize App Tracking Transparency & AdMob
  useEffect(() => {
    const initTrackingAndAds = async () => {
      try {
        if (Platform.OS === 'ios') {
          const { status } = await getTrackingPermissionsAsync();
          if (status === PermissionStatus.UNDETERMINED) {
            const result = await requestTrackingPermissionsAsync();
            console.log('[ATT] Tracking authorization result:', result.status);
          } else {
            console.log('[ATT] Existing tracking authorization status:', status);
          }
        }

        // Configure test devices before initializing SDK
        await mobileAds().setRequestConfiguration({
          // 'EMULATOR' ensures simulators always get test ads
          // You can also add physical test device IDs to this array
          testDeviceIdentifiers: ['EMULATOR'],
        });

        const adapterStatuses = await mobileAds().initialize();
        console.log('[AdMob] SDK initialized successfully:', adapterStatuses);
      } catch (err) {
        console.error('[AdMob / ATT] Initialization error:', err);
      }
    };

    initTrackingAndAds();
  }, []);

  //Route to register if first launch, otherwise route based on auth status
  useEffect(() => {
    // Wait for both Auth and First Launch check to finish
    if (loading || isFirstLaunch === null) return;

    const inAuthGroup = segments[0] === '(auth)';

    if (isFirstLaunch && !routedToRegister) {
      router.replace('/register');
      setRoutedToRegister(true);
      return;
    } else if (!session && !inAuthGroup) {
      router.replace('/login');
    } else if (session && inAuthGroup) {
      router.replace('/(tabs)');
    }
  }, [session, loading, isFirstLaunch, segments]);

  const colorScheme = useColorScheme();

  // Choose your app's base background color
  const APP_BACKGROUND_COLOR = '#020617';

  // Create a custom theme object overriding the default canvas colors
  const CustomTheme = {
    ...(colorScheme === 'dark' ? DarkTheme : DefaultTheme),
    colors: {
      ...(colorScheme === 'dark' ? DarkTheme.colors : DefaultTheme.colors),
      background: APP_BACKGROUND_COLOR, // <-- Fixes the swipe-back flash
      card: APP_BACKGROUND_COLOR,       // <-- Fixes native header background flashes
    },
  };


  return (
    <ThemeProvider value={CustomTheme}>
      {/* 2. Swapped Provider to TourGuideProvider */}
      <TourGuideProvider
        tooltipComponent={TutorialTooltip}
        backdropColor="rgba(2, 6, 23, 0.85)"
        // TourGuide provides a wrapperStyle configuration prop to zero-out padding/backgrounds
        wrapperStyle={{
          backgroundColor: 'transparent',
          borderRadius: 24,
          padding: 0,
        }}
        tooltipStyle={{
          top: -90
        }}
        // Avoid default rounded mask shapes overriding your square card sections
        verticalOffset={0}
        preventOutsideInteraction={preventOutside}
      >
        <Stack
          screenOptions={{
            headerShown: false,
            gestureEnabled: true,
            gestureDirection: 'horizontal',
            animation: 'slide_from_right',
            contentStyle: { backgroundColor: '#020617' },
          }}
        >
          {/* Define your privacy screen specifically if you want to customize it */}
          <Stack.Screen name="privacy" options={{ headerShown: false }} />
          <Stack.Screen name="contact" options={{ headerShown: false }} />
        </Stack>
      </TourGuideProvider>
      {/* Tutorial Component */}
      <DashboardTutorial page={segments} />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <FirstLaunchProvider>
        <RootLayoutNav />
      </FirstLaunchProvider>
    </AuthProvider>
  );
}