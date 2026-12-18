// 静态图片资源的模块声明。
// tsconfig.app.json 的 types 未引入 vite/client，这里按需声明最小集合，
// 避免引入整套 Vite 类型影响既有类型检查。
declare module '*.png' {
  const source: string
  export default source
}

declare module '*.webp' {
  const source: string
  export default source
}

declare module '*.jpg' {
  const source: string
  export default source
}

declare module '*.jpeg' {
  const source: string
  export default source
}

interface ImportMeta {
  readonly env: { readonly PROD: boolean, readonly LEGACY_SHELL?: boolean }
  glob<T = unknown>(
    pattern: string | readonly string[],
    options: { eager: true; import: 'default' },
  ): Partial<Record<string, T>>
}
