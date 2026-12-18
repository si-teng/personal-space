/**
 * 第三方模块的类型补充。
 * file-saver 没有随包提供类型声明，也没有安装 @types/file-saver，
 * 缺失声明会让 `tsc --noEmit` 直接报错，掩盖真正的类型问题。
 */
declare module 'file-saver';

/** libheif 的 Emscripten 胶水层：传入 wasm 二进制后返回解码模块 */
declare module 'libheif-js/libheif-wasm/libheif.js' {
  const factory: (options: { wasmBinary: ArrayBuffer }) => Promise<unknown>;
  export default factory;
}

/** webpack 的 asset/resource 处理后的 .wasm 会导出为可 fetch 的 URL */
declare module '*.wasm' {
  const url: string;
  export default url;
}
