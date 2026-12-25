import { defineConfig, globalIgnores } from "eslint/config";
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["dist/", "coverage/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["**/*.{ts,cts,mts}"],
    rules: {
      "arrow-spacing": "error",
      "block-spacing": "error",
      "keyword-spacing": "error",
      "padding-line-between-statements": [
        "error",
        { blankLine: "always", prev: "*", next: "function" },
        { blankLine: "always", prev: "function", next: "*" },
      ],
      "sort-imports": "error",
      "space-before-blocks": "error",
      "space-before-function-paren": ["error", {
        anonymous: "always",
        asyncArrow: "always",
        named: "never",
      }],
    },
  },
);
