const canvas = document.getElementById('waveformCanvas');
const ctx = canvas.getContext('2d');

let cssW = 420;
let cssH = 120;

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cssW = rect.width || window.innerWidth || 420;
  cssH = rect.height || window.innerHeight || 120;
  canvas.width = Math.max(2, Math.round(cssW * dpr));
  canvas.height = Math.max(2, Math.round(cssH * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

resizeCanvas();
window.addEventListener('resize', resizeCanvas);

let liveMicEnergy = 0;
let smoothEnergy = 0;
let phase = 0;
let isSpeaking = false;
let isRecording = false;
let isProcessing = false;
let micActive = false;

let audioCtx = null;
let micStream = null;
let analyser = null;
let scriptNode = null;
let pcmChunks = [];
let speechDetected = false;
let silenceStartTime = 0;
let currentAudioPlayer = null;
let audioQueue = [];
let ws = null;

// Pre-warm Qwen asynchronously ONLY when Voice Waves open so GPU is ready by end of sentence
fetch('/api/model/warm', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
}).catch(() => {});

function connectWs() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      handleVoiceWs(msg);
    } catch {}
  };

  ws.onclose = () => {
    setTimeout(connectWs, 1000);
  };
}

function handleVoiceWs(msg) {
  if (msg.type === 'voice_ack' || msg.type === 'voice_chunk') {
    if (msg.audioUrl) enqueueAudio(msg.audioUrl);
  } else if (msg.type === 'voice_done') {
    isProcessing = false;
    if (msg.audioUrl) {
      enqueueAudio(msg.audioUrl);
    } else if (!isSpeaking && !isRecording && audioQueue.length === 0) {
      resumeHandsFreeListening();
    }
  } else if (msg.type === 'error') {
    isProcessing = false;
    if (!isSpeaking && !isRecording) resumeHandsFreeListening();
  }
}

function resumeHandsFreeListening() {
  setTimeout(() => {
    if (!isRecording && !isProcessing && !isSpeaking) {
      startRecording();
    }
  }, 120);
}

function enqueueAudio(url) {
  audioQueue.push(url);
  if (!isSpeaking) {
    playNextAudio();
  }
}

function playNextAudio() {
  if (audioQueue.length === 0) {
    isSpeaking = false;
    if (!isProcessing) resumeHandsFreeListening();
    return;
  }
  const url = audioQueue.shift();
  isSpeaking = true;
  currentAudioPlayer = new Audio(url);
  currentAudioPlayer.onended = () => {
    currentAudioPlayer = null;
    playNextAudio();
  };
  currentAudioPlayer.onerror = () => {
    currentAudioPlayer = null;
    playNextAudio();
  };
  currentAudioPlayer.play().catch(() => {
    currentAudioPlayer = null;
    playNextAudio();
  });
}

// Calm hypnotic Siri aurora lobe renderer
const WAVE_LAYERS = [
  { color: 'rgba(96, 165, 250, 0.52)', freq: 0.015, speedMul: 0.65, phaseOff: 0.0, ampMul: 0.92 },
  { color: 'rgba(147, 197, 253, 0.56)', freq: 0.019, speedMul: -0.52, phaseOff: 1.4, ampMul: 0.78 },
  { color: 'rgba(255, 210, 138, 0.48)', freq: 0.022, speedMul: 0.78, phaseOff: 2.7, ampMul: 0.68 },
];

function drawLiteralSoundWaves() {
  ctx.clearRect(0, 0, cssW, cssH);

  let targetEnergy = 0.14;
  if (isSpeaking) {
    targetEnergy = 0.52 + Math.abs(Math.sin(performance.now() * 0.0055)) * 0.38;
  } else if (isRecording) {
    targetEnergy = 0.16 + Math.min(1.0, liveMicEnergy) * 0.90;
  } else if (isProcessing) {
    targetEnergy = 0.34 + Math.sin(performance.now() * 0.004) * 0.10;
  }

  const attack = targetEnergy > smoothEnergy ? 0.22 : 0.10;
  smoothEnergy += (targetEnergy - smoothEnergy) * attack;

  const maxAmp = cssH * 0.38 * smoothEnergy;
  const midY = cssH * 0.5;
  const padX = 16;
  const spanW = cssW - padX * 2;
  const steps = 96;

  for (let i = 0; i < WAVE_LAYERS.length; i++) {
    const L = WAVE_LAYERS[i];
    ctx.beginPath();
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = padX + t * spanW;
      const env = Math.pow(Math.sin(t * Math.PI), 1.85);
      const y = midY - Math.abs(Math.sin(t * spanW * L.freq + phase * L.speedMul + L.phaseOff) * maxAmp * L.ampMul) * env;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let s = steps; s >= 0; s--) {
      const t = s / steps;
      const x = padX + t * spanW;
      const env = Math.pow(Math.sin(t * Math.PI), 1.85);
      const y = midY + Math.abs(Math.sin(t * spanW * L.freq + phase * L.speedMul + L.phaseOff) * maxAmp * L.ampMul) * env;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = L.color;
    ctx.fill();
  }

  ctx.beginPath();
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = padX + t * spanW;
    const env = Math.pow(Math.sin(t * Math.PI), 1.85);
    const y = midY + Math.sin(t * spanW * 0.018 + phase * 0.72) * maxAmp * 0.55 * env;
    if (s === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 2.0;
  ctx.stroke();

  const speed = isSpeaking ? 0.048 : isRecording ? 0.032 + liveMicEnergy * 0.028 : 0.028;
  phase += speed;
  requestAnimationFrame(drawLiteralSoundWaves);
}

drawLiteralSoundWaves();

async function ensureMicReady() {
  if (audioCtx && micStream && micActive) return true;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(micStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);

    scriptNode = audioCtx.createScriptProcessor(2048, 1, 1);
    source.connect(scriptNode);
    // ScriptProcessor must be connected to run, but routing the live mic to the
    // speakers causes feedback; a zero-gain sink keeps processing silent.
    const silentSink = audioCtx.createGain();
    silentSink.gain.value = 0;
    scriptNode.connect(silentSink);
    silentSink.connect(audioCtx.destination);

    scriptNode.onaudioprocess = (e) => {
      if (!isRecording) return;
      const input = e.inputBuffer.getChannelData(0);
      pcmChunks.push(new Float32Array(input));
    };

    const timeData = new Float32Array(analyser.fftSize);
    function pollAudio() {
      analyser.getFloatTimeDomainData(timeData);
      let sumSq = 0;
      for (let i = 0; i < timeData.length; i++) {
        sumSq += timeData[i] * timeData[i];
      }
      const rms = Math.sqrt(sumSq / timeData.length);
      const boosted = Math.min(1.25, rms * 13.0);
      liveMicEnergy = boosted > liveMicEnergy
        ? liveMicEnergy * 0.30 + boosted * 0.70
        : liveMicEnergy * 0.80 + boosted * 0.20;

      // Natural 1350ms end-of-thought pause window
      if (isRecording && !isProcessing && !isSpeaking) {
        if (liveMicEnergy > 0.085) {
          speechDetected = true;
          silenceStartTime = 0;
        } else if (speechDetected) {
          if (!silenceStartTime) silenceStartTime = Date.now();
          else if (Date.now() - silenceStartTime > 1350) {
            stopRecordingAndSend();
          }
        }
      }
      requestAnimationFrame(pollAudio);
    }
    micActive = true;
    pollAudio();
    return true;
  } catch {
    return false;
  }
}

function encodeWav16k(chunks, inputSampleRate) {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(merged.length / ratio));
  const buffer = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(buffer);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLen * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, outLen * 2, true);

  let pos = 44;
  for (let i = 0; i < outLen; i++) {
    const sample = Math.max(-1, Math.min(1, merged[Math.floor(i * ratio)]));
    view.setInt16(pos, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    pos += 2;
  }
  return new Uint8Array(buffer);
}

async function startRecording() {
  if (isProcessing || isSpeaking) return;
  const ok = await ensureMicReady();
  if (!ok) return;
  if (audioCtx.state === 'suspended') await audioCtx.resume();

  pcmChunks = [];
  speechDetected = false;
  silenceStartTime = 0;
  isRecording = true;
}

async function stopRecordingAndSend() {
  if (!isRecording) return;
  isRecording = false;

  if (pcmChunks.length === 0) {
    resumeHandsFreeListening();
    return;
  }

  isProcessing = true;

  try {
    const wavBytes = encodeWav16k(pcmChunks, audioCtx.sampleRate);
    pcmChunks = [];

    const sttResp = await fetch('/api/voice/stt', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wavBytes,
    });
    const stt = await sttResp.json();
    if (!sttResp.ok || stt.error) {
      throw new Error(stt.error || 'Transcription failed');
    }

    const transcript = (stt.text || '').trim();
    if (!transcript) {
      isProcessing = false;
      resumeHandsFreeListening();
      return;
    }

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'voice_chat', prompt: transcript }));
    } else {
      const resp = await fetch('/api/voice/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: wavBytes,
      });
      const data = await resp.json();
      isProcessing = false;
      if (data.audioUrl) enqueueAudio(data.audioUrl);
      else resumeHandsFreeListening();
    }
  } catch {
    isProcessing = false;
    resumeHandsFreeListening();
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && window.pywebview?.api?.hide) {
    window.pywebview.api.hide();
  } else if (e.code === 'Space' && !isProcessing) {
    e.preventDefault();
    if (!micArmed) {
      armMicrophone();
      return;
    }
    if (isSpeaking) {
      audioQueue = [];
      if (currentAudioPlayer) {
        currentAudioPlayer.pause();
        currentAudioPlayer = null;
      }
      isSpeaking = false;
      startRecording();
    } else if (isRecording) {
      stopRecordingAndSend();
    } else {
      startRecording();
    }
  }
});

connectWs();

// The microphone is never opened just because this page loaded. One deliberate
// gesture (tap/click or Space) arms hands-free listening for the session.
let micArmed = false;
async function armMicrophone() {
  if (micArmed) return;
  const ok = await ensureMicReady();
  if (!ok) return;
  micArmed = true;
  if (!isRecording && !isProcessing && !isSpeaking) startRecording();
}

document.addEventListener('pointerdown', () => {
  armMicrophone();
});

function releaseMicrophone() {
  try {
    if (micStream) micStream.getTracks().forEach((track) => track.stop());
  } catch {}
  micStream = null;
  micActive = false;
  isRecording = false;
}

window.addEventListener('pagehide', releaseMicrophone);
window.addEventListener('beforeunload', releaseMicrophone);
