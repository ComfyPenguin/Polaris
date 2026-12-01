import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  globalIgnores([
    ".next/**",
    ".next-docs/**",
    ".open-next/**",
    "**/.wrangler/**",
    "node_modules/**",
    "coverage/**",
    ".vitest/**",
    "playwright-report/**",
    "test-results/**",
    "blob-report/**",
    ".agents/**",
    "next-env.d.ts",
    "cloudflare-env.d.ts",
  ]),
]);

export default eslintConfig;
