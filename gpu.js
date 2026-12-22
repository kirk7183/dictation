// WebGPU inference stays in this worker. All URLs are same-origin and local.
let recognizer;
async function init() {
  const adapter = await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});
  if (!adapter || adapter.info?.isFallbackAdapter) throw Error('WebGPU unavailable');
  const {env, pipeline} = await import('./transformers.min.js');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = new URL('./models/', self.location.href).href;
  env.useBrowserCache = false;
  env.backends.onnx.wasm.wasmPaths = new URL('./', self.location.href).href;
  env.backends.onnx.wasm.numThreads = 1;
  recognizer = await pipeline('automatic-speech-recognition','onnx-community/whisper-base.en',{
    device:{encoder_model:'webgpu', decoder_model_merged:'wasm'}, dtype:{encoder_model:'fp32', decoder_model_merged:'q8'}, local_files_only:true, session_options:{logSeverityLevel:3}
  });
  await recognizer(new Float32Array(16000),{max_new_tokens:2});
  postMessage({ready:true});
}
const ready = init();
const fail = e => postMessage({error:String(e?.message || e).slice(0,380)});
ready.catch(fail);
self.onmessage = async ({data}) => {
  try {
    await ready;
    const opts = data.length>480000 ? {chunk_length_s: 28, stride_length_s: 4} : {};
    const result = await recognizer(data,opts);
    postMessage({text:result.text.trim()});
  } catch(e) {fail(e)}
};
