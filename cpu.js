// whisper.cpp's embedded Emscripten runtime spawns pthreads from this same URL.
if (self.name === 'em-pthread') {
  importScripts('./main.js');
} else {
  let parts = [];
  let ready;
  const initialized = new Promise(resolve => { ready = resolve; });
  const fail = () => postMessage({ error: 'Could not process audio locally. Check the model files and try again.' });
  function line(value) {
    const msg = String(value).trim();
    const segment = msg.match(/^\[[\d:.,]+\s*-->\s*[\d:.,]+\]\s*(.*)$/);
    if (segment && segment[1] && !/^(?:\[[^\]]+\]|\([^)]+\)|♪+)$/.test(segment[1])) parts.push(segment[1]);
    if (/whisper_print_timings:.*total time\s*=/.test(msg)) {
      postMessage({ text: parts.join(' ').trim() });
    }
  }
  self.Module = { print: line, printErr: line, onAbort: fail, onRuntimeInitialized: ready };
  async function loadModel() {
    const response = await fetch('./base.en.bin');
    if (!response.ok) throw Error('Model unavailable');
    const model = new Uint8Array(await response.arrayBuffer());
    if (model.length !== 59721011) throw Error('Incomplete model');
    await initialized;
    Module.FS_createDataFile('/', 'whisper.bin', model, true, false);
    const handle = Module.init('whisper.bin');
    if (!handle) throw Error('Model failed');
    return handle;
  }
  let cached;
  self.onmessage = async ({data: audio}) => {
    try {
      const handle = await (cached ??= loadModel());
      if (!audio) { postMessage({ready:true}); return; }
      parts = [];
      postMessage({ progress: 'Transcribing in English on this device…' });
      const threads = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
      if (Module.full_default(handle, audio, 'en', threads, false) !== 0) fail();
    } catch { fail(); }
  };
  importScripts('./main.js');
}


