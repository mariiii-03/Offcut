import { defineConfig, loadEnv, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { offcutAiPlugin } from './server/ai/plugin';

export default defineConfig(({ mode }) => {
  // Prefix '' loads OFFCUT_AI_* (from .env or the shell) for the server plugin
  // only. Client code can only see VITE_* variables, and none are defined.
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), offcutAiPlugin(env)],
    test: {
      include: ['tests/**/*.test.ts'],
      environment: 'node',
    },
  } as UserConfig;
});
