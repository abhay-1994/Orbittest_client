import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import prettier from "eslint-config-prettier";
import globals from "globals";

export default tseslint.config(
  {
    // Generated / vendored / non-source paths are never linted.
    ignores: ["dist/**", "node_modules/**", "scripts/deck/**", "coverage/**"]
  },
  // React renderer (browser globals).
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.browser }
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      // The React-Compiler "purity" rules (new in the hooks plugin) flag patterns
      // that run correctly today. Keep them visible as warnings rather than CI-blocking
      // errors so existing behavior is untouched while still surfacing the suggestion.
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/set-state-in-effect": "warn",
      // Allow intentionally-unused args/vars prefixed with underscore.
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }]
    }
  },
  // Electron main/preload + Node scripts (CommonJS, Node globals).
  {
    files: ["electron/**/*.cjs", "scripts/**/*.cjs"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: { ...globals.node }
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }]
    }
  },
  // Config files (Node/ESM).
  {
    files: ["*.config.{js,ts}"],
    languageOptions: { globals: { ...globals.node } }
  },
  // Disable stylistic rules that Prettier owns.
  prettier
);
