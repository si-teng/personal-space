/**
 * 第三方模块的类型补充。
 * file-saver 没有随包提供类型声明，也没有安装 @types/file-saver，
 * 缺失声明会让 `tsc --noEmit` 直接报错，掩盖真正的类型问题。
 */
declare module 'file-saver';
