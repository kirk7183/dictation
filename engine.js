import './vosk.js';
import {prepareReview, secondPass} from './review.js';

const RATE = 16000;
let model, loading, primed;
const modelURL = new URL('./model.tar.gz', import.meta.url).href;

// Decode silence before enabling Record. This initialises the recognizer
// without touching the microphone or introducing vocabulary into the note.
function prime(instance) {
  const rec = new instance.KaldiRecognizer(RATE);
  return new Promise((resolve, reject) => {
    rec.addEventListener('error', reject, {once:true});
    rec.addEventListener('partialresult', () => resolve(rec), {once:true});
    rec.acceptWaveformFloat(new Float32Array(12800), RATE);
  });
}

export function prepare() {
  if (loading) return loading;
  prepareReview();
  loading = new Promise((resolve, reject) => {
    const instance = new Vosk.Model(modelURL, -1);
    let done = false;
    const fail = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      instance.worker.terminate();
      reject(new Error('Local English model could not load.'));
    };
    const timer = setTimeout(fail, 75000);
    instance.on('load', async ({result}) => {
      if (!result) return fail();
      try {
        const ready = await prime(instance);
        if (done) return;
        done = true;
        clearTimeout(timer);
        primed = ready;
        model = instance;
        resolve();
      } catch { fail(); }
    });
    instance.on('error', fail);
    instance.worker.addEventListener('error', fail, {once:true});
  }).catch(error => { loading = undefined; throw error; });
  return loading;
}

function sentence(text) {
  return text.trim().replace(/^./, c => c.toUpperCase()).replace(/\bi\b/g, 'I')
    .replace(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g, s=>s[0].toUpperCase()+s.slice(1));
}

export function createSession(onText,onError) {
  if (!model?.ready) throw new Error('Model not ready.');
  const recognizer = primed || new model.KaldiRecognizer(RATE);
  primed = null;
  const review = secondPass(), committed = [];
  let pending = 0, stopped = false, closed = false;
  let complete, reject, watchdog, previous = '';
  function cleanup() {
    if (closed) return;
    closed=true;
    clearTimeout(watchdog);
    recognizer.remove();
    prime(model).then(r => { if (!primed) primed=r; else r.remove(); }).catch(()=>{});
  }
  function fail() {
    if (closed) return;
    cleanup();
    review.cancel();
    const error = new Error('Local recognition failed.');
    if (reject) reject(error);
    else onError(error);
  }
  function update({result}, endpoint) {
    if (closed) return;
    // Vosk returns exactly one response per audio chunk before the final event.
    const final = stopped && pending === 0 && endpoint;
    if (!final) pending--;
    const phrase = sentence(result.text ?? result.partial ?? '');
    if (endpoint && phrase) committed.push(phrase + (/[.!?]$/.test(phrase) ? '' : '.'));
    const text = [...committed, ...(endpoint || !phrase ? [] : [phrase])].join(' ');
    if (text !== previous) {
      previous = text;
      onText(text);
      if (text) review.warm();
    }
    if (final) { cleanup(); complete(text); }
  }
  recognizer.on('partialresult', message => update(message, false));
  recognizer.on('result', message => update(message, true));
  recognizer.on('error', fail);
  return {
    push(samples) {
      if (stopped || closed || !samples.length) return;
      pending++;
      recognizer.acceptWaveformFloat(samples, RATE);
      review.push(samples);
    },
    finish() {
      if (closed || stopped) return Promise.resolve(previous);
      stopped=true;
      return new Promise((yes,no) => {
        complete=yes;
        reject=no;
        watchdog=setTimeout(fail, 30000);
        recognizer.retrieveFinalResult();
      });
    },
    review: () => review.finish(),
    cancel() { cleanup(); review.cancel(); complete?.(previous); }
  };
}

