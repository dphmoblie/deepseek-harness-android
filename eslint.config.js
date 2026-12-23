import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'dist',
      'packages/**', // 独立包的 lib/src 由其自身 tsconfig/typecheck 覆盖
      'android/app/src/main/assets/public',
      'android/**/build',
      // 运行时 profile 构建产出的 vendored 依赖补丁副本：已被 .gitignore 忽略，
      // 不是本仓库源码。它们不在任一 tsconfig 的 project 内，lint 会退化成
      // 354 条 "file was not found in any of the provided project(s)" 解析错误，
      // 进而让 CI 的 Lint 步骤失败 —— 故在此显式排除。
      'scripts/runtime-profile/.patch-source',
      'scripts/runtime-profile/.pnpm-pi-ai-patch',
      // 本地排查与素材生成的临时产物目录：已被 .gitignore 忽略，不是本仓库源码。
      // 其中的解包依赖同样不在任何 tsconfig 的 project 内，会让本地 lint 直接报错。
      'output',
      '.tools', // 本机测试工具及其依赖，不属于应用源码。
      '*.config.js',
      '*.config.d.ts',
      '*.tsbuildinfo',
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked, jsxA11y.flatConfigs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
      parserOptions: {
        project: ['./tsconfig.app.json', './tsconfig.node.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      // 外壳大量复用 `<label><span><strong>{t(...)}</strong></span><input /></label>` 包裹写法；
      // 保留控件关联检查，允许嵌套关联（either），避免对无 htmlFor 的包裹型开关误报。
      'jsx-a11y/label-has-associated-control': ['error', { assert: 'either', depth: 4 }],
      // 弹窗/表单上的 Escape 与回车拦截是正当键盘交互，不按「误把非交互元素当按钮」报。
      'jsx-a11y/no-noninteractive-element-interactions': [
        'error',
        { handlers: ['onClick', 'onMouseDown', 'onMouseUp'] },
      ],
      // 重命名输入框与危险确认取消按钮按移动端体验主动聚焦。
      'jsx-a11y/no-autofocus': 'off',
    },
  },
)
