// Single active inference. Completed sessions are reused, never their audio.
let worker, device, ready, active, timer;
const waiting = [];
function status(mode,label) {
  window.dispatchEvent(new CustomEvent('review-engine',{detail:{mode,label}}));
}
function release() {
  clearTimeout(timer);
  worker?.terminate();
  worker = null;
  ready = false;
}
function failed() {
  release();
  if (device === 'gpu') {
    if (active) waiting.unshift(active);
    active = null;
    setup('cpu');
    return;
  }
  status('cpu','Review unavailable');
  for (const job of [active,...waiting]) job?.reject(new Error('Whisper unavailable'));
  waiting.length = 0;
  active = null;
}
function start() {
  if (active || !ready || !waiting.length) return;
  active = waiting.shift();
  timer = setTimeout(failed, device==='gpu' ? 75000 : 240000);
  // Keep the original in memory only until completion, in case a GPU failure
  // requires retrying this same segment on the CPU.
  worker.postMessage(active.samples);
}
function setup(mode) {
  if (worker) return;
  device = mode;
  status('loading',mode==='gpu' ? 'Preparing WebGPU…' : 'Preparing CPU fallback…');
  try {
    const current = mode==='gpu' ? new Worker('./gpu.js',{type:'module'}) : new Worker('./cpu.js');
    worker=current;
    current.onerror = e => {
      e.preventDefault();
      if (worker === current) failed();
    };
    current.onmessage = ({data}) => {
      if (worker!==current || data.progress) return;
      if (data.error) return failed();
      if (data.ready) {
        clearTimeout(timer);
        ready = true;
        status(mode, mode==='gpu' ? 'WebGPU + CPU ready' : 'CPU fallback ready');
      } else if (active) {
        clearTimeout(timer);
        const completed=active;
        active=null;
        completed.resolve(data.text || '');
      }
      start();
    };
    timer=setTimeout(failed,90000);
    if (mode==='cpu') current.postMessage(null);
  } catch { failed(); }
}
export function prepareReview() {
  if (!worker) setup(device || (navigator.gpu ? 'gpu':'cpu'));
}

export function secondPass() {
  const owner = {};
  const tasks = [];
  let cancelled=false, ended=false;
  let pending=[], length=0, silence=0, speech=0;
  const RATE=16000;
  function flush() {
    if (speech>=RATE*0.15) {
      const samples=new Float32Array(length);
      let offset=0;
      for (const chunk of pending) {samples.set(chunk,offset);offset+=chunk.length;}
      const task=new Promise((resolve,reject)=>{
        waiting.push({owner,samples,resolve,reject});
        prepareReview();
        start();
      });
      // The session may still be recording when the worker fails.
      task.catch(()=>{});
      tasks.push(task);
    }
    pending=[];
    length=silence=speech=0;
  }
  return {
    warm:prepareReview,
    push(block) {
      if (cancelled || ended) return;
      pending.push(block.slice());
      length+=block.length;
      let energy=0;
      for (const x of block) energy+=x*x;
      if (energy>block.length*0.000004) {silence=0;speech+=block.length;}
      else silence+=block.length;
      // Avoid cutting a word. Use longer segments on the slower CPU path.
      if (length>=(device==='gpu'?7:18)*RATE && silence>=0.72*RATE) flush();
    },
    async finish() {
      if (cancelled) return '';
      if (!ended) { ended=true;flush(); }
      const parts=await Promise.all(tasks);
      return parts.filter(Boolean).join(' ');
    },
    cancel() {
      if (cancelled) return;
      cancelled=true;
      pending=[];
      for(let i=waiting.length-1;i>=0;i--) {
        if (waiting[i].owner===owner) waiting.splice(i,1)[0].resolve('');
      }
      if (active?.owner===owner) {
        active.resolve('');
        active=null;
        release();
        prepareReview();
      }
    }
  };
}
window.addEventListener('pagehide',release);
window.addEventListener('pageshow',e=>{if(e.persisted)prepareReview();});
