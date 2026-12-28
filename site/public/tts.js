/**
 * Browser helper for the Fish text-to-speech API.
 * Include with <script src="/tts.js"></script>, then:
 *   await speakText('Hello from the host TV');
 */
(function attachTextToSpeech(global) {
  const cache = new Map();
  let currentAudio = null;
  let currentUrl = '';
  let currentDone = null;

  function cacheKey(text, options) {
    const opts = options || {};
    return [String(text || ''), opts.voice || '', opts.direction || '', opts.format || 'mp3'].join('\n');
  }

  async function textToSpeech(text, options) {
    const opts = options || {};
    const key = cacheKey(text, opts);
    if (cache.has(key)) return cache.get(key);
    const pending = fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text,
        voice: opts.voice,
        direction: opts.direction,
        format: opts.format || 'mp3',
      }),
    }).then(async (response) => {
      if (!response.ok) {
        let message = 'Text to speech failed';
        try {
          const payload = await response.json();
          if (payload && payload.error) message = payload.error;
        } catch (_) {}
        throw new Error(message);
      }
      return response.blob();
    });
    cache.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      cache.delete(key);
      throw error;
    }
  }

  function stopSpeech() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = '';
      currentAudio = null;
    }
    if (currentUrl) {
      URL.revokeObjectURL(currentUrl);
      currentUrl = '';
    }
    if (currentDone) {
      const done = currentDone;
      currentDone = null;
      done();
    }
  }

  async function speakText(text, options) {
    stopSpeech();
    const blob = await textToSpeech(text, options);
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentAudio = audio;
    currentUrl = url;
    try {
      await audio.play();
      await new Promise((resolve) => {
        currentDone = resolve;
        audio.addEventListener('ended', resolve, { once: true });
        audio.addEventListener('error', resolve, { once: true });
      });
    } finally {
      if (currentAudio === audio) stopSpeech();
    }
    return audio;
  }

  global.textToSpeech = textToSpeech;
  global.speakText = speakText;
  global.stopSpeech = stopSpeech;
  global.prefetchSpeech = textToSpeech;
})(typeof window !== 'undefined' ? window : globalThis);
