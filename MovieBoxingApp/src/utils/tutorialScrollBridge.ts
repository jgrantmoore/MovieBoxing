// src/utils/tutorialScrollBridge.ts
export const tutorialScrollBridge = {
    scrollTo: null as ((y: number) => void) | null,
    sectionPositions: {} as { [key: number]: number },
};