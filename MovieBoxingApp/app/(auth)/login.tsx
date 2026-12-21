import React, { useState } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    KeyboardAvoidingView,
    Platform,
    ActivityIndicator,
    Alert,
    Image,
    ScrollView
} from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useAuth } from '../../src/context/AuthContext';
import { confirmAge } from '../../src/utils/confirmAge';
import { API_BASE } from '../../src/config';
import { readBody } from '../../src/api/client';
import { Mail, Lock, Eye, EyeOff, ChevronRight } from 'lucide-react-native';
import { useRouter, Stack } from 'expo-router';
import { SOCIAL_BUTTON_HEIGHT } from '../../src/theme/tokens';
import { useContentWidth } from '@/src/hooks/useContentWidth';

// Local Assets for Logo
const BoxingGloveL = require('../../assets/images/boxingloveL.png');
const BoxingGloveR = require('../../assets/images/boxingloveR.png');

export const HeaderLogo = () => {
    return (
        <View className="flex-row items-center justify-center mb-4">
            <Image
                source={BoxingGloveL}
                style={{ width: 35, height: 35 }}
                resizeMode="contain"
            />
            <Text className="text-2xl font-black tracking-tighter uppercase italic text-white ml-2">
                Movie<Text className="text-red-600">Boxing</Text>
            </Text>
            <Image
                source={BoxingGloveR}
                style={{ width: 35, height: 35 }}
                resizeMode="contain"
                className="ml-2"
            />
        </View>
    );
};

export default function Login() {
    // UI-008: centred, width-capped column on iPad and in Split View.
    const { columnStyle } = useContentWidth();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
    const [isAppleSubmitting, setIsAppleSubmitting] = useState(false);
    
    // Pull the new loginWithGoogle function
    const { login, loginWithGoogle, loginWithApple, appleAuthAvailable } = useAuth(); 
    const router = useRouter();

    const handleLogin = async () => {
        if (!email || !password) {
            Alert.alert("Missing Credentials", "Please fill out all fields.");
            return;
        }

        setIsSubmitting(true);
        try {
            const response = await fetch(`${API_BASE}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username: email,
                    password: password
                }),
            });

            const { data, message } = await readBody<any>(response);

            if (response.ok && data?.accessToken && data?.refreshToken) {
                const userPayload = {
                    userId: data.userId,
                    displayName: data.displayName,
                    username: data.username,
                    email: data.email
                };
                await login(data.accessToken, data.refreshToken, userPayload);
                return;
            }

            // MB-016. An unverified account gets 403 with its userId. The app
            // used to show the message and stop there, which left the user
            // stuck for good: the verify screen was reachable only in the
            // moments after registering, and registering again returns 409.
            // Send them to it instead, where "resend code" works.
            if (response.status === 403 && data?.userId) {
                Alert.alert(
                    "One Step Left",
                    message || "Please verify your email before logging in.",
                    [{ text: "Verify Now", onPress: () => router.push(`/register?verifyUserId=${data.userId}`) }]
                );
                return;
            }

            Alert.alert("Ref Stopped the Fight", message || "Invalid credentials");
        } catch (err) {
            Alert.alert("Connection Error", "The arena is unreachable.");
        } finally {
            setIsSubmitting(false);
        }
    };

    // MB-061. Same shape as handleGoogleLogin, including MB-018's new-user
    // prompt: signing in with Apple creates the account if it does not exist,
    // and it can do that from this screen just as easily as from register.
    const handleAppleLogin = async () => {
        setIsAppleSubmitting(true);
        try {
            // MB-068. This screen has no age checkbox - it is the LOGIN
            // screen - but signing in with Apple creates the account when it
            // does not exist, so sign-up happens here too. The API refuses to
            // create one without the confirmation and the prompt appears
            // then, which means only genuinely new users ever see it.
            const result = await loginWithApple(confirmAge);
            if (result.ageDeclined) {
                Alert.alert(
                    "Account not created",
                    "You must be at least 13 years old to create a MovieBoxing account.",
                );
                return;
            }
            if (result.isNewUser) {
                router.push(`/register?googleUsername=1${
                    result.username ? `&suggested=${encodeURIComponent(result.username)}` : ''
                }`);
            }
        } catch {
            // The provider has already logged the detail. The commonest real
            // cause is a device with no Apple Account signed in, which the
            // system reports as a generic failure, so the message says so
            // rather than leaving the user with nothing to act on.
            Alert.alert(
                "Apple Sign-In Failed",
                "Could not finish signing in with Apple. If this device is not signed in to an Apple Account, add one in Settings and try again.",
            );
        } finally {
            setIsAppleSubmitting(false);
        }
    };

    const handleGoogleLogin = async () => {
        setIsGoogleSubmitting(true);
        try {
            const result = await loginWithGoogle(confirmAge);
            if (result.ageDeclined) {
                Alert.alert(
                    "Account not created",
                    "You must be at least 13 years old to create a MovieBoxing account.",
                );
                return;
            }

            // MB-018. Signing in with Google creates the account if it is new,
            // and that can happen from this screen just as easily as from
            // register. Send a new user to pick a real username instead of
            // keeping the placeholder built from their email prefix.
            if (result.isNewUser) {
                router.push(`/register?googleUsername=1${
                    result.username ? `&suggested=${encodeURIComponent(result.username)}` : ''
                }`);
            }
        } catch (err) {
            // Error is already logged in the provider, but we alert the user
            Alert.alert("Google Login Failed", "Could not connect to Google services.");
        } finally {
            setIsGoogleSubmitting(false);
        }
    };

    return (
        <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            className="flex-1 bg-slate-950"
        >
            <Stack.Screen options={{ headerShown: false }} />

            <ScrollView contentContainerStyle={[{ flexGrow: 1, justifyContent: 'center', paddingVertical: 24 }, columnStyle]}>

                <View className="mb-10 items-center">
                    <HeaderLogo />
                    <Text className="text-5xl font-black uppercase italic tracking-tighter text-white">
                        LOGIN
                    </Text>
                    <View className="h-1 w-12 bg-red-600 mt-2 self-center rounded-full" />
                </View>

                <View className="bg-neutral-900/50 border-2 border-neutral-800 rounded-[2.5rem] p-8 shadow-2xl relative overflow-hidden">
                    <View className="space-y-5">
                        <View>
                            <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Credentials</Text>
                            <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                <Mail color="#525252" size={18} />
                                <TextInput
                                    placeholder="Username or Email"
                                    placeholderTextColor="#404040"
                                    className="flex-1 h-14 ml-3 text-white font-bold leading-none pt-1"
                                    value={email}
                                    onChangeText={setEmail}
                                    autoCapitalize="none"
                                />
                            </View>
                        </View>

                        <View className="mt-4">
                            <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Security</Text>
                            <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                <Lock color="#525252" size={18} />
                                <TextInput
                                    placeholder="Password"
                                    placeholderTextColor="#404040"
                                    className="flex-1 h-14 ml-3 text-white font-bold leading-none pt-1"
                                    value={password}
                                    onChangeText={setPassword}
                                    secureTextEntry={!showPassword}
                                />
                                <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                                    {showPassword ? <EyeOff color="#525252" size={20} /> : <Eye color="#525252" size={20} />}
                                </TouchableOpacity>
                            </View>
                        </View>

                        {/* MB-059. Until this existed a forgotten password
                            locked the account out for good: there was no reset
                            route in the API and no link to one here. Sits under
                            the password field, where someone who has just
                            failed to remember it is looking. */}
                        <TouchableOpacity
                            onPress={() => router.push('/forgot-password')}
                            className="mt-3 self-end"
                        >
                            <Text className="text-neutral-500 font-bold text-[10px] uppercase tracking-widest">
                                Forgot <Text className="text-red-600 font-black italic">Password?</Text>
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            onPress={handleLogin}
                            disabled={isSubmitting || isGoogleSubmitting}
                            className={`mt-8 py-5 rounded-2xl flex-row items-center justify-center shadow-lg ${isSubmitting ? 'bg-neutral-800' : 'bg-red-600 shadow-red-900/40'}`}
                        >
                            {isSubmitting ? (
                                <ActivityIndicator color="white" />
                            ) : (
                                <>
                                    <Text className="text-white font-black uppercase italic text-lg mr-2">Enter the Ring</Text>
                                    <ChevronRight color="white" size={20} strokeWidth={3} />
                                </>
                            )}
                        </TouchableOpacity>

                        {/* Divider */}
                        <View className="flex-row items-center my-6">
                            <View className="flex-1 h-[1px] bg-neutral-800" />
                            <Text className="mx-4 text-neutral-600 font-black text-[10px] uppercase tracking-widest">OR</Text>
                            <View className="flex-1 h-[1px] bg-neutral-800" />
                        </View>

                        {/* MB-061. Sign in with Apple, above Google because
                            guideline 4.8 wants the privacy-preserving option
                            at least as prominent as the third-party one.

                            This is Apple's own button component rather than
                            one styled to match the rest of the screen, and
                            deliberately: Apple specifies the mark, the
                            wording and the proportions, and a hand-rolled
                            lookalike is a rejection in itself. The corner
                            radius is set to match the Google button below so
                            the pair still reads as one group.

                            Hidden where the device cannot do it — Android,
                            and iOS before 13 — rather than shown and failing. */}
                        {appleAuthAvailable && (
                            <View className="mb-3">
                                {isAppleSubmitting ? (
                                    <View className="bg-black border border-neutral-800 rounded-2xl items-center justify-center" style={{ height: SOCIAL_BUTTON_HEIGHT }}>
                                        <ActivityIndicator color="white" />
                                    </View>
                                ) : (
                                    <AppleAuthentication.AppleAuthenticationButton
                                        buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                                        buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                                        cornerRadius={16}
                                        style={{ width: '100%', height: SOCIAL_BUTTON_HEIGHT }}
                                        onPress={handleAppleLogin}
                                    />
                                )}
                            </View>
                        )}

                        {/* Google Login Button */}
                        <TouchableOpacity
                            onPress={handleGoogleLogin}
                            disabled={isSubmitting || isGoogleSubmitting || isAppleSubmitting}
                            activeOpacity={0.7}
                            className="bg-black border border-neutral-800 rounded-2xl flex-row items-center justify-center"
                            style={{ height: SOCIAL_BUTTON_HEIGHT }}
                        >
                            {isGoogleSubmitting ? (
                                <ActivityIndicator color="white" />
                            ) : (
                                <>
                                    <Image 
                                        source={{ uri: 'https://cdn-icons-png.flaticon.com/512/2991/2991148.png' }} 
                                        style={{ width: 18, height: 18 }}
                                        className="mr-3"
                                    />
                                    <Text className="text-neutral-300 font-bold uppercase tracking-tight text-sm">Continue with Google</Text>
                                </>
                            )}
                        </TouchableOpacity>
                    </View>
                </View>

                <TouchableOpacity onPress={() => router.replace('/register')} className="mt-8 items-center">
                    <Text className="text-neutral-500 font-bold text-xs uppercase tracking-tighter">
                        NEW TO THE LEAGUE? <Text className="text-red-600 font-black italic underline">CREATE ACCOUNT</Text>
                    </Text>
                </TouchableOpacity>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}