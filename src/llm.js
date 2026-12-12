// Client LLM minimal : Ollama / LM Studio / OpenAI / OpenRouter (API "OpenAI-compatible") et Anthropic.
// Le LLM ne joue jamais aux échecs : il reçoit les faits calculés par Stockfish (voir facts.js)
// et se contente de les expliquer.

const KEY = 'chess-analyzer.llm.v1';

export const PRESETS = {
  ollama: { label: 'Ollama (local, gratuit)', kind: 'openai', url: 'http://localhost:11434/v1', model: 'qwen3:8b', key: '' },
  lmstudio: { label: 'LM Studio (local, gratuit)', kind: 'openai', url: 'http://localhost:1234/v1', model: '', key: '' },
  openai: { label: 'OpenAI (clé API)', kind: 'openai', url: 'https://api.openai.com/v1', model: '', key: '' },
  openrouter: { label: 'OpenRouter (clé API)', kind: 'openai', url: 'https://openrouter.ai/api/v1', model: '', key: '' },
  anthropic: { label: 'Anthropic Claude (clé API)', kind: 'anthropic', url: 'https://api.anthropic.com', model: 'claude-haiku-5-5', key: '' },
  custom: { label: 'Autre (compatible OpenAI)', kind: 'openai', url: '', model: '', key: '' },
};

export function defaultSettings() {
  return { preset: 'ollama', ...PRESETS.ollama };
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaultSettings(), ...JSON.parse(raw) };
  } catch {}
  return defaultSettings();
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

export const isConfigured = (s) => !!(s && s.url && s.model && (s.kind !== 'anthropic' || s.key));

export const SYSTEM_PROMPT = `Tu es un entraîneur d'échecs pédagogue. Tu commentes une partie à l'aide de données calculées par le moteur Stockfish, fournies dans le message sous « CONTEXTE ».

Règles strictes :
- Tu ne calcules rien toi-même : appuie-toi uniquement sur les coups, lignes et évaluations du CONTEXTE. N'invente jamais un coup, une évaluation ou une variante.
- Écris les coups en notation anglaise (SAN), exactement comme dans le CONTEXTE (par exemple Qb8+, Nxd7, O-O). Ne cite que des coups présents dans le CONTEXTE.
- Si la question porte sur une ligne ou une position absente du CONTEXTE, dis que tu n'as pas cette donnée et suggère de jouer ce coup sur l'échiquier : l'application l'analysera avec Stockfish.
- Explique les idées avec des notions simples (pièce en prise, menace de mat, matériel, sécurité du roi, activité des pièces), seulement si les données les appuient. Si tu ne connais pas la cause d'une erreur, dis-le : donne le fait (évaluation, meilleure suite) sans inventer d'explication.
- Une évaluation de 1.0 correspond à environ un pion d'avantage.
- Réponds en français, en 4 à 8 phrases courtes, sans titres ni listes à puces.`;

// Retire les passages de "réflexion" des modèles qui les écrivent dans la réponse (<think>...</think>).
export function stripThink(text) {
  let out = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const open = out.indexOf('<think>');
  let thinking = false;
  if (open >= 0) {
    out = out.slice(0, open);
    thinking = true;
  }
  return { text: out.replace(/^\s+/, ''), thinking };
}

function explainNetworkError(s) {
  const local = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(s.url);
  let msg = `Impossible de joindre le modèle (${s.url}).`;
  if (local) {
    msg += ' Vérifie que le serveur local est lancé (Ollama, LM Studio).';
    if (location.protocol === 'file:') {
      msg +=
        " Comme tu as ouvert la page par double-clic, Ollama refuse la requête par défaut : définis la variable d'environnement OLLAMA_ORIGINS=* puis relance Ollama (ou lance l'appli avec npm run dev).";
    }
  } else {
    msg += ' Vérifie ta connexion, l\'adresse et la clé API.';
  }
  return msg;
}

async function* sseLines(res, signal) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      if (signal && signal.aborted) return;
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) yield line;
      }
    }
    if (buf.trim()) yield buf.trim();
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
}

async function post(s, url, headers, body, signal) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new Error(explainNetworkError(s));
  }
  if (!res.ok) {
    let t = '';
    try {
      t = (await res.text()).slice(0, 300);
    } catch {}
    throw new Error(`Le serveur a répondu ${res.status}${t ? ' : ' + t : ''}`);
  }
  return res;
}

// messages : [{role:'user'|'assistant', content}] ; onText reçoit le texte complet à chaque morceau.
export async function streamChat(s, system, messages, { onText, signal } = {}) {
  let full = '';
  const push = (t) => {
    full += t;
    if (onText) onText(full);
  };
  const base = s.url.replace(/\/+$/, '');

  if (s.kind === 'anthropic') {
    const res = await post(
      s,
      `${base}/v1/messages`,
      { 'x-api-key': s.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      { model: s.model, max_tokens: 700, temperature: 0.3, system, messages, stream: true },
      signal,
    );
    for await (const line of sseLines(res, signal)) {
      if (!line.startsWith('data:')) continue;
      try {
        const ev = JSON.parse(line.slice(5));
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.text) push(ev.delta.text);
        else if (ev.type === 'error') throw new Error((ev.error && ev.error.message) || 'Erreur Anthropic');
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
    return full;
  }

  const msgs = [{ role: 'system', content: system }, ...messages];
  // Les modèles Qwen3 "réfléchissent" longtemps par défaut : on le désactive (réponse plus rapide).
  if (/qwen3/i.test(s.model) && msgs[msgs.length - 1].role === 'user') {
    msgs[msgs.length - 1] = { ...msgs[msgs.length - 1], content: msgs[msgs.length - 1].content + '\n/no_think' };
  }
  const res = await post(
    s,
    `${base}/chat/completions`,
    s.key ? { Authorization: `Bearer ${s.key}` } : {},
    { model: s.model, messages: msgs, stream: true, temperature: 0.3, max_tokens: 900 },
    signal,
  );
  for await (const line of sseLines(res, signal)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') break;
    try {
      const ev = JSON.parse(data);
      if (ev.error) throw new Error(ev.error.message || String(ev.error));
      const d = ev.choices && ev.choices[0] && ev.choices[0].delta;
      if (d && d.content) push(d.content);
    } catch (e) {
      if (e instanceof SyntaxError) continue;
      throw e;
    }
  }
  return full;
}

// Mise en forme minimale (gras et sauts de ligne) d'une réponse, après échappement HTML.
export function renderAnswer(text) {
  const esc = text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return esc.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');
}
