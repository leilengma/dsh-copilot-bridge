import tseslint from 'typescript-eslint';

// Mechanical subset of https://google.github.io/styleguide/tsguide.html.
// Prettier handles layout; keep this list aligned with README.md.
export default [
  {ignores: ['lib/**', 'dist/**']},
  {
    files: ['{src,tests}/**/*.{ts,tsx}', 'tsdown.config.ts'],
    languageOptions: {parser: tseslint.parser},
    plugins: {'@typescript-eslint': tseslint.plugin},
    rules: {
      curly: ['error', 'all'],
      'prefer-const': 'error',
      'no-var': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
];
