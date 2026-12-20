import React, { useState } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    KeyboardAvoidingView,
    Platform,
    ActivityIndicator,
    Image,
    Alert,
} from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { ChevronRight, Mail, Lock, Eye, EyeOff, KeyRound, ArrowLeft } from 'lucide-react-native';
import { readBody } from '../../src/api/client';
import { API_BASE } from '../../src/config';
import { useContentWidth } from '@/src/hooks/useContentWidth';

const BoxingGloveL = require('../../assets/images/boxingloveL.png');
const BoxingGloveR = require('../../assets/images/boxingloveR.png');

const HeaderLogo = () => (
    <View className="flex-row items-center justify-center mb-4">
        <Image source={BoxingGloveL} style={{ width: 35, height: 35 }} resizeMode="contain" />
        <Text className="text-2xl font-black tracking-tighter uppercase italic text-white ml-2">
            Movie<Text className="text-red-600">Boxing</Text>
        </Text>
        <Image source={BoxingGloveR} style={{ width: 35, height: 35 }} resizeMode="contain" className="ml-2" />
    </View>
);

/**
 * MB-059. Password reset.
 *
 * Before this there was no way back into an account whose password had been
 * forgotten - not in the app and not server-side either.
 *
 * Two phases on one screen, the same arrangement register.tsx uses for its
 * verification step: ask for the email, then take the code and the new
 * password. Keeping it on one screen means the email the code was sent to is
 * still on screen while the code is being typed, and a wrong address can be
 * corrected without losing anything.
 *
 * The API answers the request step identically whether or not the address has
 * an account, so this screen cannot - and must not try to - tell the user
 * which it was.
 */
export default function ForgotPassword() {
    // UI-008: centred, width-capped column on iPad and in Split View.
    const { columnStyle } = useContentWidth();
    const router = useRouter();

    const [phase, setPhase] = useState<'request' | 'reset'>('request');

    const [email, setEmail] = useState('');
    const [code, setCode] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleRequest = async () => {
        setError(null);

        if (!email.trim()) {
            setError('Enter the email address on your account.');
            return;
        }

        setLoading(true);
        try {
            const response = await fetch(`${API_BASE}/auth/forgot-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email.trim().toLowerCase() }),
            });
            // MB-017: readBody copes with a JSON or a text body, so a refusal
            // shows the server's own sentence instead of a connection error.
            const { message } = await readBody<any>(response);

            if (response.ok) {
                // Deliberately moves on whatever the address turns out to be.
                // The API gives one answer for "sent" and "no such account" so
                // that this endpoint cannot be used to find out who has an
                // account here; echoing anything more specific would undo that.
                setPhase('reset');
                return;
            }

            setError(message || 'Could not request a reset code.');
        } catch (err) {
            setError('The arena is unreachable.');
        } finally {
            setLoading(false);
        }
    };

    const handleReset = async () => {
        setError(null);

        if (password !== confirmPassword) {
            setError('Passwords do not match.');
            return;
        }

        setLoading(true);
        try {
            const response = await fetch(`${API_BASE}/auth/reset-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: email.trim().toLowerCase(),
                    code: code.trim(),
                    password,
                }),
            });
            const { message } = await readBody<any>(response);

            if (response.ok) {
                // No session comes back from a reset - proving you can read the
                // inbox is not proof of a password - so this ends at login.
                Alert.alert(
                    'Back in the Ring',
                    message || 'Password updated. Sign in with your new password.',
                    [{ text: 'Sign In', onPress: () => router.replace('/login') }]
                );
                return;
            }

            setError(message || 'Could not reset the password.');
        } catch (err) {
            setError('The arena is unreachable.');
        } finally {
            setLoading(false);
        }
    };

    const isRequest = phase === 'request';

    return (
        <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            className="flex-1 bg-slate-950"
        >
            <Stack.Screen options={{ headerShown: false }} />

            <ScrollView
                contentContainerStyle={[{ flexGrow: 1, justifyContent: 'center', paddingVertical: 24 }, columnStyle]}
                keyboardShouldPersistTaps="handled"
            >
                <View className="mb-10 items-center">
                    <HeaderLogo />
                    <Text className="text-5xl font-black uppercase italic tracking-tighter text-white">
                        {isRequest ? 'RECOVER' : 'NEW CODE'}
                    </Text>
                    <View className="h-1 w-12 bg-red-600 mt-2 self-center rounded-full" />
                </View>

                <View className="bg-neutral-900/50 border-2 border-neutral-800 rounded-[2.5rem] p-8 shadow-2xl">
                    <View className="items-center mb-8">
                        <View className="bg-red-600/10 p-4 rounded-full mb-4 border border-red-600/20">
                            <KeyRound color="#dc2626" size={40} strokeWidth={1.5} />
                        </View>
                        <Text className="text-white font-black italic uppercase text-xl text-center">
                            {isRequest ? 'Lost Your Corner?' : 'Check Your Inbox'}
                        </Text>
                        <Text className="text-neutral-500 text-xs text-center mt-2 font-bold px-4">
                            {isRequest
                                ? 'Enter the email on your account and we’ll send a single-use reset code.'
                                : <>If <Text className="text-neutral-300">{email.trim().toLowerCase()}</Text> has an account, a code is on its way. It expires in 15 minutes.</>}
                        </Text>
                    </View>

                    {isRequest ? (
                        <View>
                            <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Email</Text>
                            <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                <Mail color="#525252" size={18} />
                                <TextInput
                                    placeholder="you@example.com"
                                    placeholderTextColor="#404040"
                                    className="flex-1 h-14 ml-3 text-white font-bold leading-none pt-1"
                                    value={email}
                                    onChangeText={setEmail}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    keyboardType="email-address"
                                    textContentType="emailAddress"
                                />
                            </View>
                        </View>
                    ) : (
                        <View>
                            <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest text-center">Reset Code</Text>
                            <TextInput
                                className="bg-black border border-neutral-800 rounded-3xl h-20 text-center text-white text-3xl font-black tracking-[6px]"
                                placeholder="ABCD-2345"
                                placeholderTextColor="#171717"
                                autoCapitalize="characters"
                                autoCorrect={false}
                                maxLength={9}
                                value={code}
                                onChangeText={setCode}
                            />

                            <View className="mt-6">
                                <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">New Password</Text>
                                <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                    <Lock color="#525252" size={18} />
                                    <TextInput
                                        placeholder="At least 8 characters"
                                        placeholderTextColor="#404040"
                                        className="flex-1 h-14 ml-3 text-white font-bold leading-none pt-1"
                                        value={password}
                                        onChangeText={setPassword}
                                        secureTextEntry={!showPassword}
                                        autoCapitalize="none"
                                        textContentType="newPassword"
                                    />
                                    <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                                        {showPassword ? <EyeOff color="#525252" size={20} /> : <Eye color="#525252" size={20} />}
                                    </TouchableOpacity>
                                </View>
                            </View>

                            <View className="mt-4">
                                <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Confirm Password</Text>
                                <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                    <Lock color="#525252" size={18} />
                                    <TextInput
                                        placeholder="Type it again"
                                        placeholderTextColor="#404040"
                                        className="flex-1 h-14 ml-3 text-white font-bold leading-none pt-1"
                                        value={confirmPassword}
                                        onChangeText={setConfirmPassword}
                                        secureTextEntry={!showPassword}
                                        autoCapitalize="none"
                                        textContentType="newPassword"
                                    />
                                </View>
                            </View>
                        </View>
                    )}

                    {error && (
                        <View className="mt-6 bg-red-600/10 border border-red-600/30 rounded-2xl px-4 py-3">
                            <Text className="text-red-500 text-xs font-bold text-center">{error}</Text>
                        </View>
                    )}

                    <TouchableOpacity
                        onPress={isRequest ? handleRequest : handleReset}
                        disabled={loading}
                        className={`mt-8 py-5 rounded-2xl flex-row items-center justify-center shadow-lg ${loading ? 'bg-neutral-800' : 'bg-red-600 shadow-red-900/40'}`}
                    >
                        {loading ? (
                            <ActivityIndicator color="white" />
                        ) : (
                            <>
                                <Text className="text-white font-black uppercase italic text-lg mr-2">
                                    {isRequest ? 'Send Code' : 'Set New Password'}
                                </Text>
                                <ChevronRight color="white" size={20} strokeWidth={3} />
                            </>
                        )}
                    </TouchableOpacity>

                    {!isRequest && (
                        // The code is single-use and the address may simply have
                        // been wrong, so going back has to be possible. Asking
                        // again within a minute is ignored server-side, which is
                        // why this does not re-send on its own.
                        <TouchableOpacity
                            onPress={() => { setPhase('request'); setError(null); setCode(''); }}
                            className="mt-5 flex-row items-center justify-center"
                        >
                            <ArrowLeft color="#525252" size={12} />
                            <Text className="text-neutral-500 text-[10px] font-black uppercase tracking-widest ml-2">
                                Use a different email
                            </Text>
                        </TouchableOpacity>
                    )}
                </View>

                <TouchableOpacity onPress={() => router.replace('/login')} className="mt-8 items-center">
                    <Text className="text-neutral-500 font-bold text-xs uppercase tracking-tighter">
                        REMEMBERED IT? <Text className="text-red-600 font-black italic underline">BACK TO LOGIN</Text>
                    </Text>
                </TouchableOpacity>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}
