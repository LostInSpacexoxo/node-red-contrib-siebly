import tseslint from "typescript-eslint";
import js from "@eslint/js";
export default [
  js.configs.recommended,
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ["**/*.ts"],
  })),
  {
    files: ["**/*.cjs"],
    languageOptions: {
      globals: {
        module: "readonly",
        require: "readonly",
        process: "readonly",
        console: "readonly",
        global: "readonly",
        Response: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        setImmediate: "readonly",
        __dirname: "readonly",
        Buffer: "readonly",
      },
    },
  },
];
