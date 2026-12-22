import { prepare, createSession } from './engine.js';

const SAMPLE_RATE = 16000;
const MAX_SAMPLES = 120 * SAMPLE_RATE;
const SAMPLE_INTERVAL = 40;
const SAMPLE_CHUNK = SAMPLE_RATE * SAMPLE_INTERVAL / 1000;
const AudioContext = window.AudioContext || window.webkitAudioContext;
const OfflineAudioContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;

const recorder = document.querySelector('.recorder');
const stateLabel = document.querySelector('#recording-state');
const status = document.querySelector('#status-message');
const reviewEngine = document.querySelector('#review-engine');
const timer = document.querySelector('#timer');
const meter = document.querySelector('#input-level');
const record = document.querySelector('#record-button');
const pause = document.querySelector('#pause-button');
const stop = document.querySelector('#stop-button');
const sample = document.querySelector('#sample-button');
const financeSample = document.querySelector('#finance-sample-button');
const retry = document.querySelector('#retry-button');
const transcript = document.querySelector('#transcript');
const copy = document.querySelector('#copy-button');
const clear = document.querySelector('#clear-button');
const wordCount = document.querySelector('#word-count');
const notesMode = document.querySelector('#notes-mode');
const reviewPanel = document.querySelector('#review-panel');
const reviewStatus = document.querySelector('#review-status');
const reviewText = document.querySelector('#review-text');
const reviewActions = document.querySelector('#review-actions');
const useSuggestion = document.querySelector('#review-use-button');
const dismissReview = document.querySelector('#review-dismiss-button');
const reviewPrompt = 'Check names and numbers against your original notes before applying.';
const editedReviewPrompt = 'You edited the transcript. Compare names and numbers in the suggestion with your notes.';

const labels = {
  loading: 'Loading model',
  unavailable: 'Model unavailable',
  ready: 'Ready',
  opening: 'Requesting mic',
  loadingSample: 'Opening sample',
  recording: 'Recording',
  paused: 'Paused',
  sample: 'Sample running',
  finishing: 'Finishing',
  error: 'Needs attention'
};
const readyMessage = 'Record in English.';
const listeningMessage = 'Listening. Your words will appear in the transcript as you speak.';
const interruptedMessage = 'Live transcription was interrupted. You can edit the text shown or try again.';

let state = 'loading';
let active;
let pendingReview;
let restoreRecorderFocus = false;

function setState(next, message) {
  const previousFocus = document.activeElement;
  if ([record, pause, stop, sample, financeSample, retry].includes(previousFocus)) {
    restoreRecorderFocus = true;
  } else if (previousFocus !== document.body) {
    restoreRecorderFocus = false;
  }

  state = next;
  recorder.dataset.state = next;
  stateLabel.lastChild.textContent = ' ' + labels[next];
  status.textContent = message;

  const available = next === 'ready' || next === 'error';
  const capturingMic = next === 'recording' || next === 'paused';
  const canStop = capturingMic || next === 'loadingSample' || next === 'sample';
  record.hidden = canStop || next === 'unavailable';
  record.disabled = !available;
  sample.disabled = !available;
  financeSample.disabled = !available;
  retry.hidden = next !== 'unavailable';
  pause.hidden = !capturingMic;
  pause.textContent = next === 'paused' ? 'Resume' : 'Pause';
  stop.hidden = !canStop;
  transcript.readOnly = capturingMic || next === 'sample' || next === 'finishing';
  notesMode.textContent = transcript.readOnly ? 'Live transcript' : 'Editable notes';
  updateNotes();

  if (restoreRecorderFocus && (previousFocus.hidden || previousFocus.disabled || previousFocus === document.body)) {
    if (available) record.focus();
    else if (canStop) stop.focus();
    else if (next === 'unavailable') retry.focus();
  }
}

function updateNotes() {
  const text = transcript.value.trim();
  const count = text ? text.split(/\s+/).length : 0;
  wordCount.textContent = count + (count === 1 ? ' word' : ' words');
  copy.disabled = !count;
  clear.disabled = (!transcript.value && !pendingReview) || transcript.readOnly;
}

function updateTime(samples) {
  const seconds = Math.floor(samples / SAMPLE_RATE);
  const minutesPart = String(Math.floor(seconds / 60)).padStart(2, '0');
  const secondsPart = String(seconds % 60).padStart(2, '0');
  const time = minutesPart + ':' + secondsPart;
  if (timer.textContent !== time) timer.textContent = time;
}

function combineNotes(notes, text) {
  const spoken = text.trim();
  let separator = '';
  if (spoken && notes.trim() && !/\n[ \t]*\n[ \t]*$/.test(notes)) {
    separator = notes.endsWith('\n') ? '\n' : '\n\n';
  }
  return notes + separator + spoken;
}

function writeSessionText(run, text) {
  if (active !== run) return;
  const combined = combineNotes(run.notes, text);
  if (transcript.value === combined) return;
  transcript.value = combined;
  transcript.scrollTop = transcript.scrollHeight;
  updateNotes();
}

function setReviewState(next, message, suggestion = '') {
  reviewPanel.hidden = false;
  reviewPanel.dataset.state = next;
  const elapsed = pendingReview.elapsed;
  reviewStatus.textContent = elapsed ? message + ' Second pass ready in ' + elapsed + ' s.' : message;
  reviewText.textContent = suggestion;
  reviewText.hidden = !suggestion;
  reviewActions.hidden = next !== 'ready';
  useSuggestion.disabled = next !== 'ready' || pendingReview.edited;
  dismissReview.textContent = next === 'running' ? 'Cancel' : 'Dismiss';
}

function closeReview() {
  const review = pendingReview;
  if (!review) return;
  pendingReview = undefined;
  review.run.engine.cancel();
  reviewPanel.hidden = true;
  delete reviewPanel.dataset.state;
  reviewText.textContent = '';
  reviewStatus.textContent = '';
  updateNotes();
}

async function startReview(run, firstPass) {
  const review = { run, original: transcript.value, edited: false, suggestion: '' };
  pendingReview = review;
  setReviewState('running', 'Whisper is checking this recording. You can edit your transcript now.');
  updateNotes();
  try {
    const suggestion = (await run.engine.review()).trim();
    if (pendingReview !== review) return;
    if (!suggestion) {
      setReviewState('empty', 'Whisper did not return a suggestion.');
    } else {
      review.elapsed = ((performance.now() - run.stoppedAt) / 1000).toFixed(1);
      if (suggestion === firstPass.trim()) {
        setReviewState('empty', 'Whisper returned the same wording.');
      } else {
        review.suggestion = suggestion;
        setReviewState('ready', review.edited ? editedReviewPrompt : reviewPrompt, suggestion);
      }
    }
  } catch {
    if (pendingReview === review) setReviewState('error', 'The second pass could not finish. Your transcript is available to edit or copy.');
  }
}

function disposeAudio(run) {
  clearInterval(run.sampleTimer);
  run.abort?.abort();
  if (run.processor) {
    run.processor.onaudioprocess = null;
    run.processor.disconnect();
  }
  run.source?.disconnect();
  run.stream?.getTracks().forEach(track => track.stop());
  if (run.context && run.context.state !== 'closed') run.context.close().catch(() => {});
  meter.value = 0;
}

function fail(run, message) {
  if (active !== run) return;
  active = undefined;
  disposeAudio(run);
  run.engine?.cancel();
  setState('error', message);
}

function begin(run) {
  run.notes = transcript.value;
  run.engine = createSession(
    text => writeSessionText(run, text),
    () => fail(run, interruptedMessage)
  );
  if (active !== run) run.engine.cancel();
}

async function finish(run, completionMessage) {
  if (active !== run || state === 'finishing') return;
  run.stoppedAt = performance.now();
  disposeAudio(run);
  if (!run.engine) {
    active = undefined;
    setState('ready', readyMessage);
    return;
  }

  setState('finishing', 'Finishing the last words…');
  try {
    const text = await run.engine.finish();
    if (active !== run) return;
    writeSessionText(run, text);
    active = undefined;
    let message = completionMessage;
    if (!run.samples) {
      message = 'No audio was captured. You can try again or type in the transcript.';
    } else if (!text.trim()) {
      message = 'The live pass found no speech. You can type in the transcript or check the second pass.';
    }
    setState('ready', message);
    if (run.samples) void startReview(run, text);
  } catch {
    fail(run, 'The last words could not be finished. You can edit the text shown.');
  }
}

function feed(run, samples) {
  if (!samples.length) return;
  try {
    const block = samples.subarray(0, MAX_SAMPLES - run.samples);
    run.engine.push(block);
    if (active !== run) return;
    run.samples += block.length;
    updateTime(run.samples);
    let sumSquares = 0;
    for (const value of block) sumSquares += value * value;
    meter.value = Math.min(1, Math.sqrt(sumSquares / block.length) * 4);
    if (run.samples === MAX_SAMPLES) void finish(run, 'Two-minute limit reached. You can edit or copy your notes.');
  } catch {
    fail(run, interruptedMessage);
  }
}

function microphoneMessage(error) {
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access was blocked. Allow access in your browser.';
    case 'NotFoundError':
      return 'No microphone found. Connect a microphone.';
    default:
      return 'Could not start the microphone. Check your input device.';
  }
}

async function startMicrophone() {
  closeReview();
  if (!AudioContext || !navigator.mediaDevices?.getUserMedia) {
    setState('error', 'Microphone capture is unavailable in this browser.');
    return;
  }

  const run = { samples: 0 };
  active = run;
  updateTime(0);
  setState('opening', 'Allow microphone access when your browser asks.');
  try {
    run.context = new AudioContext({ sampleRate: SAMPLE_RATE });
    const resume = run.context.resume().then(() => true, () => false);
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    if (active !== run) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    run.stream = stream;
    if (!(await resume) || run.context.sampleRate !== SAMPLE_RATE) throw new Error('Audio context unavailable');
    if (active !== run) return;
    run.source = run.context.createMediaStreamSource(stream);
    run.processor = run.context.createScriptProcessor(512, 1, 1);
  } catch (error) {
    fail(run, microphoneMessage(error));
    return;
  }

  try {
    begin(run);
    if (active !== run) return;
    run.processor.onaudioprocess = event => {
      if (active === run && state === 'recording') feed(run, event.inputBuffer.getChannelData(0));
    };
    run.source.connect(run.processor);
    run.processor.connect(run.context.destination);
    streamTrackEnd(run);
    setState('recording', listeningMessage);
  } catch {
    fail(run, interruptedMessage);
  }
}

function streamTrackEnd(run) {
  for (const track of run.stream.getAudioTracks()) {
    track.addEventListener('ended', () => {
      if (active === run) void finish(run, 'The microphone disconnected. Your transcript is ready to edit.');
    }, { once: true });
  }
}

async function startSample(path) {
  closeReview();
  const run = { samples: 0, abort: new AbortController() };
  active = run;
  updateTime(0);
  setState('loadingSample', 'Opening the local sample…');
  try {
    const response = await fetch(path, { signal: run.abort.signal });
    if (!response.ok) throw new Error('Sample unavailable');
    const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
    if (active !== run) return;
    const mono = buffer.getChannelData(0).slice();
    for (let channel = 1; channel < buffer.numberOfChannels; channel++) {
      const source = buffer.getChannelData(channel);
      for (let index = 0; index < mono.length; index++) mono[index] += source[index];
    }
    if (buffer.numberOfChannels > 1) {
      for (let index = 0; index < mono.length; index++) mono[index] /= buffer.numberOfChannels;
    }

    begin(run);
    if (active !== run) return;
    setState('sample', 'Transcribing the sample at speaking speed. Playback is muted.');
    run.sampleTimer = setInterval(() => {
      if (active !== run || state !== 'sample') return;
      feed(run, mono.subarray(run.samples, run.samples + SAMPLE_CHUNK));
      if (run.samples === mono.length) void finish(run, 'Sample complete. You can edit or copy the transcript.');
    }, SAMPLE_INTERVAL);
  } catch {
    fail(run, 'The local sample could not be transcribed. Try again or record with your microphone.');
  }
}

async function loadModel() {
  setState('loading', 'Preparing the local speech model…');
  try {
    await prepare();
    setState('ready', readyMessage);
  } catch {
    setState('unavailable', 'The local speech model could not load. Use Retry loading to try again.');
  }
}

record.addEventListener('click', startMicrophone);
window.addEventListener('review-engine', ({ detail }) => {
  if (!detail || !['loading', 'gpu', 'cpu'].includes(detail.mode) || typeof detail.label !== 'string') return;
  reviewEngine.dataset.mode = detail.mode;
  reviewEngine.textContent = detail.label;
});
sample.addEventListener('click', () => void startSample('./sample.wav'));
financeSample.addEventListener('click', () => void startSample('./finance.wav'));
retry.addEventListener('click', loadModel);
stop.addEventListener('click', () => {
  if (active) void finish(active, 'Transcript ready to edit or copy.');
});
pause.addEventListener('click', () => {
  if (state === 'recording') {
    meter.value = 0;
    setState('paused', 'Paused. Resume when you are ready to continue.');
  } else if (state === 'paused') {
    setState('recording', listeningMessage);
  }
});
transcript.addEventListener('input', () => {
  if (pendingReview && !pendingReview.edited) {
    pendingReview.edited = true;
    if (reviewPanel.dataset.state === 'ready') {
      setReviewState('ready', editedReviewPrompt, pendingReview.suggestion);
    }
  }
  updateNotes();
});
useSuggestion.addEventListener('click', () => {
  const review = pendingReview;
  if (!review?.suggestion || review.edited || transcript.value !== review.original) return;
  transcript.value = combineNotes(review.run.notes, review.suggestion);
  closeReview();
  transcript.focus();
  status.textContent = 'Suggestion applied.';
});
dismissReview.addEventListener('click', () => {
  closeReview();
  transcript.focus();
});
clear.addEventListener('click', () => {
  if (!window.confirm('Clear the entire transcript and dismiss any pending review?')) return;
  closeReview();
  transcript.value = '';
  updateNotes();
  transcript.focus();
});
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(transcript.value);
    status.textContent = 'Transcript copied.';
  } catch {
    transcript.focus();
    transcript.select();
    status.textContent = 'Copy is unavailable. Use your keyboard shortcut to copy the selected text.';
  }
});
window.addEventListener('pagehide', () => {
  closeReview();
  const run = active;
  if (!run) return;
  active = undefined;
  disposeAudio(run);
  run.engine?.cancel();
  setState('ready', readyMessage);
});

void loadModel();

for (const [button, file] of [[sample, 'sample.wav'], [financeSample, 'finance.wav']]) {
  fetch(file, {method: 'HEAD'}).then(response => { button.hidden = !response.ok; }).catch(() => {});
}
