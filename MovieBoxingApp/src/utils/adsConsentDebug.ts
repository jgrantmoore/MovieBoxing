/**
 * MB-024. Forcing a geography so the consent form can actually be seen.
 *
 * The item sat unverified because exercising the UMP form "needs a native
 * build and either an EEA IP or a registered debug-geography test device",
 * which reads like it needs a VPN or a trip. It does not. `gatherConsent`
 * accepts a `debugGeography`, and the SDK's docs note that "Emulators are
 * automatically whitelisted" — so an iOS Simulator on a US connection can be
 * told it is in the EEA and will show the real form.
 *
 * Driven by environment variables rather than an edited constant, so the
 * verification run leaves no diff to remember to revert:
 *
 *   EXPO_PUBLIC_UMP_DEBUG_GEOGRAPHY=EEA        # or REGULATED_US_STATE, OTHER, DISABLED
 *   EXPO_PUBLIC_UMP_TEST_DEVICE_IDS=<hash>     # physical devices only
 *   EXPO_PUBLIC_UMP_RESET=true                 # re-show the form on every launch
 *
 * EXPO_PUBLIC_* values are inlined at build time, so changing any of them
 * needs a rebuild.
 *
 * **Every one of these is inert unless `__DEV__`.** A release build ignores
 * them even if they are somehow set in its environment, because a shipped app
 * that lies about where its users are is a far worse bug than the one this is
 * here to catch.
 */
import { AdsConsentDebugGeography, type AdsConsentInfoOptions } from 'react-native-google-mobile-ads';

/**
 * Read an EXPO_PUBLIC_* value as a string, whatever `process.env` is typed as.
 *
 * This is not belt and braces, it is a CI fix. Expo generates `expo-env.d.ts`
 * to type these, and that file is **gitignored** — so `tsc` locally sees
 * `string | undefined` and `tsc` in CI sees `any`. Code that leans on the
 * local typing compiles on this machine and fails the Mobile job, which is
 * exactly what happened to the first version of this file:
 * `.map((id) => id.trim())` over an `any` is an implicitly-typed parameter.
 */
function env(name: string): string {
    const value = (process.env as Record<string, string | undefined>)[name];
    return typeof value === 'string' ? value : '';
}

/**
 * `NOT_EEA` is deliberately absent: the SDK deprecates it in favour of
 * `OTHER`, which means the same thing.
 */
const GEOGRAPHIES: Record<string, AdsConsentDebugGeography> = {
  DISABLED: AdsConsentDebugGeography.DISABLED,
  EEA: AdsConsentDebugGeography.EEA,
  REGULATED_US_STATE: AdsConsentDebugGeography.REGULATED_US_STATE,
  OTHER: AdsConsentDebugGeography.OTHER,
};

/** True when a debug geography has been asked for and is allowed to apply. */
export const UMP_DEBUG_ACTIVE: boolean =
  __DEV__ && env('EXPO_PUBLIC_UMP_DEBUG_GEOGRAPHY') !== '';

/** True when the stored consent choice should be cleared before gathering. */
export const UMP_DEBUG_RESET: boolean =
  __DEV__ && env('EXPO_PUBLIC_UMP_RESET') === 'true';

/**
 * Options for `AdsConsent.gatherConsent`. Empty in a release build, and empty
 * in development unless a geography has been named — so the default path is
 * exactly the one real users take.
 */
export function umpDebugOptions(): AdsConsentInfoOptions {
  if (!UMP_DEBUG_ACTIVE) return {};

  const name = env('EXPO_PUBLIC_UMP_DEBUG_GEOGRAPHY').trim().toUpperCase();
  const debugGeography = GEOGRAPHIES[name];

  if (debugGeography === undefined) {
    console.warn(
      `[UMP] Ignoring EXPO_PUBLIC_UMP_DEBUG_GEOGRAPHY="${name}". ` +
        `Expected one of ${Object.keys(GEOGRAPHIES).join(', ')}.`,
    );
    return {};
  }

  const testDeviceIdentifiers = env('EXPO_PUBLIC_UMP_TEST_DEVICE_IDS')
    .split(',')
    .map((id: string) => id.trim())
    .filter(Boolean);

  console.log(
    `[UMP] DEBUG GEOGRAPHY "${name}" forced for this build.`,
    testDeviceIdentifiers.length
      ? `Test devices: ${testDeviceIdentifiers.join(', ')}.`
      : 'No test device ids set — simulators are whitelisted automatically.',
  );

  return testDeviceIdentifiers.length
    ? { debugGeography, testDeviceIdentifiers }
    : { debugGeography };
}
