import React, { useContext, useState, useMemo } from 'react';
import {
    View, Text, ScrollView, TouchableOpacity, TextInput,
    Alert, ActivityIndicator, Platform, Modal, Switch
} from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { Calendar, ShieldCheck, ChevronLeft, ArrowRight, ChevronDown, ChevronUp } from 'lucide-react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ensureNotificationPermissionAsync } from '@/src/utils/notifications';
import { apiRequest } from '../../../../src/api/client';
import { RefreshContext } from '@/src/context/RefreshContext';
import { useContentWidth } from '@/src/hooks/useContentWidth';

export default function CreateLeague() {
    // UI-008: centred, width-capped column on iPad and in Split View.
    const { columnStyle } = useContentWidth();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [step, setStep] = useState(1);
    const { triggerRefresh } = useContext(RefreshContext);

    const TOTAL_STEPS = 7;

    // Helper: Get Labor Day for a given year (1st Monday of September)
    const getLaborDay = (year: number) => {
        const date = new Date(year, 8, 1); // Sept 1
        const day = date.getDay();
        const diff = day === 0 ? 1 : (8 - day) % 7;
        return new Date(year, 8, 1 + diff);
    };

    // Calculate Dynamic Date Ranges
    const presets = useMemo(() => {
        const now = new Date();
        const year = now.getFullYear();
        const month = now.getMonth(); // 0-indexed (0 = Jan, 11 = Dec)

        // 1. Summer: May 1 -> Labor Day
        const summerStartStandard = new Date(year, 4, 1);
        const summerEnd = getLaborDay(year);
        let summerStart = summerStartStandard;
        if (now >= summerStartStandard && now <= summerEnd) {
            summerStart = new Date(now);
        } else if (now > summerEnd) {
            // Next year's summer if past this year's labor day
            summerStart = new Date(year + 1, 4, 1);
        }

        // 2. Winter/Spring: Labor Day -> May 1
        const winterStartStandard = getLaborDay(year);
        const winterEnd = new Date(year + 1, 4, 1);
        let winterStart = winterStartStandard;
        if (now >= winterStartStandard && now <= winterEnd) {
            winterStart = new Date(now);
        }

        // 3. Next Year: Jan 1 -> Dec 31
        const nextYearStart = new Date(year + 1, 0, 1);
        const nextYearEnd = new Date(year + 1, 11, 31);

        // 4. Rest of Year: Now -> Dec 31
        const restOfYearStart = new Date(now);
        const restOfYearEnd = new Date(year, 11, 31);

        return {
            summer: { label: 'Summer Blockbuster', start: summerStart, end: summerEnd, desc: 'May through Labor Day' },
            winter: { label: 'Fall / Winter Season', start: winterStart, end: winterEnd, desc: 'Labor Day through May 1' },
            nextYear: { label: `Full Year ${year + 1}`, start: nextYearStart, end: nextYearEnd, desc: `Jan 1 - Dec 31, ${year + 1}` },
            restOfYear: { label: `the Rest of ${year}`, start: restOfYearStart, end: restOfYearEnd, desc: `Today through Dec 31, ${year}` },
            // MB-030: literal types, so indexing `presets` with this narrows
            // to a preset object instead of widening the union with `string`.
            defaultType: (month === 11 ? 'nextYear' : 'restOfYear') as 'nextYear' | 'restOfYear'
        };
    }, []);

    // Date State
    const [selectedPreset, setSelectedPreset] = useState<string>(presets.defaultType);
    const [startDate, setStartDate] = useState<Date>(presets[presets.defaultType].start);
    const [endDate, setEndDate] = useState<Date>(presets[presets.defaultType].end);
    const [showAdvancedDates, setShowAdvancedDates] = useState(false);

    // Form State
    const [formData, setFormData] = useState({
        LeagueName: '',
        LeagueType: 'public',
        Password: '',
        StartingNumber: '5',
        BenchNumber: '3',
        PreferredReleaseDate: 'us',
        FreeAgentsAllowed: true,
    });

    // Picker State
    const [pickerConfig, setPickerConfig] = useState<{
        visible: boolean,
        mode: 'start' | 'end',
        tempDate: Date
    }>({ visible: false, mode: 'start', tempDate: new Date() });

    const applyPreset = (key: 'summer' | 'winter' | 'nextYear' | 'restOfYear') => {
        setSelectedPreset(key);
        setStartDate(presets[key].start);
        setEndDate(presets[key].end);
    };

    const openPicker = (mode: 'start' | 'end') => {
        setPickerConfig({
            visible: true,
            mode,
            tempDate: mode === 'start' ? startDate : endDate
        });
    };

    const handleNext = () => {
        if (step === 1 && !formData.LeagueName.trim()) {
            return Alert.alert("Required", "Please enter a league name to continue.");
        }
        if (step === 2 && formData.LeagueType === 'private' && !formData.Password.trim()) {
            return Alert.alert("Required", "Please enter a join password for private leagues.");
        }
        if (step < TOTAL_STEPS) {
            setStep((prev) => prev + 1);
        } else {
            handleCreate();
        }
    };

    const handleBack = () => {
        if (step > 1) {
            setStep((prev) => prev - 1);
        } else {
            router.back();
        }
    };

    const handleCreate = async () => {
        setLoading(true);
        try {
            const payload = {
                LeagueName: formData.LeagueName,
                LeagueType: formData.LeagueType,
                StartDate: startDate.toISOString().split('T')[0],
                EndDate: endDate.toISOString().split('T')[0],
                JoinPassword: formData.LeagueType === 'private' ? formData.Password : null,
                StartingNumber: parseInt(formData.StartingNumber, 10) || 0,
                BenchNumber: parseInt(formData.BenchNumber, 10) || 0,
                PreferredReleaseDate: formData.PreferredReleaseDate,
                FreeAgentsAllowed: formData.FreeAgentsAllowed
            };

            await apiRequest('/leagues/create', {
                method: 'POST',
                body: JSON.stringify(payload)
            });

            triggerRefresh();
            Alert.alert("Success", "Arena Created!");
            // MB-024: same reasoning as joining - the user now has a league to
            // be reminded about. Asking at first launch spent iOS's one prompt
            // before there was anything to notify them of.
            void ensureNotificationPermissionAsync();
            router.replace('/');
        } catch (err: any) {
            Alert.alert("Error", err.message || "Failed to create league");
        } finally {
            setLoading(false);
        }
    };

    return (
        <View className="flex-1 bg-slate-950">
            <Stack.Screen options={{
                title: "NEW LEAGUE",
                headerStyle: { backgroundColor: '#020617' },
                headerTintColor: '#fff',
                headerLeft: () => (
                    <TouchableOpacity
                        onPress={handleBack}
                        className="w-10 h-10 items-center justify-center pr-1"
                    >
                        <ChevronLeft color="white" size={28} />
                    </TouchableOpacity>
                )
            }} />

            {/* Step Progress Bar */}
            <View className="px-6 pt-6">
                <View className="flex-row justify-between items-center mb-2">
                    <Text className="text-neutral-500 font-mono text-xs uppercase tracking-widest">
                        Step {step} of {TOTAL_STEPS}
                    </Text>
                    <Text className="text-red-500 font-bold text-xs uppercase">
                        {Math.round((step / TOTAL_STEPS) * 100)}%
                    </Text>
                </View>
                <View className="h-1.5 w-full bg-neutral-900 rounded-full overflow-hidden">
                    <View
                        className="h-full bg-red-600 rounded-full"
                        style={{ width: `${(step / TOTAL_STEPS) * 100}%` }}
                    />
                </View>
            </View>

            <ScrollView
                className="flex-1"
                contentContainerStyle={[{ flexGrow: 1, paddingTop: 32 }, columnStyle]}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
            >
                <View className="flex-1 justify-center">
                    {/* STEP 1: League Name */}
                    {step === 1 && (
                        <View className="bg-neutral-900 rounded-3xl p-6 border border-neutral-800">
                            <Text className="text-neutral-400 text-xs font-bold uppercase mb-2">What is your league name?</Text>
                            <TextInput
                                className="text-white font-black italic text-2xl uppercase border-b border-neutral-800 pb-3"
                                placeholder="THE MAIN EVENT"
                                placeholderTextColor="#404040"
                                autoFocus
                                autoCapitalize="characters"
                                autoCorrect={false}
                                value={formData.LeagueName}
                                onChangeText={(txt) => setFormData({ ...formData, LeagueName: txt.toUpperCase() })}
                            />
                        </View>
                    )}

                    {/* STEP 2: Privacy */}
                    {step === 2 && (
                        <View className="bg-neutral-900 rounded-3xl p-6 border border-neutral-800">
                            <Text className="text-neutral-400 text-xs font-bold uppercase mb-4">League Privacy</Text>
                            <View className="flex-row bg-neutral-800 p-1.5 rounded-2xl mb-6">
                                <TouchableOpacity
                                    onPress={() => setFormData({ ...formData, LeagueType: 'public' })}
                                    className={`flex-1 py-3 rounded-xl items-center ${formData.LeagueType === 'public' ? 'bg-red-600' : ''}`}
                                >
                                    <Text className="text-white font-black italic text-sm">PUBLIC</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    onPress={() => setFormData({ ...formData, LeagueType: 'private' })}
                                    className={`flex-1 py-3 rounded-xl items-center ${formData.LeagueType === 'private' ? 'bg-red-600' : ''}`}
                                >
                                    <Text className="text-white font-black italic text-sm">PRIVATE</Text>
                                </TouchableOpacity>
                            </View>

                            <Text className="text-neutral-500 text-xs font-mono mb-4">
                                {formData.LeagueType === 'private'
                                    ? 'Private leagues require a passcode to join.'
                                    : 'Public leagues are open to any player.'}
                            </Text>

                            {formData.LeagueType === 'private' && (
                                <View className="pt-4 border-t border-neutral-800">
                                    <Text className="text-neutral-400 text-xs font-bold uppercase mb-2">Set Password</Text>
                                    <View className="flex-row items-center">
                                        <ShieldCheck size={18} color="#737373" />
                                        <TextInput
                                            secureTextEntry
                                            autoCapitalize="none"
                                            autoCorrect={false}
                                            className="flex-1 text-white font-mono ml-3 border-b border-neutral-800 pb-2 text-lg"
                                            placeholder="Required passcode"
                                            placeholderTextColor="#404040"
                                            value={formData.Password}
                                            onChangeText={(txt) => setFormData({ ...formData, Password: txt })}
                                        />
                                    </View>
                                </View>
                            )}
                        </View>
                    )}

                    {/* STEP 3: Dates (Presets & Advanced Custom Options) */}
                    {step === 3 && (
                        <View className="bg-neutral-900 rounded-3xl p-6 border border-neutral-800">
                            <Text className="text-neutral-400 text-xs font-bold uppercase mb-4">Season Schedule</Text>

                            {/* Preset Options */}
                            {(['restOfYear', 'summer', 'winter', 'nextYear'] as const).map((key) => {
                                const preset = presets[key];
                                const isSelected = selectedPreset === key && !showAdvancedDates;

                                return (
                                    <TouchableOpacity
                                        key={key}
                                        onPress={() => applyPreset(key)}
                                        className={`p-4 rounded-2xl mb-3 border ${isSelected ? 'bg-red-950/40 border-red-600' : 'bg-neutral-800 border-neutral-700'}`}
                                    >
                                        <Text className={`uppercase font-black italic text-base ${isSelected ? 'text-red-500' : 'text-white'}`}>
                                            {preset.label}
                                        </Text>
                                        <Text className="text-neutral-400 text-sm font-semibold italic">
                                            {preset.start.toLocaleDateString()} – {preset.end.toLocaleDateString()}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}

                            {/* Collapsible Advanced Custom Dates Toggle */}
                            <TouchableOpacity
                                onPress={() => {
                                    setShowAdvancedDates(!showAdvancedDates);
                                    if (!showAdvancedDates) setSelectedPreset('custom');
                                }}
                                className="flex-row items-center justify-between mt-2 pt-4 border-t border-neutral-800"
                            >
                                <Text className="text-neutral-400 text-xs font-bold uppercase">Advanced Custom Dates</Text>
                                {showAdvancedDates ? <ChevronUp size={16} color="#737373" /> : <ChevronDown size={16} color="#737373" />}
                            </TouchableOpacity>

                            {showAdvancedDates && (
                                <View className="mt-4">
                                    <TouchableOpacity
                                        onPress={() => openPicker('start')}
                                        className="bg-neutral-800 p-4 rounded-2xl mb-3 border border-neutral-700"
                                    >
                                        <Text className="text-neutral-400 text-[10px] font-bold uppercase mb-1">Start Date</Text>
                                        <View className="flex-row items-center">
                                            <Calendar size={18} color="#dc2626" />
                                            <Text className="text-white font-mono text-base ml-3">{startDate.toLocaleDateString()}</Text>
                                        </View>
                                    </TouchableOpacity>

                                    <TouchableOpacity
                                        onPress={() => openPicker('end')}
                                        className="bg-neutral-800 p-4 rounded-2xl border border-neutral-700"
                                    >
                                        <Text className="text-neutral-400 text-[10px] font-bold uppercase mb-1">End Date</Text>
                                        <View className="flex-row items-center">
                                            <Calendar size={18} color="#dc2626" />
                                            <Text className="text-white font-mono text-base ml-3">{endDate.toLocaleDateString()}</Text>
                                        </View>
                                    </TouchableOpacity>
                                </View>
                            )}
                        </View>
                    )}

                    {/* STEP 4: Active Roster */}
                    {step === 4 && (
                        <View className="bg-neutral-900 rounded-3xl p-6 border border-neutral-800 items-center">
                            <Text className="text-neutral-400 text-md font-bold uppercase mb-2 text-center">How many starting movies per team?</Text>
                            <Text className="text-neutral-300 text-sm font-mono mb-10 text-center">These movies&apos; box office totals will combine to make up each team&apos;s score.</Text>
                            <TextInput
                                keyboardType="numeric"
                                className="text-white font-black italic text-6xl text-center border-b-2 border-red-600 w-32 py-2"
                                value={formData.StartingNumber}
                                onChangeText={(txt) => setFormData({ ...formData, StartingNumber: txt })}
                            />
                        </View>
                    )}

                    {/* STEP 5: Bench Roster */}
                    {step === 5 && (
                        <View className="bg-neutral-900 rounded-3xl p-6 border border-neutral-800 items-center">
                            <Text className="text-neutral-400 text-md font-bold uppercase mb-2 text-center">How many benched movies per team?</Text>
                            <Text className="text-neutral-300 text-sm font-mono mb-10 text-center">These movies will not contribute to your scores, but can be swapped with an unreleased starting movie.</Text>
                            <TextInput
                                keyboardType="numeric"
                                className="text-white font-black italic text-6xl text-center border-b-2 border-red-600 w-32 pb-2"
                                value={formData.BenchNumber}
                                onChangeText={(txt) => setFormData({ ...formData, BenchNumber: txt })}
                            />
                        </View>
                    )}

                    {/* STEP 6: Region Release Preference */}
                    {step === 6 && (
                        <View className="bg-neutral-900 rounded-3xl p-6 border border-neutral-800">
                            <Text className="text-neutral-400 text-xs font-bold uppercase mb-2">Release Preference</Text>
                            <Text className="text-neutral-500 text-xs font-mono mb-6">
                                Choosing US will sometimes have Box Office numbers roll in before the movie releases internationally.
                            </Text>

                            <View className="flex-row bg-neutral-800 p-1.5 rounded-2xl">
                                <TouchableOpacity
                                    onPress={() => setFormData({ ...formData, PreferredReleaseDate: 'us' })}
                                    className={`flex-1 py-4 rounded-xl items-center ${formData.PreferredReleaseDate === 'us' ? 'bg-neutral-700' : ''}`}
                                >
                                    <Text className="text-white font-black italic text-base">US RELEASE</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    onPress={() => setFormData({ ...formData, PreferredReleaseDate: 'in' })}
                                    className={`flex-1 py-4 rounded-xl items-center ${formData.PreferredReleaseDate === 'in' ? 'bg-neutral-700' : ''}`}
                                >
                                    <Text className="text-white font-black italic text-base">INTL RELEASE</Text>
                                </TouchableOpacity>
                            </View>
                        </View>
                    )}

                    {/* STEP 7: Free Agency */}
                    {step === 7 && (
                        <View className="bg-neutral-900 rounded-3xl p-6 border border-neutral-800">
                            <Text className="text-neutral-400 text-xs font-bold uppercase mb-2">Free Agency</Text>
                            <Text className="text-neutral-500 text-xs font-mono mb-6">Allow mid-season pickups and drops?</Text>

                            <View className="flex-row justify-between items-center bg-neutral-800 p-4 rounded-2xl">
                                <Text className="text-white font-black italic uppercase text-lg">Allow Pickups</Text>
                                <Switch
                                    value={formData.FreeAgentsAllowed}
                                    onValueChange={(val) => setFormData({ ...formData, FreeAgentsAllowed: val })}
                                    trackColor={{ false: '#262626', true: '#dc2626' }}
                                />
                            </View>
                        </View>
                    )}
                </View>

                {/* Bottom Navigation Control */}
                <View className="py-8">
                    <TouchableOpacity
                        onPress={handleNext}
                        disabled={loading}
                        className="bg-red-600 py-5 rounded-2xl flex-row items-center justify-center shadow-lg shadow-red-600/20"
                    >
                        {loading ? (
                            <ActivityIndicator color="white" />
                        ) : (
                            <>
                                <Text className="text-white font-black uppercase italic text-lg tracking-widest mr-2">
                                    {step === TOTAL_STEPS ? 'Ignite League' : 'Continue'}
                                </Text>
                                <ArrowRight color="white" size={20} />
                            </>
                        )}
                    </TouchableOpacity>
                </View>
            </ScrollView>

            {/* Date Picker Modal */}
            <Modal visible={pickerConfig.visible} transparent animationType="slide">
                <View className="flex-1 justify-end bg-black/60">
                    <View className="bg-neutral-900 rounded-t-3xl p-6">
                        <View className="flex-row justify-between items-center mb-4">
                            <Text className="text-white font-black italic uppercase">Select Date</Text>
                            <TouchableOpacity
                                onPress={() => {
                                    if (pickerConfig.mode === 'start') setStartDate(pickerConfig.tempDate);
                                    else setEndDate(pickerConfig.tempDate);
                                    setPickerConfig({ ...pickerConfig, visible: false });
                                }}
                                className="bg-red-600 px-6 py-2 rounded-xl"
                            >
                                <Text className="text-white font-bold uppercase text-xs">Set</Text>
                            </TouchableOpacity>
                        </View>
                        <DateTimePicker
                            value={pickerConfig.tempDate}
                            mode="date"
                            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                            textColor="white"
                            onChange={(e, d) => {
                                if (d) setPickerConfig({ ...pickerConfig, tempDate: d });
                                if (Platform.OS === 'android') {
                                    setPickerConfig({ ...pickerConfig, visible: false });
                                    if (d) {
                                        if (pickerConfig.mode === 'start') setStartDate(d);
                                        else setEndDate(d);
                                    }
                                }
                            }}
                        />
                    </View>
                </View>
            </Modal>
        </View>
    );
}