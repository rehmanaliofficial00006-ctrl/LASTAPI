const zlib = require('zlib');
const { axios, need, fail, clean, safeUrl, safeOpts, UA, T } = require('../lib/h');
const extapis = require('../lib/extapis');

const chat = (name, title, desc, fn) => T(name, title, 'ai', desc, ['text'], async q => { need(q, 'text'); return fn(q.text, q); });

function decodePdfLiteral(str) {
  return str
    .replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t')
    .replace(/\\([()\\])/g, '$1')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function decodePdfHex(hex) {
  const h = hex.replace(/\s+/g, '');
  if (!h) return '';
  let out = '';
  if (h.length >= 4 && (h.startsWith('feff') || h.startsWith('FEFF'))) {
    for (let i = 4; i + 3 < h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    return out;
  }
  for (let i = 0; i + 1 < h.length; i += 2) {
    const code = parseInt(h.slice(i, i + 2), 16);
    if ((code >= 32 && code <= 126) || code === 10 || code === 13 || code === 9) out += String.fromCharCode(code);
  }
  return out;
}

function extractTextFromPdfStream(textChunk) {
  const pieces = [];
  const btRe = /BT([\s\S]*?)ET/g;
  let bm;
  while ((bm = btRe.exec(textChunk)) !== null) {
    const block = bm[1];
    const opRe = /\[((?:[^\]\\]|\\.)*?)\]\s*TJ|\(((?:[^)\\]|\\.)*?)\)\s*Tj|<([0-9A-Fa-f\s]+)>\s*Tj/g;
    let om;
    while ((om = opRe.exec(block)) !== null) {
      if (om[1] !== undefined) {
        const inner = [];
        const subRe = /\(((?:[^)\\]|\\.)*?)\)|<([0-9A-Fa-f\s]+)>/g;
        let sm;
        while ((sm = subRe.exec(om[1])) !== null) {
          if (sm[1] !== undefined) inner.push(decodePdfLiteral(sm[1]));
          else if (sm[2] !== undefined) inner.push(decodePdfHex(sm[2]));
        }
        if (inner.length) pieces.push(inner.join(''));
      } else if (om[2] !== undefined) {
        pieces.push(decodePdfLiteral(om[2]));
      } else if (om[3] !== undefined) {
        pieces.push(decodePdfHex(om[3]));
      }
    }
    pieces.push('\n');
  }
  return pieces.join(' ');
}

function extractPdfText(buf) {
  const latin = buf.toString('latin1');
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pages = pageMatches ? pageMatches.length : null;
  const chunks = [];

  let pos = 0;
  let streamCount = 0;
  while (streamCount < 400) {
    const sIdx = latin.indexOf('stream', pos);
    if (sIdx === -1) break;
    let dataStart = sIdx + 6;
    if (latin[dataStart] === '\r' && latin[dataStart + 1] === '\n') dataStart += 2;
    else if (latin[dataStart] === '\n' || latin[dataStart] === '\r') dataStart += 1;
    else { pos = sIdx + 6; continue; }

    const eIdx = latin.indexOf('endstream', dataStart);
    if (eIdx === -1) break;
    pos = eIdx + 9;
    streamCount++;

    const dictHeader = latin.slice(Math.max(0, sIdx - 320), sIdx);
    const rawStream = buf.subarray(dataStart, eIdx);
    let content = '';
    if (/\/FlateDecode\b/.test(dictHeader)) {
      try {
        content = zlib.inflateSync(rawStream, { maxOutputLength: 4 * 1024 * 1024 }).toString('latin1');
      } catch {
        try { content = zlib.inflateRawSync(rawStream, { maxOutputLength: 4 * 1024 * 1024 }).toString('latin1'); } catch {}
      }
    } else if (!/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode/.test(dictHeader)) {
      content = rawStream.toString('latin1');
    }
    if (content && content.includes('BT')) {
      const t = extractTextFromPdfStream(content);
      if (t.trim()) chunks.push(t);
    }
  }

  if (!chunks.length && latin.includes('BT')) {
    const t = extractTextFromPdfStream(latin);
    if (t.trim()) chunks.push(t);
  }

  const text = chunks
    .join('\n')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\uFFFF]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, pages };
}

function guessAudioExt(mime, urlStr) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('wav')) return 'wav';
  if (m.includes('webm')) return 'webm';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('flac')) return 'flac';
  const u = String(urlStr || '').split('?')[0].toLowerCase();
  const ext = (u.match(/\.([a-z0-9]{2,5})$/) || [])[1];
  if (['ogg', 'opus', 'mp3', 'wav', 'webm', 'm4a', 'mp4', 'aac', 'flac'].includes(ext)) return ext;
  return 'ogg';
}

module.exports = [
  chat('gpt', 'Chat GPT', 'AI chat with automatic fallback (Gemini → Groq → OpenRouter).', t => extapis.askAI({ prompt: t })),
  chat('llama-3.3-70b-versatile', 'Llama 3.3 70B Chat', 'Llama 3.3 70B chat (auto-fallback across Groq, Gemini, OpenRouter).', t => extapis.askAI({ prompt: t, preferred: 'groq', useLlamaDefault: true })),
  chat('blackboxai', 'BlackboxAI Chat', 'Coding assistant chat (auto-fallback across Gemini, Groq, OpenRouter).', t => extapis.askAI({ prompt: t, system: 'You are a helpful expert coding assistant.', useLlamaDefault: true })),
  chat('gemini', 'Gemini Chat', 'Google Gemini chat (auto-fallback to Groq & OpenRouter if unavailable).', t => extapis.askAI({ prompt: t, preferred: 'gemini' })),
  T('openrouter', 'OpenRouter AI Chat', 'ai', 'OpenRouter chat (auto-fallback to Gemini & Groq if unavailable). Optional model param.', ['text', 'model'], async q => {
    need(q, 'text');
    return extapis.askAI({ prompt: q.text, preferred: 'openrouter', model: q.model || null });
  }),
  T('translate', 'Translate Text', 'ai', 'Translate text. to = language code (en, ur, hi...).', ['text', 'to'], async q => {
    need(q, 'text');
    const to = q.to || 'en';
    const d = (await axios.get('https://translate.googleapis.com/translate_a/single', { params: { client: 'gtx', sl: 'auto', tl: to, dt: 't', q: q.text }, timeout: 15000 })).data;
    if (!Array.isArray(d) || !Array.isArray(d[0])) fail('Translation failed', 502);
    return { from: d[2], to, text: d[0].map(x => x?.[0] || '').join('') };
  }),
  chat('summarize', 'AI Summarizer', 'Summarize long text (auto-fallback across Gemini, Groq, OpenRouter).', t => extapis.askAI({ prompt: t, system: 'Summarize the text in a few clear sentences. Reply in the same language as the text.', useLlamaDefault: true })),
  chat('grammar', 'AI Grammar Fix', 'Fix spelling and grammar (auto-fallback across Gemini, Groq, OpenRouter).', t => extapis.askAI({ prompt: t, system: 'Fix spelling and grammar. Return only the corrected text.', useLlamaDefault: true })),

  T('transcribe', 'Audio / Voice Transcribe', 'ai', 'Transcribe audio or WhatsApp voice notes (Urdu, English, Hindi, Arabic...) via Groq Whisper with Gemini fallback. Supports GET ?url=... or POST audioBase64.', ['url', 'lang', 'model'], async q => {
    let buf = null;
    let mime = String(q.__audioMime || 'audio/ogg').split(';')[0].trim().toLowerCase();
    let ext = 'ogg';

    if (Buffer.isBuffer(q.__audioBuf) && q.__audioBuf.length) {
      buf = q.__audioBuf;
      ext = guessAudioExt(mime, '');
    } else {
      need(q, 'url');
      const target = safeUrl(q.url);
      const MAX_AUDIO = 15 * 1024 * 1024;
      let res;
      try {
        res = await axios.get(target, {
          ...safeOpts,
          headers: { 'User-Agent': UA },
          responseType: 'arraybuffer',
          timeout: 25000,
          maxContentLength: MAX_AUDIO,
          maxBodyLength: MAX_AUDIO
        });
      } catch (e) {
        if (e.status) throw e;
        if (/maxContentLength|maxBodyLength/i.test(String(e.message || ''))) fail('Audio file exceeds maximum size of 15 MB', 413);
        fail(`Could not download audio (${e.message})`, 502);
      }
      buf = Buffer.from(res.data);
      if (!buf.length) fail('Audio file is empty', 400);
      if (buf.length > MAX_AUDIO) fail('Audio file exceeds maximum size of 15 MB', 413);
      mime = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      ext = guessAudioExt(mime, target);
      const validMime = /^(audio\/|video\/(mp4|webm|ogg)|application\/(ogg|octet-stream))/.test(mime);
      if (mime && !validMime) fail(`URL does not look like an audio file (got ${mime})`, 400);
      if (!mime || mime === 'application/octet-stream') mime = ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : ext === 'm4a' ? 'audio/mp4' : 'audio/ogg';
    }

    const dual = /^(1|true|yes|both|roman)$/i.test(String(q.dual || '').trim());
    const out = await extapis.transcribeAudioWithFallback({
      buf,
      mime,
      filename: `voice.${ext}`,
      lang: q.lang || '',
      model: q.model || '',
      dual
    });
    return {
      text: out.text,
      ...(dual ? { roman_urdu: out.roman_urdu || out.text, english: out.english || out.text } : {}),
      language: out.language,
      duration_seconds: out.duration_seconds,
      size_bytes: buf.length,
      provider: out.provider,
      model: out.model,
      fallback_used: !!out.fallback_used
    };
  }),

  T('pdfsummary', 'PDF AI Summarizer', 'ai', 'Download a PDF URL (max 10 MB, SSRF-protected), extract text, and return a clean bullet-point summary via AI fallback chain. Optional lang (en, ur, hi...).', ['url', 'lang'], async q => {
    need(q, 'url');
    const target = safeUrl(q.url);
    const MAX_PDF = 10 * 1024 * 1024;
    let res;
    try {
      res = await axios.get(target, {
        ...safeOpts,
        headers: { 'User-Agent': UA, Accept: 'application/pdf,*/*;q=0.8' },
        responseType: 'arraybuffer',
        timeout: 25000,
        maxContentLength: MAX_PDF,
        maxBodyLength: MAX_PDF
      });
    } catch (e) {
      if (e.status) throw e;
      if (/maxContentLength|maxBodyLength/i.test(String(e.message || ''))) fail('PDF exceeds maximum size of 10 MB', 413);
      fail(`Could not download PDF (${e.message})`, 502);
    }
    const buf = Buffer.from(res.data);
    if (!buf.length) fail('PDF file is empty', 400);
    if (buf.length > MAX_PDF) fail('PDF exceeds maximum size of 10 MB', 413);

    const ct = String(res.headers['content-type'] || '').toLowerCase();
    const hasMagic = buf.subarray(0, 8).toString('latin1').includes('%PDF-');
    if (!hasMagic && !ct.includes('pdf')) fail('URL does not point to a valid PDF file', 400);

    const reqLang = clean(q.lang || '').slice(0, 24);
    const { text, pages } = extractPdfText(buf);

    if (text.length >= 40) {
      const clipped = text.slice(0, 18000);
      const langInstr = reqLang ? `Reply in ${reqLang}.` : 'Reply in the same language as the document.';
      const ai = await extapis.askAI({
        system: `You are an expert document analyst. Summarize the provided PDF text into 5 to 10 crisp bullet points highlighting key facts, figures, and takeaways. ${langInstr}`,
        prompt: clipped
      });
      return {
        url: target,
        pages,
        size_bytes: buf.length,
        extracted_chars: text.length,
        truncated: text.length > 18000,
        summary: ai.answer,
        provider: ai.provider,
        model: ai.model,
        fallback_used: !!ai.fallback_used
      };
    }

    const gemOut = await extapis.summarizePdfWithGeminiFallback({ buf, lang: reqLang });
    return {
      url: target,
      pages,
      size_bytes: buf.length,
      extracted_chars: text.length,
      scanned_mode: true,
      summary: gemOut.summary,
      provider: gemOut.provider,
      model: gemOut.model,
      fallback_used: true
    };
  })
];
