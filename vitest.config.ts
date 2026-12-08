import { defineConfig } from 'vitest/config';
// Database tests share one throwaway database, so files run one after another.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], fileParallelism: false } });
