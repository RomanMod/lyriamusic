/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI } from '@google/genai';

export const LIVE_MUSIC_MODEL = 'lyria-realtime-exp';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

/**
 * Returns the shared server-side GoogleGenAI client configured for Gemini Live Music.
 */
export function getMusicAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Gemini API key is not configured on the server.');
  }

  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }

  cachedApiKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1alpha',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  return cachedClient;
}

/**
 * Strips any API key query parameter or accidental key value from error strings
 * before returning them to the browser client.
 */
export function sanitizeErrorMessage(message: unknown, fallback = 'Live Music upstream error'): string {
  if (typeof message !== 'string' || !message.trim()) {
    return fallback;
  }
  let sanitized = message.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
  const currentKey = (process.env.GEMINI_API_KEY || '').trim();
  if (currentKey && currentKey.length >= 8) {
    sanitized = sanitized.split(currentKey).join('[REDACTED]');
  }
  return sanitized;
}
