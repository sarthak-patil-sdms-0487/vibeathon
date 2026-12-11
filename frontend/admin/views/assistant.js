// AI manager assistant: chat about tonight's floor, bookings, money and alerts.
import { api, esc } from '/shared/api.js';
import { modeLabel, errorText } from '/admin/util.js';

const CHIPS = ['Which tables are free?', 'Who is late?', 'Wait for 4?', 'Revenue this week', 'How busy tomorrow?', 'Any alerts?'];
const history = []; // kept while the page is open, so switching sections keeps the chat

export async function render(root, _param, ctx) {
  root.innerHTML = `
    <div class="page-head">
      <div><h1>AI assistant</h1><p>Ask about tables, bookings, waits, money or alerts. Answers use live data from the restaurant.</p></div>
      <button type="button" class="secondary small" id="as-clear">Clear chat</button>
    </div>
    <section class="card">
      <div class="row" id="as-chips" style="margin-bottom:0.85rem">${CHIPS.map((c) => `<button type="button" class="chip" data-q="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="chat" id="as-chat" aria-live="polite"></div>
      <form class="chat-form" id="as-form">
        <label class="visually-hidden" for="as-input">Message</label>
        <input id="as-input" name="message" maxlength="500" autocomplete="off" placeholder="Ask a question, e.g. “Where can I seat 6 at 20:00?”" required>
        <button type="submit">Send</button>
      </form>
      <p class="hint" id="as-mode"></p>
    </section>`;

  const chat = document.getElementById('as-chat');
  const input = document.getElementById('as-input');
  const llm = ctx.ai?.llm;
  document.getElementById('as-mode').textContent = llm?.mode === 'live'
    ? `Live mode: answers come from ${llm.model}.`
    : 'Simulation mode: answers are worked out from the live data by built-in rules. Add LLM_* settings to .env for a language model.';

  const bubble = (m) => {
    const div = document.createElement('div');
    div.className = `msg ${m.role}${m.pending ? ' pending' : ''}`;
    div.textContent = m.content;
    if (m.role === 'assistant' && !m.pending) {
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = `${modeLabel(m.mode, m.model)}${m.note ? ` · ${m.note}` : ''}`;
      div.append(meta);
    }
    return div;
  };
  const drawAll = () => {
    chat.replaceChildren(...(history.length ? history.map(bubble) : [Object.assign(document.createElement('p'), { className: 'empty', textContent: 'Pick a quick question or type your own.' })]));
    chat.scrollTop = chat.scrollHeight;
  };
  drawAll();

  let busy = false;
  const ask = async (text) => {
    const message = text.trim();
    if (!message || busy) return;
    busy = true;
    const prior = history.map(({ role, content }) => ({ role, content })).slice(-10);
    history.push({ role: 'user', content: message });
    const pending = { role: 'assistant', content: 'Thinking…', pending: true };
    history.push(pending);
    drawAll();
    try {
      const data = await api('/api/admin/ai/assistant', { method: 'POST', body: { message, history: prior } });
      Object.assign(pending, { content: data.reply, mode: data.mode, model: data.model, note: data.note, pending: false });
    } catch (err) {
      Object.assign(pending, { content: `Sorry, that failed: ${errorText(err)}`, mode: 'simulation', pending: false });
    } finally {
      busy = false;
      if (document.body.contains(chat)) drawAll();
    }
  };

  document.getElementById('as-chips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-q]');
    if (b) ask(b.dataset.q);
  });
  document.getElementById('as-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value;
    input.value = '';
    ask(text);
  });
  document.getElementById('as-clear').addEventListener('click', () => { history.length = 0; drawAll(); input.focus(); });
  input.focus({ preventScroll: true });
}
