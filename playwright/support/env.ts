const staging = process.env.E2E_ENV === 'staging';

/** Frontend under test. */
export const BASE_URL =
  process.env.E2E_BASE_URL ??
  (staging ? 'https://swipeat-staging.vercel.app' : 'http://localhost:5173');

/** Backend used only to wake it up before the run (the frontend already points at it). */
export const API_URL =
  process.env.E2E_API_URL ??
  (staging ? 'https://swipeat-be-staging.onrender.com' : 'http://localhost:4000');

/** Reference-point presets of the Create Room screen (`src/data/preset-places.ts`). */
export const PRESETS = {
  /** 160 demo places; > 20 eligible within 3 km. */
  hcmut1: 'HCMUT Campus 1 – 268 Lý Thường Kiệt',
  /** No place accommodates CRUSTACEAN_SHELLFISH here, so VEGAN + shellfish + 1 km is a no match. */
  ktxB: 'KTX Khu B – ĐHQG TP.HCM',
} as const;
