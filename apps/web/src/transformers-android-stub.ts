/** Android APK build stub: native Android uses Sherpa-ONNX JNI instead of browser WASM. */
export const env: Record<string, any> = {};
export async function pipeline(): Promise<never> {
  throw new Error('安卓手机版请使用「手机本地离线模型（Sherpa-ONNX）」或「自定义 API」进行语音转文字。');
}
