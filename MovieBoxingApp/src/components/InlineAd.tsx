import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { useCanRequestAds } from '@/src/utils/adsConsent';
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
      .catch((error) => {
        if (cancelled) return;
        console.error('Failed to load inline ad:', error);
        setLoading(false);
      });

    return () => {
      cancelled = true;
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
        We use strict React Native inline styles here. NO Tailwind classes, NO padding, NO backgrounds.
        This forces the Google SDK to perfectly understand its boundaries and centers it natively. 
      */}
      <NativeAdView
        nativeAd={nativeAd}
        style={{
          width: '100%',
          maxWidth: 380,
          alignSelf: 'center', // Forces centering natively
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