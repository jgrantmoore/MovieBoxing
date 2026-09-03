import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import {
  NativeAd,
  NativeAdView,
  NativeAsset,
  NativeMediaView,
  NativeAssetType,
  TestIds,
} from 'react-native-google-mobile-ads';

const adUnitId = __DEV__ ? TestIds.NATIVE : 'ca-app-pub-xxxxxxxxxxxxx/yyyyyyyyyyyyyy';

export default function InlineAd() {
  const [nativeAd, setNativeAd] = useState<NativeAd | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    NativeAd.createForAdRequest(adUnitId)
      .then((ad) => {
        setNativeAd(ad);
        setLoading(false);
      })
      .catch((error) => {
        console.error('Failed to load inline ad:', error);
        setLoading(false);
      });
  }, []);

  if (loading) {
    return (
      <View className="p-4 items-center justify-center">
        <ActivityIndicator size="small" />
      </View>
    );
  }

  if (!nativeAd) return null;

  return (
    <NativeAdView
      nativeAd={nativeAd}
      // NO fixed height on root: allows component to collapse snugly around content
      className="bg-white rounded-xl p-3 border border-gray-200  self-stretch"
      style={{marginTop: 10, marginBottom: 10, minHeight: 250}}
    >
      {/* Header */}
      <View className="flex-row items-center justify-between mb-2">
        <View className="flex-1 mr-2">
          {!!nativeAd.headline && (
            <NativeAsset assetType={NativeAssetType.HEADLINE}>
              <Text className="font-bold text-sm text-gray-900" numberOfLines={1}>
                {nativeAd.headline}
              </Text>
            </NativeAsset>
          )}

          {!!nativeAd.body && (
            <NativeAsset assetType={NativeAssetType.BODY}>
              <Text className="text-xs text-gray-500 mt-0.5" numberOfLines={2}>
                {nativeAd.body}
              </Text>
            </NativeAsset>
          )}
        </View>

        <Text className="text-[10px] font-bold text-white bg-amber-500 px-1.5 py-0.5 rounded self-start">
          AD
        </Text>
      </View>

      {/* Media View: Use aspectRatio or a smaller fixed height (e.g., 140-160) to avoid vertical bloat */}
      <View className="w-full h-36 bg-gray-100 rounded-lg overflow-hidden my-1">
        <NativeMediaView style={{ width: '100%', height: '100%' }} />
      </View>

      {/* Footer */}
      <View className="flex-row justify-between items-center mt-2">
        <View className="flex-1 mr-2">
          {!!nativeAd.advertiser && (
            <NativeAsset assetType={NativeAssetType.ADVERTISER}>
              <Text className="text-xs font-semibold text-gray-800" numberOfLines={1}>
                {nativeAd.advertiser}
              </Text>
            </NativeAsset>
          )}

          {!!nativeAd.store && (
            <NativeAsset assetType={NativeAssetType.STORE}>
              <Text className="text-[11px] text-gray-400" numberOfLines={1}>
                {nativeAd.store}
              </Text>
            </NativeAsset>
          )}
        </View>

        {!!nativeAd.callToAction && (
          <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
            <View className="bg-blue-600 px-3 py-1.5 rounded-md">
              <Text className="text-white font-bold text-xs">
                {nativeAd.callToAction}
              </Text>
            </View>
          </NativeAsset>
        )}
      </View>
    </NativeAdView>
  );
}