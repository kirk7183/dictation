// Static-only loopback server. No recording or transcript endpoints.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const host = '127.0.0.1', port = 8735, origin = 'http://' + host + ':' + port;
const types = {html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript; charset=utf-8', wav: 'audio/wav', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json', onnx: 'application/octet-stream', gz: 'application/gzip', bin: 'application/octet-stream'};
const assets = new Set(['index.html','style.css','app.js','engine.js','vosk.js','model.tar.gz','sample.wav','finance.wav','main.js','base.en.bin','review.js','cpu.js','gpu.js','transformers.min.js','ort-wasm-simd-threaded.jsep.wasm','ort-wasm-simd-threaded.jsep.mjs']);
for(const name of ['config.json','generation_config.json','preprocessor_config.json','tokenizer.json','tokenizer_config.json','onnx/encoder_model.onnx','onnx/decoder_model_merged.onnx','onnx/decoder_model_merged_quantized.onnx','onnx/encoder_model_fp16.onnx','onnx/decoder_model_merged_fp16.onnx']) {
  assets.add('models/onnx-community/whisper-base.en/'+name);
}
const launch = () => {
  if (process.argv.includes('--open')) spawn('rundll32.exe', ['url.dll,FileProtocolHandler', origin + '/'], { windowsHide: true, stdio: 'ignore' }).unref();
};
const server = http.createServer((req,res) => {
  const name = req.url === '/' ? 'index.html' : req.url.slice(1);
  if (req.headers.host !== host + ':' + port || !['GET','HEAD'].includes(req.method) || !assets.has(name)) {
    res.writeHead(404); return res.end();
  }
  const file = path.join(__dirname, name);
  fs.stat(file, (err, stat) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, {
      'Content-Type': types[name.split('.').pop()], 'Content-Length': stat.size,
      'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp','Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'Cache-Control': 'no-store', 'X-Advisor-Dictation': 'local-prototype-v4'
    });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
});
server.on('error', async err => {
  if (err.code === 'EADDRINUSE') {
    const check = await fetch(origin, { method:'HEAD', redirect:'error' }).catch(() => null);
    if (check?.headers.get('x-advisor-dictation') === 'local-prototype-v4') return launch();
  }
  console.error('Unable to serve the prototype.', err.message);
  process.exitCode = 1;
});
server.listen(port,host, () => {
  console.log('Advisor Dictation V4 is ready at ' + origin + '/   Press Ctrl+C to stop.');
  if (process.argv.includes('--temporary')) setTimeout(() => server.close(), 4 * 60 * 60 * 1000).unref();
  launch();
});
