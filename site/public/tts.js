/**
 * Browser helper for host speech.
 * Uses the device speech engine so reading stays free and is not capped by
 * a cloud TTS quota.
 * Include with <script src="/tts.js"></script>, then:
 *   await speakText('Hello from the host TV');
 */
(function attachTextToSpeech(global) {
  let currentDone = null;
  let resumeTimer = null;
  let voicesReady = null;

  function speechEngine() {
    return global.speechSynthesis || null;
  }

  function loadVoices() {
    const engine = speechEngine();
    if (!engine) return Promise.resolve([]);
    const existing = engine.getVoices();
    if (existing.length) return Promise.resolve(existing);
    if (voicesReady) return voicesReady;
    voicesReady = new Promise((resolve) => {
      const finish = () => {
        engine.removeEventListener('voiceschanged', finish);
        resolve(engine.getVoices());
      };
      engine.addEventListener('voiceschanged', finish);
      setTimeout(finish, 800);
    });
    return voicesReady;
  }

  function pickVoice(voices) {
    const list = voices || [];
    const preferred = [
      'Samantha',
      'Google US English',
      'Microsoft Jenny',
      'Microsoft Aria',
      'Karen',
      'Moira',
      'Alex',
    ];
    for (const name of preferred) {
      const hit = list.find((voice) => voice.name === name || voice.name.includes(name));
      if (hit) return hit;
    }
    return list.find((voice) => /^en(-|_)/i.test(voice.lang)) || list[0] || null;
  }

  function rateFor(direction) {
    const cue = String(direction || '').toLowerCase();
    if (cue.includes('awkward')) return 0.96;
    if (cue.includes('dramatic') || cue.includes('game show')) return 1.02;
    return 1;
  }

  function stopResumeHack() {
    if (resumeTimer) {
      clearInterval(resumeTimer);
      resumeTimer = null;
    }
  }

  function startResumeHack() {
    stopResumeHack();
    resumeTimer = setInterval(() => {
      const engine = speechEngine();
      if (engine && engine.speaking) engine.resume();
    }, 4000);
  }

  function stopSpeech() {
    const engine = speechEngine();
    stopResumeHack();
    if (engine) engine.cancel();
    if (currentDone) {
      const done = currentDone;
      currentDone = null;
      done();
    }
  }

  async function textToSpeech(text) {
    return String(text || '');
  }

  async function speakText(text, options) {
    const line = String(text || '').trim();
    const engine = speechEngine();
    if (!line) return null;
    if (!engine || typeof global.SpeechSynthesisUtterance !== 'function') {
      throw new Error('Speech synthesis is not available');
    }
    stopSpeech();
    const voices = await loadVoices();
    const utterance = new SpeechSynthesisUtterance(line);
    const voice = pickVoice(voices);
    if (voice) utterance.voice = voice;
    utterance.rate = rateFor(options && options.direction);
    utterance.pitch = 1;
    startResumeHack();
    await new Promise((resolve, reject) => {
      currentDone = resolve;
      utterance.onend = () => {
        if (currentDone === resolve) currentDone = null;
        resolve();
      };
      utterance.onerror = (event) => {
        if (currentDone === resolve) currentDone = null;
        if (event && (event.error === 'canceled' || event.error === 'interrupted')) {
          resolve();
          return;
        }
        reject(new Error((event && event.error) || 'Speech synthesis failed'));
      };
      engine.speak(utterance);
    });
    stopResumeHack();
    return utterance;
  }

  function unlockSpeech() {
    const engine = speechEngine();
    if (!engine) return;
    engine.resume();
    loadVoices();
  }

  global.textToSpeech = textToSpeech;
  global.speakText = speakText;
  global.stopSpeech = stopSpeech;
  global.prefetchSpeech = textToSpeech;
  global.unlockSpeech = unlockSpeech;
})(typeof window !== 'undefined' ? window : globalThis);
