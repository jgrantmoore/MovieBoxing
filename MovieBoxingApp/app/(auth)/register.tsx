import React, { useState, useEffect } from 'react';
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
    Alert
} from 'react-native';
import { useRouter, Stack, useLocalSearchParams } from 'expo-router';
import { ChevronRight, AlertCircle, Check, Eye, EyeOff, User, Mail, Lock, ShieldCheck, RefreshCw } from 'lucide-react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useAuth } from '../../src/context/AuthContext';
import { confirmAge } from '../../src/utils/confirmAge';
import { putRequest, readBody } from '../../src/api/client';
import { API_BASE } from '../../src/config';
import { SOCIAL_BUTTON_HEIGHT } from '../../src/theme/tokens';
import { useContentWidth } from '@/src/hooks/useContentWidth';

const BoxingGloveL = require('../../assets/images/boxingloveL.png');
const BoxingGloveR = require('../../assets/images/boxingloveR.png');

export const HeaderLogo = () => (
    <View className="flex-row items-center justify-center mb-4">
        <Image source={BoxingGloveL} style={{ width: 35, height: 35 }} resizeMode="contain" />
        <Text className="text-2xl font-black tracking-tighter uppercase italic text-white ml-2">
            Movie<Text className="text-red-600">Boxing</Text>
        </Text>
        <Image source={BoxingGloveR} style={{ width: 35, height: 35 }} resizeMode="contain" className="ml-2" />
    </View>
);

export default function Register() {
    // UI-008: centred, width-capped column on iPad and in Split View.
    const { columnStyle } = useContentWidth();
    const router = useRouter();
    const { login, loginWithGoogle, loginWithApple, appleAuthAvailable, finishUsernameSetup } = useAuth();

    // MB-016. Login sends unverified accounts here with ?verifyUserId=<id>.
    // Without it this screen's verify step was reachable only in the moments
    // straight after registering, so anyone who closed the app before
    // entering the code could never get in — registering again returns 409.
    // googleUsername=1 arrives from the login screen when Google sign-in just
    // created the account there (MB-018); `suggested` carries the placeholder
    // username the API generated, so the field starts from something free.
    const { verifyUserId, googleUsername, suggested } =
        useLocalSearchParams<{ verifyUserId?: string; googleUsername?: string; suggested?: string }>();
    const arrivedToVerify = typeof verifyUserId === 'string' && /^\d+$/.test(verifyUserId);
    const arrivedToName = googleUsername === '1';

    // UI View States
    const [needsVerification, setNeedsVerification] = useState(arrivedToVerify);
    const [needsGoogleUsername, setNeedsGoogleUsername] = useState(arrivedToName);
    
    // Data States
    const [verificationCode, setVerificationCode] = useState('');
    const [tempUserId, setTempUserId] = useState<number | null>(
        arrivedToVerify ? Number(verifyUserId) : null
    );
    const [resendLoading, setResendLoading] = useState(false);

    const [formData, setFormData] = useState({
        name: '',
        // Arriving to pick a username after Google sign-in: start from the
        // placeholder the API generated, which is already known to be free.
        username: arrivedToName && typeof suggested === 'string' ? suggested : '',
        email: '',
        password: '',
        confirmPassword: ''
    });

    const [loading, setLoading] = useState(false);
    const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
    const [isAppleSubmitting, setIsAppleSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [ageVerified, setAgeVerified] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);

    const [usernameStatus, setUsernameStatus] = useState<{
        loading: boolean;
        available: boolean | null;
        message: string;
    }>({ loading: false, available: null, message: '' });

    const updateField = (field: string, value: string) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    // Auto-check username availability (works for both standard and Google flows)
    useEffect(() => {
        const checkUsernameAvailability = async () => {
            const user = formData.username.trim();
            if (user.length < 3) {
                setUsernameStatus({ loading: false, available: null, message: '' });
                return;
            }
            setUsernameStatus(prev => ({ ...prev, loading: true }));
            try {
                const response = await fetch(`${API_BASE}/auth/check-username`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: user })
                });
                const data = await response.json();
                setUsernameStatus({
                    loading: false,
                    available: data.available,
                    message: data.message
                });
            } catch (err) {
                setUsernameStatus({ loading: false, available: null, message: 'Check failed' });
            }
        };
        const timeoutId = setTimeout(checkUsernameAvailability, 500);
        return () => clearTimeout(timeoutId);
    }, [formData.username]);

    const handleRegister = async () => {
        setError(null);
        if (usernameStatus.available === false) {
            setError(usernameStatus.message);
            return;
        }
        if (formData.password !== formData.confirmPassword) {
            setError('Passwords do not match');
            return;
        }
        if (!ageVerified) {
            setError('You must be 13+ to enter the ring');
            return;
        }

        setLoading(true);
        try {
            const response = await fetch(`${API_BASE}/auth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: formData.name,
                    username: formData.username.trim().toLowerCase(),
                    email: formData.email.trim().toLowerCase(),
                    password: formData.password,
                    // MB-068. The checkbox above is now backed by a server
                    // check. It was enforced here and nowhere else, so the
                    // claim was true of this screen rather than of the
                    // account - anything that was not this screen could
                    // register without ever being asked.
                    ageConfirmed: ageVerified,
                })
            });
            // MB-017. This was response.json() on a body that was often plain
            // text, so the parse threw and every validation error — taken
            // username, profanity, bad format — surfaced as "The arena is
            // unreachable." readBody copes with either shape.
            const { data, message } = await readBody<any>(response);
            
            if (response.ok && data) {
                if (data.requiresVerification) {
                    setTempUserId(data.userId);
                    setNeedsVerification(true);
                } else {
                    await login(data.accessToken, data.refreshToken, data);
                }
            } else {
                setError(message || "Registration failed");
            }
        } catch (err) {
            setError("The arena is unreachable.");
        } finally {
            setLoading(false);
        }
    };

    const handleVerify = async () => {
        if (verificationCode.length !== 6) {
            setError("Enter the 6-digit code sent to your email.");
            return;
        }

        setLoading(true);
        setError(null);
        try {
            const response = await fetch(`${API_BASE}/auth/verify-email`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: tempUserId, code: verificationCode })
            });
            const { message } = await readBody<any>(response);

            if (response.ok) {
                Alert.alert("Verified!", "Welcome to the MovieBoxing roster.");
                router.replace('/login');
            } else {
                setError(message || "Verification failed");
            }
        } catch (err) {
            setError("Connection to referee lost.");
        } finally {
            setLoading(false);
        }
    };

    const handleResend = async () => {
        // MB-015. This said "Sent!" whatever happened, because fetch does not
        // throw on 404 and the route did not exist. It exists now, with a
        // 60-second cooldown, so report what the server actually said.
        setResendLoading(true);
        try {
            const response = await fetch(`${API_BASE}/auth/resend-code`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: tempUserId })
            });
            const { message } = await readBody<any>(response);

            if (response.ok) {
                Alert.alert("Sent!", message || "A new code is flying to your inbox.");
            } else {
                Alert.alert("Not Sent", message || "Could not resend code.");
            }
        } catch (err) {
            Alert.alert("Error", "Could not resend code.");
        } finally {
            setResendLoading(false);
        }
    };

    /**
     * MB-068. This screen already asks, in the checkbox at the bottom of the
     * form, so if it is ticked the question is answered and asking again
     * would be noise. Only an untouched checkbox produces the prompt.
     */
    const confirmAgeForSocial = async () => (ageVerified ? true : confirmAge());

    const handleGoogleLogin = async () => {
        setIsGoogleSubmitting(true);
        setError(null);
        try {
            // MB-018. loginWithGoogle used to return void, so isNewUser was
            // always undefined and this prompt never appeared: a new Google
            // user was left with the placeholder username derived from their
            // email address, with no way to be asked for a real one.
            const result = await loginWithGoogle(confirmAgeForSocial);

            if (result.cancelled) return;
            if (result.ageDeclined) {
                setError('You must be at least 13 years old to create an account');
                return;
            }

            if (result.isNewUser) {
                // Pre-fill with the placeholder the API generated, so the
                // field is not empty and the suggestion is already free.
                if (result.username) {
                    setFormData(prev => ({ ...prev, username: result.username as string }));
                }
                setNeedsGoogleUsername(true);
            }
            // An existing user is simply signed in; the context's session
            // change drives the redirect.
        } catch (err) {
            Alert.alert("Google Registration Failed", "Could not connect to Google services.");
        } finally {
            setIsGoogleSubmitting(false);
        }
    };

    // MB-061. The Apple twin of handleGoogleLogin. It reuses
    // needsGoogleUsername rather than adding a second flag: the prompt is
    // about a placeholder username from a social sign-up, and both paths
    // produce exactly that.
    const handleAppleLogin = async () => {
        setIsAppleSubmitting(true);
        setError(null);
        try {
            const result = await loginWithApple(confirmAgeForSocial);

            if (result.cancelled) return;
            if (result.ageDeclined) {
                setError('You must be at least 13 years old to create an account');
                return;
            }

            if (result.isNewUser) {
                if (result.username) {
                    setFormData(prev => ({ ...prev, username: result.username as string }));
                }
                setNeedsGoogleUsername(true);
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

    const handleUpdateUsername = async () => {
        setError(null);
        if (usernameStatus.available === false) {
            setError(usernameStatus.message);
            return;
        }
        if (formData.username.trim().length < 3) {
            setError('Username must be at least 3 characters.');
            return;
        }

        setLoading(true);
        try {
            // 1. call the putRequest helper passing a raw object payload.
            const data = await putRequest<any>(`/user/update`, {
                username: formData.username.trim().toLowerCase()
            });

            // 2. If putRequest encounters a non-200 status, it throws an error.
            // MB-064: lift the hold before navigating. The layout is what
            // normally moves a signed-in user out of this group, and it has
            // been standing down while the prompt was open.
            finishUsernameSetup();
            Alert.alert("Success!", "Your profile is set up.");
            router.replace('/(tabs)'); 

        } catch (err: any) {
            // 3. putRequest helper throws an Error object with an attached status code
            console.error("Username update failed:", err);
            setError(err.message || "Failed to set username.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} className="flex-1 bg-slate-950">
            <Stack.Screen options={{ headerShown: false }} />

            <ScrollView contentContainerStyle={[{ flexGrow: 1, justifyContent: 'center', paddingVertical: 24 }, columnStyle]} keyboardShouldPersistTaps="handled">
                <View className="mb-10 items-center">
                    <HeaderLogo />
                    <Text className="text-5xl font-black uppercase italic tracking-tighter text-white">
                        {needsGoogleUsername ? "PROFILE" : needsVerification ? "VERIFY" : "REGISTER"}
                    </Text>
                    <View className="h-1 w-12 bg-red-600 mt-2 self-center rounded-full" />
                </View>

                <View className="bg-neutral-900/50 border-2 border-neutral-800 rounded-[2.5rem] p-8 shadow-2xl">
                    
                    {!needsVerification && !needsGoogleUsername ? (
                        <>
                            {/* Standard Registration Form */}
                            <View className="flex-row gap-x-3 mb-5">
                                <View className="flex-1">
                                    <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Name</Text>
                                    <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                        <User color="#525252" size={16} />
                                        <TextInput
                                            className="flex-1 h-14 ml-3 text-white font-bold"
                                            placeholder="John"
                                            placeholderTextColor="#404040"
                                            value={formData.name}
                                            onChangeText={(v) => updateField('name', v)}
                                        />
                                    </View>
                                </View>
                                <View className="flex-1">
                                    <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Username</Text>
                                    <View className={`bg-black border rounded-2xl flex-row items-center px-4 ${
                                        usernameStatus.available === true ? 'border-green-500/50' :
                                        usernameStatus.available === false ? 'border-red-600/50' : 'border-neutral-800'
                                    }`}>
                                        <User color="#525252" size={16} />
                                        <TextInput
                                            className="flex-1 h-14 ml-3 text-white font-bold"
                                            placeholder="fighter123"
                                            placeholderTextColor="#404040"
                                            autoCapitalize="none"
                                            value={formData.username}
                                            onChangeText={(v) => updateField('username', v)}
                                        />
                                    </View>
                                </View>
                            </View>

                            <View className="mb-5">
                                <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Email Address</Text>
                                <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                    <Mail color="#525252" size={16} />
                                    <TextInput
                                        className="flex-1 h-14 ml-3 text-white font-bold"
                                        placeholder="john@example.com"
                                        placeholderTextColor="#404040"
                                        keyboardType="email-address"
                                        autoCapitalize="none"
                                        value={formData.email}
                                        onChangeText={(v) => updateField('email', v)}
                                    />
                                </View>
                            </View>

                            <View className="mb-5">
                                <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Create Password</Text>
                                <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4 mb-3">
                                    <Lock color="#525252" size={16} />
                                    <TextInput
                                        className="flex-1 h-14 ml-3 text-white font-bold"
                                        secureTextEntry={!showPassword}
                                        placeholder="••••••••"
                                        placeholderTextColor="#404040"
                                        value={formData.password}
                                        onChangeText={(v) => updateField('password', v)}
                                    />
                                    <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                                        {showPassword ? <EyeOff color="#525252" size={18} /> : <Eye color="#525252" size={18} />}
                                    </TouchableOpacity>
                                </View>
                                <View className="bg-black border border-neutral-800 rounded-2xl flex-row items-center px-4">
                                    <Lock color="#525252" size={16} />
                                    <TextInput
                                        className="flex-1 h-14 ml-3 text-white font-bold"
                                        secureTextEntry={!showConfirmPassword}
                                        placeholder="Confirm Password"
                                        placeholderTextColor="#404040"
                                        value={formData.confirmPassword}
                                        onChangeText={(v) => updateField('confirmPassword', v)}
                                    />
                                    <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)}>
                                        {showConfirmPassword ? <EyeOff color="#525252" size={18} /> : <Eye color="#525252" size={18} />}
                                    </TouchableOpacity>
                                </View>
                            </View>

                            <TouchableOpacity 
                                onPress={() => setAgeVerified(prev => !prev)} 
                                className="flex-row items-start mb-8"
                                activeOpacity={0.7}
                            >
                                <View className={`w-5 h-5 rounded border ${ageVerified ? 'bg-red-600 border-red-600' : 'border-neutral-800'} items-center justify-center mr-3 mt-0.5`}>
                                    {ageVerified && <Check color="#fff" size={13} strokeWidth={4} />}
                                </View>
                                <Text className="text-neutral-500 text-[10px] font-bold italic uppercase tracking-tight pr-4">
                                    I confirm that I am at least 13 years old and agree to the
                                    <Text onPress={() => router.push('/privacy')} className="text-red-600 underline"> Privacy Policy.</Text>
                                </Text>
                            </TouchableOpacity>
                        </>
                    ) : needsGoogleUsername ? (
                        /* Set Google Username UI */
                        <View className="py-4">
                            <View className="items-center mb-8">
                                <View className="bg-red-600/10 p-4 rounded-full mb-4 border border-red-600/20">
                                    <User color="#dc2626" size={40} strokeWidth={1.5} />
                                </View>
                                <Text className="text-white font-black italic uppercase text-xl text-center">Pick Your Fighter Name</Text>
                                <Text className="text-neutral-500 text-xs text-center mt-2 font-bold px-6">
                                    You&apos;re almost in! Choose a unique username to represent you in the leagues.
                                </Text>
                            </View>

                            <View className="mb-8">
                                <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest">Username</Text>
                                <View className={`bg-black border rounded-2xl flex-row items-center px-4 ${
                                    usernameStatus.available === true ? 'border-green-500/50' :
                                    usernameStatus.available === false ? 'border-red-600/50' : 'border-neutral-800'
                                }`}>
                                    <User color="#525252" size={16} />
                                    <TextInput
                                        className="flex-1 h-14 ml-3 text-white font-bold"
                                        placeholder="movie_buff_99"
                                        placeholderTextColor="#404040"
                                        autoCapitalize="none"
                                        value={formData.username}
                                        onChangeText={(v) => updateField('username', v)}
                                    />
                                </View>
                                {usernameStatus.message && (
                                    <Text className={`text-[10px] font-bold italic mt-2 ml-2 ${usernameStatus.available ? 'text-green-500' : 'text-red-500'}`}>
                                        {usernameStatus.message}
                                    </Text>
                                )}
                            </View>
                        </View>
                    ) : (
                        /* Email Verification UI */
                        <View className="py-4">
                            <View className="items-center mb-8">
                                <View className="bg-red-600/10 p-4 rounded-full mb-4 border border-red-600/20">
                                    <ShieldCheck color="#dc2626" size={40} strokeWidth={1.5} />
                                </View>
                                <Text className="text-white font-black italic uppercase text-xl text-center">Equipment Check</Text>
                                <Text className="text-neutral-500 text-xs text-center mt-2 font-bold px-6">
                                    We sent a 6-digit code to <Text className="text-neutral-300">{formData.email}</Text>. Enter it to enter the ring.
                                </Text>
                            </View>

                            <View className="mb-8">
                                <Text className="text-neutral-500 text-[9px] font-black uppercase mb-2 ml-1 tracking-widest text-center">Verification Code</Text>
                                <TextInput
                                    className="bg-black border border-neutral-800 rounded-3xl h-20 text-center text-white text-4xl font-black tracking-[15px]"
                                    placeholder="000000"
                                    placeholderTextColor="#171717"
                                    keyboardType="number-pad"
                                    maxLength={6}
                                    value={verificationCode}
                                    onChangeText={setVerificationCode}
                                />
                            </View>

                            <TouchableOpacity
                                onPress={handleResend}
                                disabled={resendLoading}
                                className="flex-row items-center justify-center mb-6"
                            >
                                {resendLoading ? <ActivityIndicator size="small" color="#525252" /> : (
                                    <>
                                        <RefreshCw color="#525252" size={12} className="mr-2" />
                                        <Text className="text-neutral-500 text-[10px] font-black uppercase tracking-widest ml-2">Resend Code</Text>
                                    </>
                                )}
                            </TouchableOpacity>
                        </View>
                    )}

                    {error && (
                        <View className="bg-red-600/10 border border-red-600/30 p-4 rounded-2xl flex-row items-center mb-6">
                            <AlertCircle color="#dc2626" size={18} />
                            <Text className="text-red-600 font-bold ml-3 flex-1 text-[11px] uppercase italic">{error}</Text>
                        </View>
                    )}

                    <TouchableOpacity
                        onPress={needsGoogleUsername ? handleUpdateUsername : needsVerification ? handleVerify : handleRegister}
                        disabled={loading || isGoogleSubmitting}
                        className={`py-5 rounded-2xl flex-row items-center justify-center shadow-lg ${loading ? 'bg-neutral-800' : 'bg-red-600 shadow-red-900/40'}`}
                    >
                        {loading ? <ActivityIndicator color="white" /> : (
                            <>
                                <Text className="text-white font-black uppercase italic text-lg mr-2">
                                    {needsGoogleUsername ? "Save & Continue" : needsVerification ? "Verify Account" : "Step Into The Ring"}
                                </Text>
                                <ChevronRight color="white" size={20} strokeWidth={3} />
                            </>
                        )}
                    </TouchableOpacity>

                    {!needsVerification && !needsGoogleUsername && (
                        <>
                            <View className="flex-row items-center my-6">
                                <View className="flex-1 h-[1px] bg-neutral-800" />
                                <Text className="mx-4 text-neutral-600 font-black text-[10px] uppercase tracking-widest">OR</Text>
                                <View className="flex-1 h-[1px] bg-neutral-800" />
                            </View>

                            {/* MB-061. Apple above Google: guideline 4.8
                                wants the privacy-preserving option at least
                                as prominent. Apple's own button component,
                                because they specify the mark and wording and
                                a lookalike is itself a rejection. */}
                            {appleAuthAvailable && (
                                <View className="mb-3">
                                    {isAppleSubmitting ? (
                                        <View className="bg-black border border-neutral-800 rounded-2xl items-center justify-center" style={{ height: SOCIAL_BUTTON_HEIGHT }}>
                                            <ActivityIndicator color="white" />
                                        </View>
                                    ) : (
                                        <AppleAuthentication.AppleAuthenticationButton
                                            buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_UP}
                                            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                                            cornerRadius={16}
                                            style={{ width: '100%', height: SOCIAL_BUTTON_HEIGHT }}
                                            onPress={handleAppleLogin}
                                        />
                                    )}
                                </View>
                            )}

                            <TouchableOpacity
                                onPress={handleGoogleLogin}
                                disabled={loading || isGoogleSubmitting || isAppleSubmitting}
                                className="bg-black border border-neutral-800 rounded-2xl flex-row items-center justify-center"
                                style={{ height: SOCIAL_BUTTON_HEIGHT }}
                            >
                                {isGoogleSubmitting ? <ActivityIndicator color="white" /> : (
                                    <>
                                        <Image 
                                            source={{ uri: 'https://cdn-icons-png.flaticon.com/512/2991/2991148.png' }} 
                                            style={{ width: 18, height: 18 }}
                                            className="mr-3"
                                        />
                                        <Text className="text-neutral-300 font-bold uppercase tracking-tight text-sm">Sign Up With Google</Text>
                                    </>
                                )}
                            </TouchableOpacity>
                        </>
                    )}
                </View>

                <TouchableOpacity 
                    onPress={() => {
                        // Arrived from login to verify: there is no half-filled
                        // register form behind this, so go back to login.
                        // MB-064: backing out of the username prompt keeps the
                        // account that was just created - it only declines to
                        // rename it - so the hold has to come off either way,
                        // otherwise the user is stranded on the auth group.
                        if (arrivedToName || needsGoogleUsername) finishUsernameSetup();
                        if (arrivedToVerify || arrivedToName) router.replace('/login');
                        else if (needsVerification) setNeedsVerification(false);
                        else if (needsGoogleUsername) setNeedsGoogleUsername(false);
                        else router.replace('/login');
                    }} 
                    className="mt-8 items-center"
                >
                    <Text className="text-neutral-500 font-bold text-xs uppercase tracking-widest">
                        {(arrivedToVerify || arrivedToName) ? "BACK TO " :
                         (needsVerification || needsGoogleUsername) ? "BACK TO REGISTER" : "ALREADY REGISTERED? "}
                        <Text className="text-red-600 font-black italic underline">
                            {(arrivedToVerify || arrivedToName) ? "LOGIN" :
                             (needsVerification || needsGoogleUsername) ? "CANCEL" : "LOGIN HERE"}
                        </Text>
                    </Text>
                </TouchableOpacity>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}