/**
 * MB-030. The first test runner in this repo.
 *
 * The jest-expo preset handles the React Native / Expo module graph. The
 * moduleNameMapper mirrors the "@/*" path alias from tsconfig.json, which
 * jest does not read.
 *
 * Scope today is the plain-TypeScript modules under src/ — the API client and
 * the auth event bus — not React components. That is deliberate: those modules
 * hold the session logic from MB-019 that had no way to be verified, and they
 * need no renderer. Component and screen tests are the next step.
 */
module.exports = {
  preset: 'jest-expo',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
  },
  testMatch: ['**/__tests__/**/*.test.ts', '**/__tests__/**/*.test.tsx'],
  clearMocks: true,
  restoreMocks: true,
};
