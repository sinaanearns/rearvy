import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import reactPlugin from "eslint-plugin-react";
import reactHooksPlugin from "eslint-plugin-react-hooks";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    plugins: {
      react: reactPlugin,
      "react-hooks": reactHooksPlugin,
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "off",
      "@typescript-eslint/no-unused-expressions": "off",
      "@next/next/no-html-link-for-pages": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react/no-unescaped-entities": "off",
      "react-hooks/exhaustive-deps": "off",
      "react-hooks/immutability": "warn",
      "prefer-const": "warn",
    },
  },
  {
    files: ["**/*.cjs", "create-release.js", "agent-desktop/**/*.js"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    "third_party/**",
    "video-studio/**",
    "Glims/**",
    "website/public/glimpse/**",
    // Glims is a separately built app staged here as compiled output.
    "website/public/glims/**",
    // Vendored MapLibre worker bundles are built by the upstream project.
    "website/public/maplibre/**",
    "android-app/**/build/**",
    "tmp/**",
    "desktop-app/.generated/**",
    // Default ignores of eslint-config-next:
    ".next/**",
    "website/.next/**",
    ".open-next/**",
    "website/.open-next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // node_modules — must be explicit at all levels to prevent OOM.
    "node_modules/**",
    "**/node_modules/**",
    "website/node_modules/**",
    "desktop-app/node_modules/**",
    "intro-video/**",
    // Large generated / binary desktop artifacts.
    "desktop-app/pnpm.cjs",
    "desktop-app/main.cjs",
    "desktop-app/preload.cjs",
    "desktop-app/local-server.cjs",
    "desktop-app/automation-integration.cjs",
    "desktop-app/local-server.test.cjs",
    // Lock files (not linted).
    "package-lock.json",
    "website/package-lock.json",
    "desktop-app/package-lock.json",
    "website/pnpm-lock.yaml",
    // Local runtime and virtual env artifacts.
    ".browser-use-runtime/**",
    ".codex-chrome-profile-home/**",
    ".codex-profile-home/**",
    "venv/**",
    "**/venv/**",
    "**/.venv/**",
    "desktop-app/venv/**",
    "scripts/**",
    "cinematic-hero/**",
    // Auto-generated build outputs and test caches.
    "coverage/**",
    "dist/**",
    "desktop-app/dist/**",
    "desktop-release/**",
    "desktop-app/.generated/**",
    "release/**",
    // Nested agent checkouts are separate worktrees, not source files in this
    // repository. Linting their copied trees makes the root gate depend on
    // unrelated in-progress work.
    ".claude/worktrees/**",
    // Documentation and media.
    "**/*.md",
    "**/*.svg",
    "**/*.png",
    "**/*.ico",
  ]),
]);

export default eslintConfig;
