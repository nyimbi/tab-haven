'use strict';

const js = require('@eslint/js');
const globals = require('globals');

// The extension is classic scripts sharing one global scope, so no-undef cannot know which
// file defines what. The rest of the recommended correctness rules still apply.
module.exports = [
  { ignores: ['dist/**', 'node_modules/**', 'docs/**', 'store/**', 'sources/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        ...globals.webextensions,
        ...globals.serviceworker,
        ...globals.node
      }
    },
    rules: {
      'no-undef': 'off',
      // These are called from sibling scripts; each file cannot see the others' use.
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none',
        varsIgnorePattern: '^(_|FEATURES|setTabColor|tabExtras|groupByDate|logAction|reopenRows|syncSoon|keepCopies|saveHighlight|shareGroup|archiveAndNext|mirrorRemove|newSubgroup)$' }],
      'no-empty': ['error', { allowEmptyCatch: true }]
    }
  },
  {
    // Markdown conversion keeps placeholders as NUL characters on purpose.
    files: ['page-markdown.js'],
    rules: { 'no-control-regex': 'off' }
  }
];
