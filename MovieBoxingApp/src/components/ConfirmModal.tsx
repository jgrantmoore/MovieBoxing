import React from "react";
import { Modal, View, Text, TouchableOpacity, ActivityIndicator, Image } from "react-native";
import { AlertCircle, Trash2 } from "lucide-react-native";

export interface ConfirmConfig {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDestructive?: boolean;
  onConfirm: () => Promise<void> | void;
  movie?: any; // Optional property to hold the movie object
}

interface ConfirmModalProps {
  visible: boolean;
  config: ConfirmConfig | null;
  onClose: () => void;
  isLoading?: boolean;
}

export const ConfirmModal = ({ visible, config, onClose, isLoading = false }: ConfirmModalProps) => {
  if (!config) return null;

  const {
    title,
    message,
    confirmText = "Confirm",
    cancelText = "Cancel",
    isDestructive = false,
    onConfirm,
    movie,
  } = config;

  console.log(movie);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 bg-black/80 items-center justify-center p-6">
        <View className="w-full bg-neutral-900 border-neutral-800 border-2 p-6 rounded-3xl shadow-2xl space-y-4">
          {/* Header / Icon */}
          <View className="flex-row items-center space-x-3 mb-1">
            <View className={`p-2.5 rounded-2xl ${isDestructive ? "bg-red-950/60" : "bg-neutral-800"}`}>
              {isDestructive ? <Trash2 size={20} color="#dc2626" /> : <AlertCircle size={20} color="#dc2626" />}
            </View>
            <Text className="text-xl font-black text-white uppercase italic flex-1" numberOfLines={1}>
              {title}
            </Text>
          </View>

          {/* Body Message */}
          <Text className="text-neutral-400 font-medium text-sm leading-5 mb-2 uppercase italic tracking-tigher">
            {message}
          </Text>

          {movie.title && (
            <View className="flex-row items-center bg-neutral-950/50 p-3 rounded-2xl border border-neutral-800/60 mb-4">
              <Image
                source={{ uri: `https://image.tmdb.org/t/p/w200${movie.poster_path}` }}
                className="w-12 h-16 rounded-lg"
              />
              <View className="ml-4 flex-1">
                <Text className="text-white font-black uppercase italic text-lg" numberOfLines={1}>
                  {movie.title}
                </Text>
                <Text className="text-neutral-500 font-mono text-[10px]">
                  {new Date(movie.release_date).toLocaleDateString()}
                </Text>
              </View>
            </View>
          )}

          {/* Actions */}
          <View className="flex-row space-x-3 pt-2">
            <TouchableOpacity
              disabled={isLoading}
              onPress={onClose}
              className="flex-1 py-4 bg-neutral-800 rounded-2xl items-center justify-center">
              <Text className="text-neutral-400 font-black uppercase text-xs tracking-wider">{cancelText}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={isLoading}
              onPress={async () => {
                await onConfirm();
                onClose();
              }}
              className={`flex-1 py-4 rounded-2xl items-center justify-center ${
                isDestructive ? "bg-red-600" : "bg-red-600"
              }`}>
              {isLoading ? (
                <ActivityIndicator size="small" color="white" />
              ) : (
                <Text className="text-white font-black uppercase italic text-xs tracking-wider">{confirmText}</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};
