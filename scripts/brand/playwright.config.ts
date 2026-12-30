import base from '../../playwright.config';

// Screenshots for the README images: `pnpm brand:images`. CHROMIUM overrides the browser binary when needed.
const executablePath = process.env.CHROMIUM;
export default {
  ...base,
  testDir: '.',
  testMatch: process.env.SPEC ?? 'shots.spec.ts',
  reporter: 'line',
  projects: [{ name: 'chromium', use: { browserName: 'chromium', ...(executablePath ? { launchOptions: { executablePath } } : {}) } }],
};
