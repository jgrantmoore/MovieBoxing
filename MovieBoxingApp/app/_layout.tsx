import { Stack, useRouter, useSegments } from 'expo-router';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { storage } from '../src/utils/storage';
import { useEffect, useState } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { useColorScheme, Platform } from 'react-native';
import mobileAds, { AdsConsent } from 'react-native-google-mobile-ads';
import {
  getTrackingPermissionsAsync,
  requestTrackingPermissionsAsync,
  PermissionStatus,
} from 'expo-tracking-transparency';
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

  // MB-024. The notification permission request used to live here, firing at
  // the very first launch before the user had an account, a league or any
  // reason to want a reminder. It now runs when someone joins or creates a
  // league — see JoinLeagueModal and leagues/create — which is the moment a
  // release reminder starts making sense, and the moment they are most likely
  // to say yes. iOS only ever shows that prompt once, so asking at the wrong
  // time spends the single chance.
  //
  // (MB-015 removed the push-token POST that used to sit here; MB-050 covers
  // bringing it back when there is a server to receive it.)

  // Consent, tracking permission and the ads SDK — MB-024.
  //
  // Three things were wrong with doing this at launch. There was no UMP
  // consent flow at all, which is required to serve ads to users in the EEA
  // and the UK. The ATT prompt fired on a cold first launch, before login,
  // with nothing on screen to explain it. And the order matters: Google's own
  // guidance is consent first, then ATT, then initialize.
  //
  // It now waits for a session, so the prompts arrive after someone has signed
  // in and seen the app rather than ahead of it. Ads only render inside the
  // logged-in tabs (InlineAd), so nothing is delayed that was being shown.
  const [adsReady, setAdsReady] = useState(false);
  useEffect(() => {
    if (!session || adsReady) return;

    const initConsentAndAds = async () => {
      try {
        // 1. UMP. gatherConsent requests a fresh info update and shows the
        //    form only where one is required, so it is a no-op outside the
        //    regions that need it.
        try {
          const consentInfo = await AdsConsent.gatherConsent();
          console.log('[UMP] consent status:', consentInfo.status,
            '| can request ads:', consentInfo.canRequestAds);
        } catch (consentErr) {
          // Do NOT give up on the SDK here. A consent failure must not take
          // the whole app's ads down; the SDK falls back to non-personalized.
          console.warn('[UMP] consent gathering failed; continuing non-personalized.', consentErr);
        }

        // 2. ATT, after consent and only on iOS.
        if (Platform.OS === 'ios') {
          const { status } = await getTrackingPermissionsAsync();
          if (status === PermissionStatus.UNDETERMINED) {
            const result = await requestTrackingPermissionsAsync();
            console.log('[ATT] Tracking authorization result:', result.status);
          } else {
            console.log('[ATT] Existing tracking authorization status:', status);
          }
        }

        // 3. Configure test devices before initializing the SDK.
        await mobileAds().setRequestConfiguration({
          // 'EMULATOR' ensures simulators always get test ads
          // You can also add physical test device IDs to this array
          testDeviceIdentifiers: ['EMULATOR'],
        });

        const adapterStatuses = await mobileAds().initialize();
        console.log('[AdMob] SDK initialized successfully:', adapterStatuses);
      } catch (err) {
        console.error('[AdMob / ATT] Initialization error:', err);
      } finally {
        // Once per session either way: a failed init should not retry on
        // every render.
        setAdsReady(true);
      }
    };

    initConsentAndAds();
  }, [session, adsReady]);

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