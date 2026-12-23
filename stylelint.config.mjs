/** @type {import('stylelint').Config} */
export default {
  plugins: ['./scripts/stylelint-dsh-plugin.mjs'],
  ignoreFiles: [
    'dist/**',
    'dist-legacy/**',
    'android/**',
    'harness-web/**',
    'output/**',
    'artifacts/**',
    'node_modules/**',
  ],
  rules: {
    'block-no-empty': true,
    'color-no-invalid-hex': true,
    'declaration-block-no-duplicate-properties': [
      true,
      { ignore: ['consecutive-duplicates-with-different-syntaxes'] },
    ],
    'function-calc-no-unspaced-operator': true,
    'keyframe-block-no-duplicate-selectors': true,
    'no-invalid-double-slash-comments': true,
    'no-invalid-position-at-import-rule': true,
    'property-no-unknown': true,
    'unit-no-unknown': true,
    'dsh/on-blue-fallback': true,
    'dsh/color-mix-supports': true,
  },
}
