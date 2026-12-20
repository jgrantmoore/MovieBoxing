import React from 'react';
import { View, Text, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { useAuth } from '@/src/context/AuthContext';
import { storage } from '@/src/utils/storage';
import { LogOut, ChevronRight, Shield, User, Mail, HandHelping, Trash2, SlidersHorizontal } from 'lucide-react-native';
import { AdsConsent } from 'react-native-google-mobile-ads';
import {
    setCanRequestAds,
    setPrivacyOptionsRequired,
    usePrivacyOptionsRequired,
} from '@/src/utils/adsConsent';
import { useContentWidth } from '@/src/hooks/useContentWidth';

const TUTORIAL_DISMISSED_KEY = 'movieboxing_tutorial_dismissed';

export default function AccountSettings() {
    // UI-008: centred, width-capped column on iPad and in Split View.
    const { columnStyle } = useContentWidth();
    const { logout, session } = useAuth();
    const router = useRouter();
    const privacyOptionsRequired = usePrivacyOptionsRequired();

    const handleLogout = () => {
        Alert.alert(
            "Log Out?",
            "Are you sure you want to log out?",
            [
                { text: "Stay", style: "cancel" },
                {
                    text: "Log Out",
                    style: "destructive",
                    onPress: async () => {
                        await logout();
                        router.replace('/login');
                    }
                }
            ]
        );
    };

    // MB-063. Reopening the form can change the answer, so both values are
    // written back from what it returns rather than left stale until the next
    // launch — a user who withdraws consent here should stop seeing ads now,
    // and one who turns the control off should lose the row.
    const handlePrivacyOptions = async () => {
        try {
            const info = await AdsConsent.showPrivacyOptionsForm();
            setCanRequestAds(info.canRequestAds);
            setPrivacyOptionsRequired(info.privacyOptionsRequirementStatus === 'REQUIRED');
        } catch (err) {
            console.warn('[UMP] privacy options form failed to open:', err);
            Alert.alert(
                'Privacy options unavailable',
                'We could not open your privacy settings just now. Please check your connection and try again.',
            );
        }
    };

    const handleViewTutorial = async () => {
        await storage.setItemAsync(TUTORIAL_DISMISSED_KEY, 'false');
        router.navigate('/(tabs)');
    };

    const SettingItem = ({ icon, label, sublabel, onPress }: any) => (
        <TouchableOpacity className="flex-row items-center justify-between py-4 border-b border-neutral-900" onPress={onPress}>
            <View className="flex-row items-center gap-x-4">
                <View className="bg-neutral-900 p-2 rounded-xl">{icon}</View>
                <View>
                    <Text className="text-white font-black uppercase italic text-sm">{label}</Text>
                    {sublabel && <Text className="text-neutral-500 text-[10px] font-mono">{sublabel}</Text>}
                </View>
            </View>
            <ChevronRight size={18} color="#404040" />
        </TouchableOpacity>
    );

    return (
        <View className="flex-1 bg-slate-950">
            <Stack.Screen options={{
                title: "ACCOUNT SETTINGS",
                headerStyle: { backgroundColor: '#020617' },
                headerTintColor: '#fff',
                headerTitleStyle: { fontWeight: '900' }
            }} />

            <ScrollView contentContainerStyle={[{ paddingVertical: 24 }, columnStyle]}>

                <Text className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-4">Account</Text>
                <View className="bg-neutral-900/30 border border-neutral-800 rounded-[2rem] px-6 mb-8">
                    <SettingItem
                        icon={<User size={18} color="#dc2626" />}
                        label="Edit Profile"
                        sublabel={session?.user?.email}
                        onPress={() => router.push('/profile/edit')}
                    />
                    <TouchableOpacity
                        onPress={handleLogout}
                        className="flex-row items-center justify-center bg-red-600/10 border border-red-600/20 py-5 rounded-2xl my-3"
                    >
                        <LogOut size={20} color="#dc2626" strokeWidth={3} />
                        <Text className="ml-3 text-red-600 font-black uppercase italic tracking-widest">
                            Log Out of Your Account
                        </Text>
                    </TouchableOpacity>
                </View>

                <Text className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-4">MovieBoxing</Text>
                <View className="bg-neutral-900/30 border border-neutral-800 rounded-[2rem] px-6 mb-8">

                    <SettingItem
                        icon={<Shield size={18} color="#dc2626" />}
                        label="Privacy Policy"
                        onPress={() => router.push('/privacy')}
                    />
                    {/* MB-063. Google reports privacyOptionsRequirementStatus
                        REQUIRED in the EEA and in regulated US states, and
                        requires a persistent control that reopens the form.
                        It carries different weight in each: in the EEA it is
                        how consent is withdrawn, while under US state law
                        nothing is shown at launch, so this row IS the
                        opt-out. Hidden where it is not required, as Google
                        asks. */}
                    {privacyOptionsRequired && (
                        <SettingItem
                            icon={<SlidersHorizontal size={18} color="#dc2626" />}
                            label="Privacy Options"
                            sublabel="Manage consent and ad personalisation"
                            onPress={handlePrivacyOptions}
                        />
                    )}
                    <SettingItem
                        icon={<Mail size={18} color="#dc2626" />}
                        label="Contact Us"
                        onPress={() => router.push('/contact')}
                    />
                    <SettingItem
                        icon={<HandHelping size={18} color="#dc2626" />}
                        label="View Tutorial"
                        onPress={() => handleViewTutorial()}
                    />
                </View>

                {/* MB-023: App Store guideline 5.1.1(v) wants this reachable
                    in-app, not buried in a support email. Kept in its own
                    section away from Log Out so the two are not misread for
                    each other. */}
                <Text className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-4">Danger Zone</Text>
                <View className="bg-neutral-900/30 border border-neutral-800 rounded-[2rem] px-6 mb-8">
                    <SettingItem
                        icon={<Trash2 size={18} color="#dc2626" />}
                        label="Close Account"
                        sublabel="Permanently remove your details"
                        onPress={() => router.push('/profile/delete-account')}
                    />
                </View>

                <View className="mt-8 items-center">
                    <Text className="text-neutral-700 font-mono text-[8px] uppercase tracking-widest">
                        Movie Boxing v1.0.4
                    </Text>
                </View>
            </ScrollView>
        </View>
    );
}