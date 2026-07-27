import React, { useState, useEffect } from 'react';
import { View, Text, Image, TouchableOpacity, Dimensions } from 'react-native';
import { X, Trophy, Clapperboard, Swords } from 'lucide-react-native';
import * as SecureStore from 'expo-secure-store';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

const BoxingGloveL = require('../../assets/images/boxingloveL.png');
const BoxingGloveR = require('../../assets/images/boxingloveR.png');

const TUTORIAL_DISMISSED_KEY = 'movieboxing_tutorial_dismissed';

export const DashboardTutorial = (page: any) => {
  const [isVisible, setIsVisible] = useState(false);

  // Check if user has already dismissed the onboarding tutorial
  useEffect(() => {
    const checkTutorialStatus = async () => {
      const isDismissed = await SecureStore.getItemAsync(TUTORIAL_DISMISSED_KEY);
      
      if (isDismissed == 'false') {
        setIsVisible(true);
      }
    };
    checkTutorialStatus();
  }, [page]);

  const handleDismiss = async () => {
    setIsVisible(false);
    await SecureStore.setItemAsync(TUTORIAL_DISMISSED_KEY, 'true');
  };

  if (!isVisible) return null;

  return (
    // Backdrop overlay to focus attention on the modal
    <Animated.View 
      entering={FadeIn.duration(200)} 
      exiting={FadeOut.duration(150)}
      className="absolute inset-0 bg-black/80 z-[999] flex items-center justify-center px-6"
      style={{ height: Dimensions.get('window').height }}
    >
      {/* Main Card Container */}
      <Animated.View 
        entering={FadeIn.springify().damping(15)}
        className="w-full bg-neutral-900 border border-neutral-800 rounded-3xl p-6 relative overflow-hidden shadow-2xl"
      >
        {/* Close Corner Button */}
        <TouchableOpacity 
          onPress={handleDismiss}
          activeOpacity={0.7}
          className="absolute top-4 right-4 z-50 p-2 bg-neutral-800 rounded-full border border-neutral-700/50"
        >
          <X color='#fff' size={16} />
        </TouchableOpacity>

        {/* Header with Boxing Gloves Title */}
        <View className="flex-row items-center justify-center mt-4 mb-6">
            <Image 
                source={BoxingGloveL} 
                style={{ width: 28, height: 28 }} 
                resizeMode="contain" 
                className="mr-2"
            />
            <View>
                <Text className="text-2xl font-black tracking-tighter uppercase italic text-white text-center">
                    WELCOME TO
                </Text>
                <Text className="text-4xl font-black tracking-tighter uppercase italic text-white text-center">
                    MOVIE<Text className="text-red-600">BOXING</Text>
                </Text>
                <Text className="text-center text-neutral-400 text-xs font-bold italic uppercase tracking-wide mb-2 px-2">
                    The premier fantasy movie league.
                </Text>
            </View>
            <Image 
                source={BoxingGloveR} 
                style={{ width: 28, height: 28 }} 
                resizeMode="contain" 
                className="ml-2"
            />
        </View>

        <Text className=" text-white text-[12px] font-black uppercase italic tracking-wide mb-3 px-2">
          Here's how it works:
        </Text>

        {/* Fleshed out Feature Blocks */}
        <View className="space-y-6 mb-8">
          
          {/* Step 1 */}
          <View className="flex-row items-start bg-neutral-950/50 p-4 rounded-2xl border border-neutral-800/60 mb-4">
            <View className="p-3 bg-red-600/10 rounded-xl border border-red-600/20 mr-4">
              <Clapperboard size={20} color="#dc2626" />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-black uppercase italic text-white tracking-tight">
                1. Draft Your Slate
              </Text>
              <Text className="text-xs text-neutral-500 mt-1 leading-relaxed">
                Sign upcoming movies to your roster slots. Your active top 5 picks represent your starting stable.
              </Text>
            </View>
          </View>

          {/* Step 2 */}
          <View className="flex-row items-start bg-neutral-950/50 p-4 rounded-2xl border border-neutral-800/60 mb-4">
            <View className="p-3 bg-red-600/10 rounded-xl border border-red-600/20 mr-4">
              <Swords size={20} color="#dc2626" />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-black uppercase italic text-white tracking-tight">
                2. Go Head-to-Head
              </Text>
              <Text className="text-xs text-neutral-500 mt-1 leading-relaxed">
                Compete against your league members. Manage your bench dynamically to capitalize on shifting release dates.
              </Text>
            </View>
          </View>

          {/* Step 3 */}
          <View className="flex-row items-start bg-neutral-950/50 p-4 rounded-2xl border border-neutral-800/60">
            <View className="p-3 bg-red-600/10 rounded-xl border border-red-600/20 mr-4">
              <Trophy size={20} color="#dc2626" />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-black uppercase italic text-white tracking-tight">
                3. Dominate the Box Office
              </Text>
              <Text className="text-xs text-neutral-500 mt-1 leading-relaxed">
                As real-world box office numbers roll in, your team's valuation rises. Highest total box office claims the title.
              </Text>
            </View>
          </View>

        </View>

        {/* Action Button */}
        <TouchableOpacity
          onPress={handleDismiss}
          activeOpacity={0.9}
          className="w-full bg-red-600 py-4 rounded-2xl items-center justify-center border-b-4 border-red-800 active:border-b-0"
        >
          <Text className="text-white font-black uppercase italic tracking-wider text-sm">
            Enter The Ring
          </Text>
        </TouchableOpacity>
      </Animated.View>
    </Animated.View>
  );
};
