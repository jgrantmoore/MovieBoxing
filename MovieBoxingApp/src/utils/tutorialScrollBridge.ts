// src/utils/tutorialscrollbridge.ts
export const tutorialScrollBridge = {
    scrollTo: null as ((y: number) => void) | null,
    sectionPositions: {} as { [key: number]: number },
    setPreventOutside: null as ((val: boolean) => void) | null,
    goToNext: null as (() => void) | null,
    totalSteps: 7,
    tourRunId: 0, // increments each time tour starts
    isTourRunning: false,
    setIsTourRunning: null as ((val: boolean) => void) | null,
};