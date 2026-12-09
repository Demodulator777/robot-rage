import base from './vite.config.ts';
import { defineConfig, mergeConfig } from 'vite';

export default mergeConfig(base, defineConfig({
  server: {
    allowedHosts: true,
  },
}));
