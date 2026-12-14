import React, { forwardRef, useEffect } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { TooltipProps } from 'rn-tourguide';
import { tutorialScrollBridge } from '../utils/tutorialScrollBridge';

export const TutorialTooltip = forwardRef<View, TooltipProps>(function TutorialTooltip(props, ref) {
    const {
        isFirstStep,
        isLastStep,
        handleNext: next,
        handlePrev: prev,
        handleStop: stop,
        currentStep,
    } = props;

    useEffect(() => {
        if (currentStep?.order === 5) {
            tutorialScrollBridge.goToNext = () => {
                tutorialScrollBridge.setPreventOutside?.(true);
                next?.();
            };
        }
        return () => {
            tutorialScrollBridge.goToNext = null;
        };
    }, [currentStep?.order]);

    const handleStop = async () => {
        tutorialScrollBridge.isTourRunning = false;
        stop?.();
    };

    const handleNext = async () => {
        const nextOrder = (currentStep?.order ?? 0) + 1;
        const targetY = tutorialScrollBridge.sectionPositions[nextOrder];

        if (targetY !== undefined && tutorialScrollBridge.scrollTo) {
            tutorialScrollBridge.scrollTo(Math.max(0, targetY - 250));
            await new Promise(resolve => setTimeout(resolve, 260));
        }

        // Allow outside interaction on step 5 (leagues button) so the tab bar is tappable
        if (nextOrder === 5) {
            tutorialScrollBridge.setPreventOutside?.(false);
        } else {
            tutorialScrollBridge.setPreventOutside?.(true);
        }
        console.log("nextOrder: " + nextOrder + ", isLastStep: " + isLastStep)
        isLastStep ? handleStop?.() : next?.();
    };

    const handlePrev = async () => {
        const prevOrder = (currentStep?.order ?? 0) - 1;
        const targetY = tutorialScrollBridge.sectionPositions[prevOrder];

        if (targetY !== undefined && tutorialScrollBridge.scrollTo) {
            tutorialScrollBridge.scrollTo(Math.max(0, targetY - 250));
            await new Promise(resolve => setTimeout(resolve, 260));
        }

        // Allow outside interaction on step 5 (leagues button) so the tab bar is tappable
        if (prevOrder === 5) {
            tutorialScrollBridge.setPreventOutside?.(false);
        } else {
            tutorialScrollBridge.setPreventOutside?.(true);
        }

        prev?.();
    };

    return (
        <View
            ref={ref}
            collapsable={false}
            className="w-[300px] bg-neutral-900 border-2 border-neutral-800 rounded-3xl p-5 shadow-2xl shadow-black/50"
        >
            {/* Top Bar / Step Counter */}
            <View className="flex-row justify-between items-center mb-3">
                <Text className="text-red-600 font-bold italic text-xs uppercase tracking-widest">
                    {currentStep ? currentStep.order : 0} / 8
                </Text>
                <TouchableOpacity onPress={handleStop} activeOpacity={0.7}>
                    <Text className="text-neutral-500 font-bold text-xs uppercase tracking-wider">
                        [SKIP]
                    </Text>
                </TouchableOpacity>
            </View>

            {/* Instruction Body */}
            <View className="mb-6">
                <Text className="text-white font-bold uppercase italic tracking-tighter text-sm leading-relaxed">
                    {currentStep?.text}
                </Text>
            </View>

            {/* Action Buttons */}
            <View className="flex-row gap-2 border-t border-neutral-800/60 pt-4">
                {!isFirstStep && (
                    <TouchableOpacity
                        onPress={handlePrev}
                        activeOpacity={0.8}
                        className="flex-1 py-2.5 bg-neutral-800 border border-neutral-700/50 rounded-xl items-center justify-center"
                    >
                        <Text className="text-neutral-300 text-[10px] font-black uppercase tracking-wider">
                            BACK
                        </Text>
                    </TouchableOpacity>
                )}
                <TouchableOpacity
                    onPress={isLastStep ? handleStop : handleNext}
                    activeOpacity={0.8}
                    className={`${currentStep.order == 5 ? "bg-red-950" : "bg-red-600"} flex-2 py-2.5 bg-red-600 rounded-xl items-center justify-center px-4`}
                    style={{ flexGrow: 2 }}
                    disabled={currentStep?.order == 5}
                >
                    <Text className={`${currentStep.order == 5 ? "text-neutral-600" : "text-white"} text-[10px] font-black uppercase tracking-widest italic`}>
                        {(isLastStep && currentStep?.order != 5) ? 'FINISH →' : 'NEXT STEP →'}
                    </Text>
                </TouchableOpacity>

            </View>
        </View>
    );
});