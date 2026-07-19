// ─── Sound → Math ────────────────────────────────────────────────
// Turns audio into a Fourier-style formula and renders it as a
// glowing "If Math Functions had a Sound" poster.

const TAU = Math.PI * 2;
const canvas = document.getElementById('poster');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;

const els = {
  file: document.getElementById('fileInput'),
  upload: document.getElementById('uploadBtn'),
  record: document.getElementById('recordBtn'),
  demoChord: document.getElementById('demoChordBtn'),
  demoMelody: document.getElementById('demoMelodyBtn'),
  mode: document.getElementById('modeSel'),
  color: document.getElementById('colorSel'),
  partials: document.getElementById('partialsSlider'),
  partialsVal: document.getElementById('partialsVal'),
  label: document.getElementById('labelInput'),
  play: document.getElementById('playBtn'),
  download: document.getElementById('downloadBtn'),
  status: document.getElementById('status'),
};

const state = {
  buffer: null,        // AudioBuffer
  sourceName: '',
  count: 0,            // poster number
  wave: null,          // waveform analysis {terms, peaks, f0}
  melody: null,        // melody analysis {frames, hopTime}
};

let audioCtx = null;
function getCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function setStatus(msg) { els.status.textContent = msg; }

// ─── FFT (radix-2, in place) ─────────────────────────────────────
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j |= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -TAU / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curR = 1, curI = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j, b = i + j + half;
        const vR = re[b] * curR - im[b] * curI;
        const vI = re[b] * curI + im[b] * curR;
        re[b] = re[a] - vR; im[b] = im[a] - vI;
        re[a] += vR; im[a] += vI;
        const nR = curR * wr - curI * wi;
        curI = curR * wi + curI * wr; curR = nR;
      }
    }
  }
}

// ─── Waveform → formula ──────────────────────────────────────────
function analyzeWaveform(buffer, nPartials) {
  const sr = buffer.sampleRate;
  const data = buffer.getChannelData(0);
  const N = 8192;
  if (data.length < N) return null;

  // pick the loudest window
  let bestStart = 0, bestRms = -1;
  for (let s = 0; s + N <= data.length; s += 4096) {
    let sum = 0;
    for (let i = 0; i < N; i += 8) sum += data[s + i] * data[s + i];
    if (sum > bestRms) { bestRms = sum; bestStart = s; }
  }

  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const hann = 0.5 - 0.5 * Math.cos(TAU * i / (N - 1));
    re[i] = data[bestStart + i] * hann;
  }
  fft(re, im);

  const half = N / 2;
  const mags = new Float64Array(half);
  let maxMag = 0;
  for (let k = 1; k < half; k++) {
    mags[k] = Math.hypot(re[k], im[k]);
    if (mags[k] > maxMag) maxMag = mags[k];
  }
  if (maxMag === 0) return null;

  // local maxima above threshold, in the musical range
  const binHz = sr / N;
  const cands = [];
  for (let k = 2; k < half - 1; k++) {
    const f = k * binHz;
    if (f < 40 || f > 6000) continue;
    if (mags[k] > mags[k - 1] && mags[k] >= mags[k + 1] && mags[k] > 0.02 * maxMag) {
      // parabolic interpolation for a finer frequency
      const a = Math.log(mags[k - 1] + 1e-12), b = Math.log(mags[k] + 1e-12), c = Math.log(mags[k + 1] + 1e-12);
      const delta = 0.5 * (a - c) / (a - 2 * b + c) || 0;
      cands.push({ freq: (k + delta) * binHz, mag: mags[k], phase: Math.atan2(im[k], re[k]), bin: k });
    }
  }
  cands.sort((a, b) => b.mag - a.mag);

  // greedy accept, skipping near-duplicates (window sidelobes)
  const peaks = [];
  for (const c of cands) {
    if (peaks.length >= 10) break;
    if (peaks.every(p => Math.abs(p.freq - c.freq) / p.freq > 0.04)) peaks.push(c);
  }
  if (peaks.length === 0) return null;

  // choose f0: the low peak that best explains the others as near-integer ratios
  const byFreq = [...peaks].sort((a, b) => a.freq - b.freq);
  let f0 = byFreq[0].freq, bestScore = -1;
  for (const cand of byFreq.slice(0, 4)) {
    let score = 0;
    for (const p of peaks) {
      const r = p.freq / cand.freq;
      if (r >= 0.9 && Math.abs(r - Math.round(r)) < 0.06) score += p.mag;
    }
    if (score > bestScore) { bestScore = score; f0 = cand.freq; }
  }

  const chosen = peaks.slice(0, nPartials);

  // phase of the fundamental so it lands on a clean +cos
  const fundamental = chosen.reduce((best, p) =>
    Math.abs(p.freq / f0 - 1) < Math.abs(best.freq / f0 - 1) ? p : best, chosen[0]);
  const theta0 = fundamental.phase;

  const ampMax = Math.max(...chosen.map(p => p.mag));
  let terms = chosen.map(p => {
    let k = p.freq / f0;
    k = Math.abs(k - Math.round(k)) < 0.07 ? Math.round(k) : Math.round(k * 10) / 10;
    const rel = p.phase - k * theta0;
    const q = ((Math.round(rel / (Math.PI / 2)) % 4) + 4) % 4;
    const fn = (q === 0 || q === 2) ? 'cos' : 'sin';
    const sign = (q === 0 || q === 3) ? 1 : -1;
    let amp = Math.round((p.mag / ampMax) * 5 * 10) / 10;
    return { k, fn, sign, amp };
  }).filter(t => t.amp >= 0.3 && t.k >= 0.4);

  // merge terms that snapped to the same (k, fn)
  const merged = new Map();
  for (const t of terms) {
    const key = t.k + '|' + t.fn;
    if (merged.has(key)) {
      const m = merged.get(key);
      const combined = m.sign * m.amp + t.sign * t.amp;
      m.sign = combined >= 0 ? 1 : -1;
      m.amp = Math.round(Math.abs(combined) * 10) / 10;
    } else merged.set(key, { ...t });
  }
  terms = [...merged.values()].filter(t => t.amp >= 0.3).sort((a, b) => a.k - b.k);
  if (terms.length === 0) return null;

  return { terms, peaks: chosen.map(p => ({ freq: p.freq, amp: p.mag / ampMax })), f0 };
}

function evalTerms(terms, x) {
  let y = 0;
  for (const t of terms) y += t.sign * t.amp * (t.fn === 'sin' ? Math.sin(t.k * x) : Math.cos(t.k * x));
  return y;
}

// ─── Melody → pitch steps ────────────────────────────────────────
function analyzeMelody(buffer) {
  const sr = buffer.sampleRate;
  const data = buffer.getChannelData(0);
  const winLen = 1024, hop = 1024;
  const minLag = Math.floor(sr / 1000), maxLag = Math.floor(sr / 70);
  const frames = [];

  for (let s = 0; s + winLen + maxLag < data.length; s += hop) {
    let rms = 0;
    for (let i = 0; i < winLen; i++) rms += data[s + i] * data[s + i];
    rms = Math.sqrt(rms / winLen);
    if (rms < 0.01) { frames.push({ voiced: false }); continue; }

    let e0 = 0;
    for (let i = 0; i < winLen; i++) e0 += data[s + i] * data[s + i];

    const corr = new Float64Array(maxLag + 1);
    let bestR = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0, eLag = 0;
      for (let i = 0; i < winLen; i++) {
        num += data[s + i] * data[s + i + lag];
        eLag += data[s + i + lag] * data[s + i + lag];
      }
      const r = num / (Math.sqrt(e0 * eLag) + 1e-12);
      corr[lag] = r;
      if (r > bestR) bestR = r;
    }
    if (bestR < 0.8) { frames.push({ voiced: false }); continue; }

    // smallest lag among strong local maxima → avoids octave-down errors
    let lag = -1;
    for (let l = minLag + 1; l < maxLag; l++) {
      if (corr[l] > 0.9 * bestR && corr[l] >= corr[l - 1] && corr[l] >= corr[l + 1]) { lag = l; break; }
    }
    if (lag < 0) { frames.push({ voiced: false }); continue; }

    const freq = sr / lag;
    const midi = Math.round(69 + 12 * Math.log2(freq / 440));
    frames.push({ voiced: true, midi, freq });
  }

  // median-of-3 smoothing on midi, then drop 1-frame blips
  for (let i = 1; i < frames.length - 1; i++) {
    const a = frames[i - 1], b = frames[i], c = frames[i + 1];
    if (a.voiced && b.voiced && c.voiced) {
      b.midi = [a.midi, b.midi, c.midi].sort((x, y) => x - y)[1];
    }
  }
  for (let i = 0; i < frames.length; i++) {
    if (!frames[i].voiced) continue;
    const prev = i > 0 && frames[i - 1].voiced;
    const next = i < frames.length - 1 && frames[i + 1].voiced;
    if (!prev && !next) frames[i].voiced = false;
  }

  if (!frames.some(f => f.voiced)) return null;
  return { frames, hopTime: hop / sr };
}

// ─── Poster rendering ────────────────────────────────────────────
function lighten(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, (n >> 16) + amt), g = Math.min(255, ((n >> 8) & 255) + amt), b = Math.min(255, (n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}

function arrow(x, y, angle, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.42);
  ctx.lineTo(-size * 0.7, 0);
  ctx.lineTo(-size, size * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTitle() {
  ctx.fillStyle = '#f2f2f2';
  ctx.font = '600 68px -apple-system, "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('If Math Functions had a Sound', W / 2, 128);
}

// segments: [text, 'it'|'up'][]
function drawMathText(segments, cx, y, size, color) {
  const fontFor = s => (s === 'it' ? 'italic ' : '') + size + 'px "Times New Roman", Georgia, serif';
  let total = 0;
  for (const [text, style] of segments) {
    ctx.font = fontFor(style);
    total += ctx.measureText(text).width;
  }
  if (total > 1150) return drawMathText(segments, cx, y, Math.floor(size * 1100 / total), color);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.fillStyle = color;
  for (const [text, style] of segments) {
    ctx.font = fontFor(style);
    ctx.fillText(text, x, y);
    x += ctx.measureText(text).width;
  }
  ctx.restore();
}

function fmtNum(v) {
  return Number.isInteger(v) ? String(v) : String(v);
}

function formulaSegments(terms, num) {
  const segs = [['#' + num + '  ', 'up'], ['f', 'it'], ['(', 'up'], ['x', 'it'], [') = ', 'up']];
  terms.forEach((t, i) => {
    if (i === 0) { if (t.sign < 0) segs.push(['−', 'up']); }
    else segs.push([t.sign < 0 ? ' − ' : ' + ', 'up']);
    if (t.amp !== 1) segs.push([fmtNum(t.amp), 'up']);
    segs.push([t.fn + ' ', 'up']);
    if (t.k !== 1) segs.push([fmtNum(t.k), 'up']);
    segs.push(['x', 'it'], ['', 'up']);
  });
  return segs;
}

function drawWavePoster(analysis, color) {
  ctx.fillStyle = '#050505';
  ctx.fillRect(0, 0, W, H);
  drawTitle();

  const cx = 800, cy = 470;
  const halfW = 400, halfH = 250;

  // axes
  ctx.strokeStyle = '#e8e8e8';
  ctx.fillStyle = '#e8e8e8';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - halfW - 15, cy); ctx.lineTo(cx + halfW + 15, cy);
  ctx.moveTo(cx, cy + halfH + 10); ctx.lineTo(cx, cy - halfH - 10);
  ctx.stroke();
  arrow(cx + halfW + 15, cy, 0, 20);
  arrow(cx, cy - halfH - 10, -Math.PI / 2, 20);

  // ticks every π on x, quarter-marks on y
  const xRange = 4 * Math.PI;
  ctx.lineWidth = 1.8;
  for (let m = -3; m <= 3; m++) {
    if (m === 0) continue;
    const px = cx + (m * Math.PI / xRange) * halfW;
    ctx.beginPath(); ctx.moveTo(px, cy - 7); ctx.lineTo(px, cy + 7); ctx.stroke();
  }
  for (const m of [-0.66, 0.66]) {
    const py = cy + m * halfH;
    ctx.beginPath(); ctx.moveTo(cx - 7, py); ctx.lineTo(cx + 7, py); ctx.stroke();
  }

  // axis labels
  ctx.font = 'italic 44px "Times New Roman", Georgia, serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText('y', cx + 22, cy - halfH - 8);
  ctx.fillText('x', cx + halfW + 24, cy + 52);

  // curve
  const terms = analysis.terms;
  let yMax = 0;
  for (let i = 0; i <= 800; i++) {
    const v = Math.abs(evalTerms(terms, -xRange + (2 * xRange * i) / 800));
    if (v > yMax) yMax = v;
  }
  const yScale = (halfH - 30) / (yMax || 1);
  const pts = [];
  const n = 1400;
  for (let i = 0; i <= n; i++) {
    const x = -xRange + (2 * xRange * i) / n;
    pts.push([cx + (x / xRange) * halfW, cy - evalTerms(terms, x) * yScale]);
  }

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // glow pass
  ctx.save();
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 26;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.stroke();
  // bright core pass
  ctx.shadowBlur = 0;
  ctx.strokeStyle = lighten(color, 60);
  ctx.lineWidth = 1.8;
  ctx.stroke();
  // end dot
  const [ex, ey] = pts[pts.length - 1];
  ctx.fillStyle = lighten(color, 80);
  ctx.shadowColor = color;
  ctx.shadowBlur = 18;
  ctx.beginPath(); ctx.arc(ex, ey, 6, 0, TAU); ctx.fill();
  ctx.restore();

  drawMathText(formulaSegments(terms, state.count), W / 2, 852, 46, color);
}

function drawMelodyPoster(analysis, color, label) {
  ctx.fillStyle = '#050505';
  ctx.fillRect(0, 0, W, H);
  drawTitle();

  const left = 430, bottom = 720, top = 210, right = 1220;

  // axes (L-shape, like #49)
  ctx.strokeStyle = '#e8e8e8';
  ctx.fillStyle = '#e8e8e8';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(left, bottom); ctx.lineTo(right, bottom);
  ctx.moveTo(left, bottom); ctx.lineTo(left, top);
  ctx.stroke();
  arrow(right, bottom, 0, 20);
  arrow(left, top, -Math.PI / 2, 20);

  ctx.lineWidth = 1.8;
  for (let i = 1; i <= 4; i++) {
    const px = left + (i * (right - left - 60)) / 5;
    ctx.beginPath(); ctx.moveTo(px, bottom - 7); ctx.lineTo(px, bottom + 7); ctx.stroke();
    const py = bottom - (i * (bottom - top - 40)) / 5;
    ctx.beginPath(); ctx.moveTo(left - 7, py); ctx.lineTo(left + 7, py); ctx.stroke();
  }

  ctx.font = 'italic 44px "Times New Roman", Georgia, serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText('y', left + 20, top + 4);
  ctx.fillText('x', right + 8, bottom + 50);

  // map voiced frames to plot space
  const frames = analysis.frames;
  const voiced = frames.filter(f => f.voiced);
  let lo = Math.min(...voiced.map(f => f.midi));
  let hi = Math.max(...voiced.map(f => f.midi));
  if (hi - lo < 6) { const pad = (6 - (hi - lo)) / 2; lo -= pad; hi += pad; }
  const plotL = left + 30, plotR = right - 60;
  const plotB = bottom - 40, plotT = top + 60;
  const xOf = i => plotL + (i / (frames.length - 1)) * (plotR - plotL);
  const yOf = m => plotB - ((m - lo) / (hi - lo)) * (plotB - plotT);

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const drawPass = (width, stroke, blur) => {
    ctx.strokeStyle = stroke;
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.lineWidth = width;
    ctx.beginPath();
    let pen = false, py = 0;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (!f.voiced) { pen = false; continue; }
      const x = xOf(i), y = yOf(f.midi);
      if (!pen) { ctx.moveTo(x, y); pen = true; }
      else { ctx.lineTo(x, py); ctx.lineTo(x, y); }  // horizontal step, then vertical jump
      py = y;
    }
    ctx.stroke();
  };
  ctx.save();
  drawPass(3.5, color, 26);
  drawPass(1.8, lighten(color, 60), 0);
  ctx.restore();

  const name = label || state.sourceName || 'Unknown Song';
  drawMathText([
    ['#' + state.count + '  ', 'up'], ['f', 'it'], ['(', 'up'], ['x', 'it'], [') = ', 'up'],
    [name, 'up'],
  ], W / 2, 852, 46, color);
}

function drawEmptyPoster() {
  const demo = [
    { amp: 5, k: 1, fn: 'cos', sign: 1 },
    { amp: 1, k: 5, fn: 'cos', sign: -1 },
  ];
  state.count = 0;
  drawWavePoster({ terms: demo }, els.color.value);
  ctx.fillStyle = '#666';
  ctx.font = '26px -apple-system, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('drop an audio file here — its wave becomes a formula', W / 2, 172);
}

// ─── Orchestration ───────────────────────────────────────────────
function analyze() {
  if (!state.buffer) return;
  const mode = els.mode.value;
  if (mode === 'wave') {
    state.wave = analyzeWaveform(state.buffer, parseInt(els.partials.value));
    if (!state.wave) { setStatus('Could not find stable frequencies in this audio — try a more tonal clip.'); return; }
  } else {
    if (!state.melody) state.melody = analyzeMelody(state.buffer);
    if (!state.melody) { setStatus('Could not trace a melody — try a clip with a clear single voice or lead.'); return; }
  }
  render();
}

function render() {
  const color = els.color.value;
  if (!state.buffer) { drawEmptyPoster(); return; }
  if (els.mode.value === 'wave') {
    if (state.wave) drawWavePoster(state.wave, color);
  } else {
    if (state.melody) drawMelodyPoster(state.melody, color, els.label.value.trim());
  }
}

function setAudio(buffer, name) {
  state.buffer = buffer;
  state.sourceName = name;
  state.count += 1;
  state.wave = null;
  state.melody = null;
  setStatus(`Analyzing “${name}” (${buffer.duration.toFixed(1)}s)…`);
  // let the status paint before the (possibly heavy) analysis
  setTimeout(() => {
    analyze();
    if ((els.mode.value === 'wave' && state.wave) || (els.mode.value === 'melody' && state.melody)) {
      setStatus(`“${name}” → done. Press ▶ to hear the function.`);
    }
  }, 30);
}

async function loadFile(file) {
  try {
    setStatus(`Decoding ${file.name}…`);
    const buf = await getCtx().decodeAudioData(await file.arrayBuffer());
    setAudio(buf, file.name.replace(/\.[^.]+$/, ''));
  } catch (e) {
    setStatus('Could not decode that file — try mp3/wav/m4a/ogg.');
  }
}

// ─── Playback ────────────────────────────────────────────────────
function playFunction() {
  const ac = getCtx();
  const now = ac.currentTime + 0.05;
  const master = ac.createGain();
  master.gain.value = 0.25;
  master.connect(ac.destination);

  if (els.mode.value === 'wave' && state.wave) {
    const dur = 2.5;
    for (const p of state.wave.peaks) {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.frequency.value = p.freq;
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(p.amp * 0.8, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(g).connect(master);
      osc.start(now);
      osc.stop(now + dur);
    }
    setStatus('Playing the formula (its spectral partials)…');
  } else if (els.mode.value === 'melody' && state.melody) {
    const { frames, hopTime } = state.melody;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = 'sine';
    g.gain.value = 0;
    osc.connect(g).connect(master);
    osc.start(now);
    let t = now;
    for (const f of frames) {
      if (f.voiced) {
        osc.frequency.setValueAtTime(440 * Math.pow(2, (f.midi - 69) / 12), t);
        g.gain.setTargetAtTime(0.7, t, 0.01);
      } else {
        g.gain.setTargetAtTime(0, t, 0.01);
      }
      t += hopTime;
    }
    g.gain.setTargetAtTime(0, t, 0.02);
    osc.stop(t + 0.3);
    setStatus('Playing the melody line…');
  } else {
    setStatus('Analyze something first — upload, record, or hit a demo.');
  }
}

// ─── Demos ───────────────────────────────────────────────────────
function makeDemoString() {
  const ac = getCtx();
  const sr = ac.sampleRate, dur = 2;
  const buf = ac.createBuffer(1, sr * dur, sr);
  const d = buf.getChannelData(0);
  const f0 = 220;
  const partials = [[1, 1], [2, 0.55], [3, 0.35], [4, 0.2], [5, 0.14], [6, 0.08]];
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const env = Math.exp(-t * 1.2);
    let v = 0;
    for (const [k, a] of partials) v += a * Math.sin(TAU * f0 * k * t) * Math.exp(-t * 0.4 * k);
    d[i] = v * env * 0.4;
  }
  setAudio(buf, 'plucked string (demo)');
}

function makeDemoMelody() {
  const ac = getCtx();
  const sr = ac.sampleRate;
  // Ode to Joy, first phrase (midi notes)
  const notes = [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62];
  const durs = notes.map((_, i) => (i === 12 ? 0.45 : i === 14 ? 0.6 : 0.3));
  const total = durs.reduce((a, b) => a + b, 0) + 0.2;
  const buf = ac.createBuffer(1, Math.ceil(sr * total), sr);
  const d = buf.getChannelData(0);
  let t0 = 0.05;
  notes.forEach((m, idx) => {
    const f = 440 * Math.pow(2, (m - 69) / 12);
    const nDur = durs[idx];
    const s0 = Math.floor(t0 * sr), s1 = Math.floor((t0 + nDur * 0.92) * sr);
    for (let s = s0; s < s1 && s < d.length; s++) {
      const t = (s - s0) / sr;
      const env = Math.min(1, t / 0.02) * Math.exp(-t * 1.5);
      d[s] = (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * 2 * f * t)) * env * 0.35;
    }
    t0 += nDur;
  });
  els.label.value = els.label.value || 'Ode to Joy';
  els.mode.value = 'melody';
  setAudio(buf, 'Ode to Joy');
}

// ─── Recording ───────────────────────────────────────────────────
let recorder = null;
async function record() {
  if (recorder) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      els.record.classList.remove('recording');
      els.record.textContent = '● Record 4s';
      recorder = null;
      const blob = new Blob(chunks);
      try {
        const buf = await getCtx().decodeAudioData(await blob.arrayBuffer());
        setAudio(buf, 'recording');
      } catch { setStatus('Could not decode the recording.'); }
    };
    recorder.start();
    els.record.classList.add('recording');
    let left = 4;
    els.record.textContent = `● recording… ${left}`;
    const tick = setInterval(() => {
      left -= 1;
      if (left <= 0) { clearInterval(tick); if (recorder) recorder.stop(); }
      else els.record.textContent = `● recording… ${left}`;
    }, 1000);
  } catch {
    setStatus('Microphone access denied.');
  }
}

// ─── Wiring ──────────────────────────────────────────────────────
els.upload.onclick = () => els.file.click();
els.file.onchange = () => { if (els.file.files[0]) loadFile(els.file.files[0]); };
els.record.onclick = record;
els.demoChord.onclick = makeDemoString;
els.demoMelody.onclick = makeDemoMelody;
els.play.onclick = playFunction;
els.mode.onchange = () => { state.wave = null; analyze(); render(); };
els.color.onchange = render;
els.label.oninput = render;
els.partials.oninput = () => {
  els.partialsVal.textContent = els.partials.value;
  if (els.mode.value === 'wave') { state.wave = null; analyze(); }
};
els.download.onclick = () => {
  canvas.toBlob(blob => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `math-function-${state.count || 'demo'}.png`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
};

document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragover'); });
document.addEventListener('dragleave', e => { if (e.target === document.body || e.relatedTarget === null) document.body.classList.remove('dragover'); });
document.addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('dragover');
  const f = e.dataTransfer.files[0];
  if (f) loadFile(f);
});

drawEmptyPoster();
