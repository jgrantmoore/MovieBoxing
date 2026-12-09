import React from 'react';
import { View, Text, Image } from 'react-native';
import { API_ENV_LABEL } from '../config';

// Import your local assets - adjust paths as needed
const BoxingGloveL = require('../../assets/images/boxingloveL.png');
const BoxingGloveR = require('../../assets/images/boxingloveR.png');

export const HeaderLogo = () => {
  return (
    <View className="flex-row items-center justify-center">
      <Image 
        source={BoxingGloveL} 
        style={{ width: 30, height: 30 }} 
        resizeMode="contain" 
        className="mx-1"
      />
      <Text className="text-xl font-black tracking-tighter uppercase italic text-white">
        Movie<Text className="text-red-600">Boxing</Text>
      </Text>
      <Image 
        source={BoxingGloveR} 
        style={{ width: 30, height: 30 }} 
        resizeMode="contain" 
        className="ml-2"
      />
      {/* Only rendered when this build points somewhere other than production. */}
      {API_ENV_LABEL && (
        <View className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/50">
          <Text className="text-[9px] font-black text-amber-400 tracking-wider">
            {API_ENV_LABEL}
          </Text>
        </View>
      )}
    </View>
  );
};