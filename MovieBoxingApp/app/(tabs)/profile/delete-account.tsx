import React, { useState } from 'react';
import { View, Text, ScrollView, TextInput, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { useAuth } from '@/src/context/AuthContext';
import { apiRequest } from '@/src/api/client';
import { AlertTriangle } from 'lucide-react-native';
import { useContentWidth } from '@/src/hooks/useContentWidth';

/**
 * MB-023. In-app account deletion, required by App Store guideline 5.1.1(v).
 *
 * A whole screen rather than an Alert, for two reasons: the action cannot be
 * undone, so it deserves room to say plainly what happens; and the typed
 * confirmation the API requires needs a text field, which Alert only offers on
 * iOS.
 */
export default function DeleteAccount() {
    // UI-008: centred, width-capped column on iPad and in Split View.
    const { columnStyle } = useContentWidth();
    const { logout } = useAuth();
    const router = useRouter();
    const [currentPassword, setCurrentPassword] = useState('');
    const [typed, setTyped] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const confirmed = typed.trim().toUpperCase() === 'DELETE';

    const submit = async () => {
        if (!confirmed || submitting) return;
        setSubmitting(true);
        try {
            const result = await apiRequest<{ message: string }>('/user', {
                method: 'DELETE',
                body: JSON.stringify({
                    confirm: 'DELETE',
                    ...(currentPassword ? { currentPassword } : {}),
                }),
            });
            // Every refresh token is gone server-side, so the local session is
            // already dead - clear it here rather than letting the next request
            // discover it.
            await logout();
            router.replace('/login');
            Alert.alert('Account Closed', result?.message || 'Your account has been closed.');
        } catch (err: any) {
            Alert.alert('Could Not Close Account', err?.message || 'Something went wrong. Please try again.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <View className="flex-1 bg-slate-950">
            <Stack.Screen options={{
                title: 'CLOSE ACCOUNT',
                headerStyle: { backgroundColor: '#020617' },
                headerTintColor: '#fff',
                headerTitleStyle: { fontWeight: '900' },
            }} />

            <ScrollView contentContainerStyle={[{ paddingVertical: 24 }, columnStyle]} keyboardShouldPersistTaps="handled">
                <View className="flex-row items-center gap-x-3 mb-5">
                    <AlertTriangle size={22} color="#dc2626" strokeWidth={3} />
                    <Text className="text-white font-black uppercase italic text-lg">This cannot be undone</Text>
                </View>

                <View className="bg-neutral-900/30 border border-neutral-800 rounded-[2rem] p-6 mb-6">
                    <Text className="text-neutral-300 text-xs font-mono leading-5">
                        Closing your account removes your email address, your username and your
                        password from MovieBoxing, and signs you out everywhere.
                    </Text>
                    <Text className="text-neutral-300 text-xs font-mono leading-5 mt-4">
                        Your teams stay in their leagues under a former-player name. That is on
                        purpose: removing them outright would rewrite the standings and take films
                        off the board for the people you were playing against.
                    </Text>
                    <Text className="text-neutral-500 text-[10px] font-mono leading-5 mt-4">
                        You will not be able to sign in again, and this username and email will not
                        be recoverable.
                    </Text>
                </View>

                <Text className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-2">
                    Current Password
                </Text>
                <TextInput
                    value={currentPassword}
                    onChangeText={setCurrentPassword}
                    secureTextEntry
                    autoCapitalize="none"
                    placeholder="Your password"
                    placeholderTextColor="#404040"
                    className="bg-neutral-900/50 border border-neutral-800 rounded-2xl px-5 py-4 text-white font-mono"
                />
                <Text className="text-neutral-600 text-[10px] font-mono mt-2 mb-6">
                    Leave blank only if you signed up with Google and have never set a password.
                </Text>

                <Text className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-2">
                    Type DELETE to confirm
                </Text>
                <TextInput
                    value={typed}
                    onChangeText={setTyped}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    placeholder="DELETE"
                    placeholderTextColor="#404040"
                    className="bg-neutral-900/50 border border-neutral-800 rounded-2xl px-5 py-4 text-white font-mono tracking-widest"
                />

                <TouchableOpacity
                    onPress={submit}
                    disabled={!confirmed || submitting}
                    className={`flex-row items-center justify-center py-5 rounded-2xl mt-8 border ${
                        confirmed && !submitting
                            ? 'bg-red-600 border-red-600'
                            : 'bg-neutral-900/40 border-neutral-800'
                    }`}
                >
                    {submitting ? (
                        <ActivityIndicator color="#fff" />
                    ) : (
                        <Text className={`font-black uppercase italic tracking-widest ${
                            confirmed ? 'text-white' : 'text-neutral-600'
                        }`}>
                            Close My Account
                        </Text>
                    )}
                </TouchableOpacity>

                <TouchableOpacity onPress={() => router.back()} className="items-center mt-5 mb-12">
                    <Text className="text-neutral-500 font-bold text-xs uppercase tracking-widest">
                        Keep My Account
                    </Text>
                </TouchableOpacity>
            </ScrollView>
        </View>
    );
}
