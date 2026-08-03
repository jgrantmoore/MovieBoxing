import React, { useState } from "react";
import { View, Text, TouchableOpacity, LayoutAnimation, Platform, UIManager } from "react-native";
import { Trophy, Armchair, Users, Calendar, ChevronDown } from "lucide-react-native";
import RuleItem from "@/src/components/RuleItem";

// Enable LayoutAnimation for Android
if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type CollapsibleRulesProps = {
  startingSlots: number;
  benchSlots: number;
  adminName: string;
  startDate: string;
  endDate: string;
};

export default function CollapsibleRules({ startingSlots, benchSlots, adminName, startDate, endDate }: CollapsibleRulesProps) {
  const [showRules, setShowRules] = useState(false);

  const toggleRules = () => {
    // 1. Trigger layout animation before setting state
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    // 2. Update state
    setShowRules(!showRules);
  };

  return (
    <View className="bg-neutral-900/30 border border-neutral-800 rounded-3xl p-4 mb-8">
      {/* Header / Toggle Button */}
      <TouchableOpacity onPress={toggleRules} activeOpacity={0.7} className="flex-row items-center justify-between">
        <Text className="text-white opacity-40 font-semibold text-base uppercase pl-2 italic">League Rules</Text>
        <View
          style={{
            transform: [{ rotate: showRules ? "0deg" : "-90deg" }],
          }}
          className="transition-transform duration-125"
        >
          <ChevronDown size={20} color="#dc2626" />
        </View>
      </TouchableOpacity>

      {/* Collapsible Content */}
      {showRules && (
        <View className="flex-row flex-wrap mt-4 pt-4 border-t border-neutral-800/50">
          <RuleItem icon={<Trophy size={16} color="#dc2626" />} label="Starters" value={startingSlots} />
          <RuleItem icon={<Armchair size={16} color="#dc2626" />} label="Bench" value={benchSlots} />
          <RuleItem icon={<Users size={16} color="#dc2626" />} label="Admin" value={adminName} />
          <RuleItem
            icon={<Calendar size={16} color="#dc2626" />}
            label="Starts"
            value={startDate}
          />
          <RuleItem
            icon={<Calendar size={16} color="#dc2626" />}
            label="Ends"
            value={endDate}
          />
        </View>
      )}
    </View>
  );
}
