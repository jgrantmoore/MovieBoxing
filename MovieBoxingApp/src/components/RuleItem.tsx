import { View, Text } from "react-native";

export default function RuleItem({ icon, label, value }: any) {
  return (
    <View className="w-1/2 flex-row items-center p-2">
      {icon}
      <View className="ml-2">
        <Text className="text-[8px] uppercase font-bold text-neutral-500">{label}</Text>
        <Text className="text-white font-black italic text-xs uppercase">{value}</Text>
      </View>
    </View>
  );
}