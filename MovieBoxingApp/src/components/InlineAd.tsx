import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, Image } from 'react-native';
import { useCanRequestAds } from '@/src/utils/adsConsent';
import { reportAdFailure } from '@/src/utils/adFailure';
import {
  NativeAd,
  NativeAdView,
  NativeAsset,
  NativeMediaView,
  NativeAssetType,
  NativeMediaAspectRatio,
  NativeAdChoicesPlacement,
  TestIds,
} from 'react-native-google-mobile-ads';

const adUnitId = __DEV__ ? TestIds.NATIVE : 'ca-app-pub-1695673969939729/8182930662';

/**
 * How wide the card is allowed to get. Phones are narrower than this, so it
 * binds only on a tablet.
 *
 * It was 380, which since UI-008 left the ad visibly narrower than the cards
 * above and below it on an iPad - it read as something that had failed to
 * lay out. Letting it fill the whole 760 column fixed that and overshot:
 * 16:9 of the full width made the ad 41% of the screen and pushed "Active
 * Teams" out of sight. 560 is wide enough to look deliberate beside its
 * neighbours and short enough to stay an ad rather than the hero.
 */
const CARD_MAX_WIDTH = 560;

/** One retry. Enough to ride out a blip; not enough to hammer the network. */
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 4000;

export default function InlineAd() {
  const [nativeAd, setNativeAd] = useState<NativeAd | null>(null);
  const [loading, setLoading] = useState(true);

  // MB-024. This request used to fire on mount, which in the EEA meant an ad
  // was requested while the consent form was still on screen. The gate is set
  // once per session by the root layout from what the UMP SDK reported, so
  // the request waits for the consent question to be settled; see
  // src/utils/adsConsent.ts for what `canRequestAds` does and does not mean.
  const canRequestAds = useCanRequestAds();

  useEffect(() => {
    if (!canRequestAds) return;

    // Consent can be withdrawn mid-session, so this effect can be torn down
    // with a request still in flight. Hold onto the ad so it is destroyed
    // rather than leaked, and never set state after unmount.
    let cancelled = false;
    let loaded: NativeAd | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const request = (attempt: number) => {
      NativeAd.createForAdRequest(adUnitId, {
        aspectRatio: NativeMediaAspectRatio.LANDSCAPE,
        adChoicesPlacement: NativeAdChoicesPlacement.TOP_RIGHT,
      })
        .then((ad) => {
          if (cancelled) {
            ad.destroy();
            return;
          }
          loaded = ad;
          setNativeAd(ad);
          setLoading(false);
        })
        .catch((error: unknown) => {
          if (cancelled) return;

          // One retry, because the common failure here is transient. The
          // observed one is `com.google.admob Code=2 "The network connection
          // was lost."`, and without a retry a single blip meant no ad on
          // this screen for the rest of the session: the effect only re-runs
          // when `canRequestAds` changes, which it does roughly never.
          if (attempt < MAX_ATTEMPTS) {
            timer = setTimeout(() => {
              if (!cancelled) request(attempt + 1);
            }, RETRY_DELAY_MS);
            return;
          }

          // This used to be `console.error`, which raises the red LogBox
          // banner over the app and made a network blip read as a crash to
          // anyone testing a build. `reportAdFailure` keeps an ordinary
          // failure out of LogBox entirely while staying loud about the kind
          // that means something is actually misconfigured.
          reportAdFailure(`InlineAd after ${attempt} attempt(s)`, error);
          setLoading(false);
        });
    };

    request(1);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      loaded?.destroy();
      setNativeAd(null);
    };
  }, [canRequestAds]);

  // No consent, no slot: render nothing rather than a spinner that will never
  // resolve into anything.
  if (!canRequestAds) return null;

  if (loading) {
    return (
      <View className="w-full py-6 items-center justify-center">
        <ActivityIndicator size="small" color="#dc2626" />
      </View>
    );
  }

  if (!nativeAd) return null;

  return (
    // Outer scroll spacer
    <View collapsable={false} className="w-full items-center justify-center my-3">
      
      {/*
        1. THE PURE NATIVE BOUNDARY
        Strict inline styles here, no Tailwind, no padding, no background, so
        the SDK sees exactly the bounds it is drawing into.

        The width was pinned to 380 and is now the container's. Since UI-008
        every screen draws into a centred column capped at 760, so a 380 card
        sat visibly narrower than the league cards above and below it and read
        as something that had failed to lay out rather than as part of the
        page. Filling the column makes it match its neighbours on any width,
        which on a phone is the behaviour it already had.
      */}
      <NativeAdView
        nativeAd={nativeAd}
        style={{
          width: '100%',
          maxWidth: CARD_MAX_WIDTH,
          alignSelf: 'center',
        }}
      >
        {/* 
          2. THE VISUAL CARD (INNER WRAPPER)
          All Tailwind styles (background, borders, padding, rounding) go here. 
          This ensures assets are physically padded safely inside the NativeAdView bounds.
        */}
        <View className="w-full bg-neutral-900 rounded-[24px] border border-neutral-800 p-4">
          
          {/* ── Header ─────────────────────────────────────────────── */}
          <View className="flex-row items-start justify-between mb-2.5 pr-9">
            {/* App-install creatives carry an icon; content ones do not. When
                one is offered and not drawn the card looks bare next to the
                app's own movie cards, which all lead with artwork. */}
            {!!nativeAd.icon?.url && (
              <NativeAsset assetType={NativeAssetType.ICON}>
                <Image
                  source={{ uri: nativeAd.icon.url }}
                  className="w-10 h-10 rounded-xl mr-3 bg-neutral-800"
                />
              </NativeAsset>
            )}
            <View className="flex-1 mr-2">
              {!!nativeAd.headline && (
                <NativeAsset assetType={NativeAssetType.HEADLINE}>
                  <Text className="font-bold text-sm text-white" numberOfLines={1}>
                    {nativeAd.headline}
                  </Text>
                </NativeAsset>
              )}
              {!!nativeAd.body && (
                <NativeAsset assetType={NativeAssetType.BODY}>
                  <Text className="text-xs text-neutral-400 mt-0.5" numberOfLines={2}>
                    {nativeAd.body}
                  </Text>
                </NativeAsset>
              )}
            </View>

            <View className="bg-amber-500/15 border border-amber-500/40 px-1.5 py-0.5 rounded">
              <Text className="text-[10px] font-black text-amber-400 tracking-wider">AD</Text>
            </View>
          </View>

          {/* ── Media ──────────────────────────────────────────────── */}
          {/*
            A true 16:9 box, deliberately. Capping its HEIGHT instead was
            tried and looked worse: NativeMediaView keeps the creative's own
            aspect ratio, so a short, wide box left the media drawn against
            the left edge with a slab of dead card beside it. The card's
            width is what gets constrained (see CARD_MAX_WIDTH), which keeps
            this box's proportions honest and the media filling it.
          */}
          <View className="w-full aspect-[16/9] bg-neutral-800 rounded-2xl overflow-hidden my-1.5">
            <NativeMediaView style={{ width: '100%', height: '100%' }} />
          </View>

          {/* ── Footer ─────────────────────────────────────────────── */}
          <View className="flex-row items-center justify-between mt-2.5">
            <View className="flex-1 mr-2">
              {!!nativeAd.advertiser && (
                <NativeAsset assetType={NativeAssetType.ADVERTISER}>
                  <Text className="text-xs font-semibold text-neutral-300" numberOfLines={1}>
                    {nativeAd.advertiser}
                  </Text>
                </NativeAsset>
              )}
              {!!nativeAd.store && (
                <NativeAsset assetType={NativeAssetType.STORE}>
                  <Text className="text-[11px] text-neutral-500" numberOfLines={1}>
                    {nativeAd.store}
                  </Text>
                </NativeAsset>
              )}
            </View>

            {!!nativeAd.callToAction && (
              <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
                <View className="bg-red-600 px-4 py-2.5 rounded-[14px] items-center justify-center">
                  <Text className="text-white font-black text-xs uppercase italic tracking-wider">
                    {nativeAd.callToAction}
                  </Text>
                </View>
              </NativeAsset>
            )}
          </View>

        </View>
      </NativeAdView>
    </View>
  );
}