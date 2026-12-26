import typescriptPlugin from '@typescript-eslint/eslint-plugin';

const typescriptConfigs = typescriptPlugin.configs['flat/recommended'];

export default [
  {
    ignores: ['coverage/**', 'dist/**', 'node_modules/**'],
    linterOptions: {
      reportUnusedDisableDirectives: 'off'
    }
  },
  ...typescriptConfigs.map((config) => ({
    ...config,
    files: ['src/**/*.ts']
  })),
  {
    files: ['src/**/*.ts'],
    rules: {
      // The server codebase uses `any` broadly; do not turn this config rollout into a mass rewrite.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          caughtErrors: 'none',
          destructuredArrayIgnorePattern: '^_',
          varsIgnorePattern: '^_'
        }
      ]
    }
  }
];
