// Live VLM: camera/table analysis (image upload, webcam or simulated), results, auto-apply and the automation log.
import { api, esc } from '/shared/api.js';
import { badge, modeBadge, SERVICE_TEXT, setHtml, errorText } from '/admin/util.js';

export async function render(root, _param, ctx, alive) {
  let stream = null;
  let autoTimer = null;
  root.innerHTML = `
    <div class="page-head">
      <div><h1>Live VLM</h1><p>Analyse a dining-room camera frame: people per table, occupied tables, tables that need cleaning.</p></div>
    </div>
    <div id="vlm-banner"></div>
    <div class="split">
      <div class="stack">
        <section class="card">
          <div class="card-head"><h2>Scan</h2>
            <label class="check small-text"><input type="checkbox" id="vlm-auto-scan"> Auto-scan every 30 s</label>
          </div>
          <div class="form-row" style="align-items:flex-end">
            <label>Camera <input id="vlm-camera" value="Main dining room" maxlength="60"></label>
            <button type="button" id="vlm-sim">Run simulated scan</button>
          </div>
          <form id="vlm-upload" class="form-row" style="margin-top:0.85rem;align-items:flex-end">
            <label>Camera image <input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/gif" required></label>
            <button type="submit" class="secondary">Analyse image</button>
          </form>
          <div class="row" style="margin-top:0.85rem">
            <button type="button" class="secondary" id="vlm-cam-start">Use webcam</button>
            <button type="button" class="secondary" id="vlm-cam-snap" hidden>Capture and analyse</button>
            <button type="button" class="secondary" id="vlm-cam-stop" hidden>Stop webcam</button>
          </div>
          <video id="vlm-video" class="cam-preview" autoplay playsinline muted hidden></video>
          <img id="vlm-thumb" class="thumb" alt="Last analysed frame" hidden>
          <p class="message" role="status" id="vlm-msg" style="margin-top:0.75rem"></p>
        </section>
        <section class="card" id="vlm-result"><p class="empty">No scan yet. Run a simulated scan or upload a camera image.</p></section>
      </div>
      <aside class="stack">
        <section class="card">
          <h2>Automation</h2>
          <label class="check"><input type="checkbox" id="vlm-auto-apply"> Apply camera results to the floor automatically</label>
          <p class="hint">When on, a table the camera sees as empty but dirty is set to “Cleaning”, and a clean empty table back to “Available”. Off: results are shown only.</p>
        </section>
        <section class="card">
          <h2>Recent scans</h2>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Mode</th><th class="num">People</th><th class="num">Busy</th><th class="num">Dirty</th></tr></thead><tbody id="vlm-scans"></tbody></table></div>
        </section>
        <section class="card">
          <h2>Automation log</h2>
          <ul class="alert-list" id="vlm-log"></ul>
        </section>
      </aside>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const msg = $('vlm-msg');
  const say = (text, kind = 'info') => { msg.textContent = text; msg.dataset.kind = kind; };

  const banner = (ai) => {
    const v = ai?.vlm || {};
    $('vlm-banner').innerHTML = v.mode === 'live'
      ? `<div class="banner live"><strong>Live mode.</strong> Frames are sent to ${esc(v.model || 'the configured model')}${v.provider ? ` at ${esc(v.provider)}` : ''}.</div>`
      : `<div class="banner simulation"><strong>Simulation mode.</strong> No vision model is configured, so scans produce realistic sample results from tonight's bookings. Set VLM_API_KEY, VLM_MODEL and VLM_BASE_URL in .env and restart to analyse real frames.</div>`;
  };

  const drawResult = (s) => {
    const sum = s.summary || {};
    $('vlm-result').innerHTML = `
      <div class="card-head"><h2>Result · ${esc(s.camera)}</h2><span class="row">${modeBadge(s.mode, s.model)}<span class="muted small-text">${esc(s.scannedAt)}</span></span></div>
      ${s.note ? `<p class="hint" style="margin:-0.25rem 0 0.75rem">${esc(s.note)}</p>` : ''}
      <div class="kpi-grid">
        ${tile('People seen', sum.people, `${sum.expectedPeople} expected from bookings`)}
        ${tile('Occupied tables', sum.occupiedTables, `${sum.tablesSeen} tables seen`)}
        ${tile('Need cleaning', sum.cleaningTables, 'Empty but not cleared')}
        ${tile('Mismatches', sum.mismatches, 'Camera vs bookings')}
      </div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Table</th><th>Zone</th><th class="num">People</th><th class="num">Expected</th><th>Seen as</th><th>Matches bookings</th><th class="num">Confidence</th><th>Floor status</th></tr></thead>
      <tbody>${(s.observations || []).map((o) => `<tr><td><strong>${esc(o.label)}</strong></td><td>${esc(o.zone || '')}</td><td class="num">${o.people}</td><td class="num">${o.expectedPeople ?? '—'}</td>
        <td>${o.occupied ? badge('seated', 'Occupied') : o.needsCleaning ? badge('cleaning', 'Needs cleaning') : badge('free', 'Empty')}</td>
        <td>${o.matches === false ? '<span class="bad">✗ Mismatch</span>' : o.matches === true ? '<span class="ok">✓ Yes</span>' : '—'}</td>
        <td class="num">${o.confidence != null ? `${Math.round(o.confidence * 100)}%` : '—'}</td>
        <td>${o.serviceStatus ? badge(o.serviceStatus, SERVICE_TEXT[o.serviceStatus] || o.serviceStatus) : '—'}</td></tr>`).join('')
        || '<tr><td colspan="8" class="empty">No tables recognised in this frame.</td></tr>'}</tbody></table></div>
      <h3 style="margin-top:1rem">Applied automatically</h3>
      ${(s.applied || []).length ? `<ul class="alert-list">${s.applied.map((a) => `<li class="alert info"><div class="alert-title">${esc(a.label)} <span class="tag">${esc(a.change)}</span></div><p>${esc(a.message)}</p></li>`).join('')}</ul>`
        : `<p class="empty">${s.autoApply ? 'Nothing needed changing.' : 'Auto-apply is off, so the floor was not changed.'}</p>`}`;
  };

  const loadSide = async () => {
    try {
      const [latest, log] = await Promise.all([api('/api/admin/vlm/latest'), api('/api/admin/automation/log?limit=30')]);
      if (!alive()) return;
      setHtml($('vlm-scans'), latest.scans.length ? latest.scans.map((s) => `<tr><td>${esc(s.at)}</td><td>${badge(s.mode === 'live' ? 'live' : 'simulation', s.mode === 'live' ? 'Live' : 'Simulation')}</td>
        <td class="num">${s.people}</td><td class="num">${s.occupied}</td><td class="num">${s.cleaning}</td></tr>`).join('')
        : '<tr><td colspan="5" class="empty">No scans yet.</td></tr>');
      setHtml($('vlm-log'), log.events.length ? log.events.map((e) => `<li class="alert info"><div class="alert-title"><span class="tag">${esc(e.kind)}</span> <span class="muted small-text">${esc(e.time)}</span></div><p>${esc(e.message)}</p></li>`).join('')
        : '<li class="empty">No automatic actions yet.</li>');
    } catch (err) {
      if (alive()) ctx.toast(errorText(err), 'error');
    }
  };

  const camera = () => $('vlm-camera').value.trim() || 'Main dining room';
  const done = async (scan) => {
    if (!alive()) return;
    drawResult(scan);
    say(`Scan finished: ${scan.summary.people} ${scan.summary.people === 1 ? 'person' : 'people'} at ${scan.summary.occupiedTables} ${scan.summary.occupiedTables === 1 ? 'table' : 'tables'}${scan.applied?.length ? `, ${scan.applied.length} floor ${scan.applied.length === 1 ? 'change' : 'changes'} applied` : ''}.`, 'success');
    await loadSide();
  };

  const simulate = async (btn) => {
    if (btn) btn.disabled = true;
    say('Scanning…');
    try {
      await done(await api('/api/admin/vlm/simulate', { method: 'POST', body: { camera: camera() } }));
    } catch (err) {
      say(errorText(err), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  // Multipart upload: fetch directly (api() would force JSON headers).
  const upload = async (blob, filename) => {
    const fd = new FormData();
    fd.append('image', blob, filename);
    fd.append('camera', camera());
    say('Analysing image…');
    const thumb = $('vlm-thumb');
    if (thumb.src) URL.revokeObjectURL(thumb.src);
    thumb.src = URL.createObjectURL(blob);
    thumb.hidden = false;
    const res = await fetch('/api/admin/vlm/analyze', { method: 'POST', body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    await done(data);
  };

  // Settings
  try {
    const settings = await api('/api/admin/automation/settings');
    $('vlm-auto-apply').checked = !!settings.autoApplyVlm;
  } catch (err) {
    ctx.toast(errorText(err), 'error');
  }
  banner(ctx.ai);
  api('/api/ai/status').then((ai) => { if (alive()) { ctx.applyAiStatus(ai); banner(ai); } }).catch(() => {});
  await loadSide();
  ctx.every(loadSide, 15000);
  // Stop the webcam and auto-scan when the user leaves the section.
  ctx.onLeave(cleanup);

  $('vlm-auto-apply').addEventListener('change', async (e) => {
    try {
      const s = await api('/api/admin/automation/settings', { method: 'POST', body: { autoApplyVlm: e.target.checked } });
      e.target.checked = !!s.autoApplyVlm;
      ctx.toast(`Auto-apply is ${s.autoApplyVlm ? 'on' : 'off'}.`);
    } catch (err) {
      e.target.checked = !e.target.checked;
      ctx.toast(errorText(err), 'error');
    }
  });
  $('vlm-sim').addEventListener('click', (e) => simulate(e.currentTarget));
  $('vlm-auto-scan').addEventListener('change', (e) => {
    clearInterval(autoTimer);
    autoTimer = null;
    if (e.target.checked) {
      autoTimer = setInterval(() => simulate(), 30000);
      simulate();
    }
  });
  $('vlm-upload').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = e.target.image.files[0];
    if (!file) return;
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      await upload(file, file.name);
    } catch (err) {
      say(errorText(err), 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Webcam
  const video = $('vlm-video');
  $('vlm-cam-start').addEventListener('click', async () => {
    if (!navigator.mediaDevices?.getUserMedia) { say('This browser cannot open a webcam here. Upload an image instead.', 'error'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
      video.srcObject = stream;
      video.hidden = false;
      $('vlm-cam-start').hidden = true;
      $('vlm-cam-snap').hidden = false;
      $('vlm-cam-stop').hidden = false;
      say('Webcam on. Press “Capture and analyse”.');
    } catch (err) {
      say(`Webcam not available (${err.name || 'blocked'}). Upload an image or run a simulated scan instead.`, 'error');
    }
  });
  $('vlm-cam-snap').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!stream || !video.videoWidth) { say('The webcam is still starting. Try again in a second.', 'error'); return; }
    btn.disabled = true;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      await upload(blob, 'webcam.jpg');
    } catch (err) {
      say(errorText(err), 'error');
    } finally {
      btn.disabled = false;
    }
  });
  const stopCam = () => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    video.hidden = true;
    $('vlm-cam-start').hidden = false;
    $('vlm-cam-snap').hidden = true;
    $('vlm-cam-stop').hidden = true;
  };
  $('vlm-cam-stop').addEventListener('click', stopCam);
  function cleanup() {
    clearInterval(autoTimer);
    autoTimer = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }
}

function tile(label, value, sub) {
  return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value ?? 0)}</div><div class="kpi-sub">${esc(sub)}</div></div>`;
}
