import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

/**
 * Architectural boundaries (see docs/ARCHITECTURE.md):
 * - Domain code is framework-free: no React, Next.js, Supabase, or infrastructure imports.
 * - Client-facing code never imports server-only infrastructure directly.
 */
const frameworkImports = [
  { group: ["react", "react-dom", "react/*"], message: "Domain code must not depend on React." },
  { group: ["next", "next/*"], message: "Domain code must not depend on Next.js." },
  { group: ["@supabase/*"], message: "Domain code must not depend on Supabase." },
  {
    group: ["@/infrastructure/*", "@/app/*", "@/components/*"],
    message: "Domain code must not depend on outer layers.",
  },
  {
    group: ["**/application/*", "**/application"],
    message: "Domain code must not depend on the application layer.",
  },
  { group: ["server-only", "node:*"], message: "Domain code must be runtime-agnostic." },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Type-aware rules: catch forgotten awaits and promises passed where they don't belong.
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
    },
  },
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-console": ["error", { allow: ["warn", "error"] }],
      eqeqeq: ["error", "always"],
    },
  },
  {
    files: ["src/modules/*/domain/**/*.ts", "src/modules/shared/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: frameworkImports }],
    },
  },
  {
    files: ["src/components/**/*.{ts,tsx}", "src/app/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/infrastructure/*"],
              message:
                "UI must reach infrastructure through application use cases or route handlers.",
            },
          ],
        },
      ],
    },
  },
  {
    // Path-based boundaries: resolve the real file, so relative imports cannot bypass them.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "import/no-restricted-paths": [
        "error",
        {
          zones: [
            {
              target: "./src/modules/*/domain/**",
              from: [
                "./src/app/**",
                "./src/components/**",
                "./src/infrastructure/**",
                "./src/modules/*/application/**",
              ],
              message: "Domain code must not depend on outer layers.",
            },
            {
              target: "./src/modules/*/application/**",
              from: ["./src/app", "./src/components"],
              message: "Application code must not depend on the presentation layer.",
            },
            {
              target: ["./src/components", "./src/app/**/*.tsx"],
              from: "./src/infrastructure",
              message:
                "UI must reach infrastructure through route handlers or application use cases.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/modules/*/application/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: frameworkImports.slice(0, 3) }],
    },
  },
  {
    // The browser Supabase client (publishable key only) is how OAuth redirects start.
    files: ["src/app/sign-in/sign-in-form.tsx"],
    rules: { "no-restricted-imports": "off", "import/no-restricted-paths": "off" },
  },
  {
    files: ["src/infrastructure/logging/**/*.ts"],
    rules: { "no-console": "off" },
  },
  prettier,
  globalIgnores([
    ".next/**",
    "learn/**",
    "out/**",
    "build/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
