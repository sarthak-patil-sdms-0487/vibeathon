// Hand-written inline SVG charts (no libraries), following the dataviz rules:
// one y-axis, 2px lines, columns <= 24px with 4px rounded tops, 2px gaps,
// hairline grid, legend for 2+ series, hover/focus tooltip, and a table view.
import { esc } from '/shared/api.js';

export const SERIES = ['#257de0', '#f47230']; // validated pair (blue, orange)
const GRID = '#e7e7e7';
const AXIS = '#c2c2c2';
const SURFACE = '#ffffff';

// Clean axis ticks covering [min, max].
function niceTicks(min, max, count = 4) {
  if (max === min) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const start = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = start; v < max + step * 0.999; v += step) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

// Rounded data end (top), square at the baseline.
function columnPath(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

function legendHtml(series, kind) {
  if (series.length < 2) return '';
  return `<div class="chart-legend">${series.map((s) => `<span class="key">${kind === 'line'
    ? `<span class="line-key" style="background:${s.color}"></span>`
    : `<span class="swatch" style="background:${s.color}"></span>`}${esc(s.name)}</span>`).join('')}</div>`;
}

function tableHtml(spec) {
  const head = `<tr><th>${esc(spec.labelName || 'Label')}</th>${spec.series.map((s) => `<th class="num">${esc(s.name)}</th>`).join('')}</tr>`;
  const rows = spec.labels.map((label, i) => `<tr><td>${esc(spec.tipTitle ? spec.tipTitle(i) : label)}</td>${spec.series
    .map((s) => `<td class="num">${esc(spec.format(s.values[i]))}</td>`).join('')}</tr>`).join('');
  return `<details class="chart-table"><summary>Show as table</summary><div class="table-wrap"><table class="data-table"><thead>${head}</thead><tbody>${rows}</tbody></table></div></details>`;
}

// Tooltip DOM is built with textContent (labels can come from user data).
function showTip(tip, wrap, title, rows, anchorX, anchorY) {
  tip.replaceChildren();
  const t = document.createElement('div');
  t.className = 'tip-title';
  t.textContent = title;
  tip.append(t);
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'tip-row';
    const key = document.createElement('span');
    key.className = 'line-key';
    key.style.background = r.color;
    const val = document.createElement('strong');
    val.textContent = r.value;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = r.name;
    row.append(key, val, name);
    tip.append(row);
  }
  tip.hidden = false;
  const w = wrap.clientWidth;
  const tw = tip.offsetWidth;
  let left = anchorX + 12;
  if (left + tw > w) left = anchorX - tw - 12;
  tip.style.left = `${Math.max(0, left)}px`;
  tip.style.top = `${Math.max(0, anchorY - 10)}px`;
}

// Mount a chart into el. spec: { type: 'line'|'columns', labels, series:[{name,color,values}],
// format(v), tickFormat(v), tipTitle(i), xLabel(i), height, capLabels, labelName, ariaLabel }
export function mountChart(el, spec) {
  el._spec = spec;
  el._w = 0;
  draw(el);
  if (!el._ro && 'ResizeObserver' in window) {
    el._ro = new ResizeObserver(() => { if (el.clientWidth && el.clientWidth !== el._w) draw(el); });
    el._ro.observe(el);
  }
}

function draw(el) {
  const spec = el._spec;
  const width = Math.max(280, el.clientWidth || 600);
  el._w = el.clientWidth;
  const svg = spec.type === 'line' ? lineSvg(spec, width) : columnSvg(spec, width);
  el.innerHTML = `${legendHtml(spec.series, spec.type)}<div class="chart">${svg.markup}<div class="chart-tip" hidden></div></div>${spec.noTable ? "" : tableHtml(spec)}`;
  svg.wire(el.querySelector('.chart'));
}

function frame(spec, width, margin) {
  const height = spec.height || 220;
  const values = spec.series.flatMap((s) => s.values.map(Number));
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const ticks = niceTicks(lo, hi);
  const min = ticks[0];
  const max = ticks[ticks.length - 1];
  const iw = width - margin.l - margin.r;
  const ih = height - margin.t - margin.b;
  const y = (v) => margin.t + ih - ((v - min) / (max - min || 1)) * ih;
  const tf = spec.tickFormat || spec.format;
  const grid = ticks.map((t) => `<line x1="${margin.l}" x2="${width - margin.r}" y1="${y(t)}" y2="${y(t)}" stroke="${t === 0 ? AXIS : GRID}" stroke-width="1" shape-rendering="crispEdges"/>
    <text x="${margin.l - 8}" y="${y(t) + 4}" text-anchor="end">${esc(tf(t))}</text>`).join('');
  return { height, iw, ih, y, grid };
}

function xLabels(spec, xs, baseY, minGap) {
  const n = spec.labels.length;
  const every = Math.max(1, Math.ceil(minGap / Math.max(1, (xs[1] ?? xs[0] + minGap) - xs[0])));
  return spec.labels.map((l, i) => (i % every === 0 || (i === n - 1 && (n - 1) % every >= every / 2))
    ? `<text x="${xs[i]}" y="${baseY + 16}" text-anchor="middle">${esc(spec.xLabel ? spec.xLabel(i) : l)}</text>` : '').join('');
}

function lineSvg(spec, width) {
  const m = { t: 14, r: 64, b: 26, l: 56 };
  const f = frame(spec, width, m);
  const n = spec.labels.length;
  const x = (i) => m.l + (n === 1 ? f.iw / 2 : (i * f.iw) / (n - 1));
  const xs = spec.labels.map((_, i) => x(i));
  const lines = spec.series.map((s) => {
    const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${f.y(v).toFixed(1)}`).join('');
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');
  // End dots with a surface ring, and end labels only if they sit well apart.
  const ends = spec.series.map((s) => ({ s, y: f.y(s.values[n - 1]) }));
  const apart = ends.every((a, i) => ends.every((b, j) => i === j || Math.abs(a.y - b.y) >= 16));
  const endMarks = ends.map(({ s, y }) => `<circle cx="${x(n - 1)}" cy="${y}" r="4" fill="${s.color}" stroke="${SURFACE}" stroke-width="2"/>${apart
    ? `<text class="end-label" x="${x(n - 1) + 9}" y="${y + 4}">${esc(s.name)}</text>` : ''}`).join('');
  const baseY = f.height - m.b;
  const markup = `<svg viewBox="0 0 ${width} ${f.height}" width="${width}" height="${f.height}" role="img" tabindex="0" aria-label="${esc(spec.ariaLabel || '')}">
    <g class="ticks">${f.grid}${xLabels(spec, xs, baseY, 64)}</g>
    <line class="crosshair" x1="0" x2="0" y1="${m.t}" y2="${baseY}" stroke="#9a9a9a" stroke-width="1" visibility="hidden"/>
    ${lines}${endMarks}
    <g class="hover-dots"></g>
    <rect class="hit" x="${m.l - 8}" y="${m.t}" width="${f.iw + 16}" height="${f.ih}" fill="transparent"/>
  </svg>`;
  return {
    markup,
    wire(wrap) {
      const svgEl = wrap.querySelector('svg');
      const tip = wrap.querySelector('.chart-tip');
      const cross = svgEl.querySelector('.crosshair');
      const dots = svgEl.querySelector('.hover-dots');
      let current = n - 1;
      const show = (i) => {
        current = i;
        cross.setAttribute('x1', xs[i]);
        cross.setAttribute('x2', xs[i]);
        cross.setAttribute('visibility', 'visible');
        dots.innerHTML = spec.series.map((s) => `<circle cx="${xs[i]}" cy="${f.y(s.values[i])}" r="4" fill="${s.color}" stroke="${SURFACE}" stroke-width="2"/>`).join('');
        const scale = svgEl.getBoundingClientRect().width / width || 1;
        showTip(tip, wrap, spec.tipTitle ? spec.tipTitle(i) : spec.labels[i],
          spec.series.map((s) => ({ color: s.color, name: s.name, value: spec.format(s.values[i]) })),
          xs[i] * scale, m.t * scale);
      };
      const hide = () => { cross.setAttribute('visibility', 'hidden'); dots.innerHTML = ''; tip.hidden = true; };
      svgEl.addEventListener('pointermove', (e) => {
        const r = svgEl.getBoundingClientRect();
        const px = ((e.clientX - r.left) / r.width) * width;
        let best = 0;
        xs.forEach((v, i) => { if (Math.abs(v - px) < Math.abs(xs[best] - px)) best = i; });
        show(best);
      });
      svgEl.addEventListener('pointerleave', hide);
      svgEl.addEventListener('focus', () => show(current));
      svgEl.addEventListener('blur', hide);
      svgEl.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') { show(Math.min(n - 1, current + 1)); e.preventDefault(); }
        if (e.key === 'ArrowLeft') { show(Math.max(0, current - 1)); e.preventDefault(); }
      });
    },
  };
}

function columnSvg(spec, width) {
  const m = { t: 18, r: 8, b: 26, l: 56 };
  const f = frame(spec, width, m);
  const n = spec.labels.length;
  const k = spec.series.length;
  const band = f.iw / n;
  const barW = Math.max(3, Math.min(24, (band * 0.72 - (k - 1) * 2) / k));
  const groupW = barW * k + (k - 1) * 2;
  const xs = spec.labels.map((_, i) => m.l + band * i + band / 2);
  const base = f.y(0);
  const bars = spec.labels.map((_, i) => spec.series.map((s, j) => {
    const v = Number(s.values[i]) || 0;
    const x0 = xs[i] - groupW / 2 + j * (barW + 2);
    const top = f.y(Math.max(v, 0));
    const h = Math.abs(f.y(v) - base);
    const cap = spec.capLabels && k === 1 && v
      ? `<text class="cap-label" x="${x0 + barW / 2}" y="${top - 5}" text-anchor="middle">${esc((spec.capFormat || spec.format)(v))}</text>` : '';
    return `<path class="bar" data-i="${i}" d="${columnPath(x0, top, barW, h)}" fill="${s.color}"/>${cap}`;
  }).join('')).join('');
  const hits = spec.labels.map((_, i) => `<rect class="hit" data-i="${i}" x="${m.l + band * i}" y="${m.t}" width="${band}" height="${f.ih}" fill="transparent" tabindex="-1"/>`).join('');
  const baseY = f.height - m.b;
  const markup = `<svg viewBox="0 0 ${width} ${f.height}" width="${width}" height="${f.height}" role="img" tabindex="0" aria-label="${esc(spec.ariaLabel || '')}">
    <g class="ticks">${f.grid}${xLabels(spec, xs, baseY, 40)}</g>
    ${bars}${hits}
  </svg>`;
  return {
    markup,
    wire(wrap) {
      const svgEl = wrap.querySelector('svg');
      const tip = wrap.querySelector('.chart-tip');
      let current = 0;
      const show = (i) => {
        current = i;
        svgEl.querySelectorAll('.bar').forEach((b) => b.classList.toggle('dim', Number(b.dataset.i) !== i));
        const scale = svgEl.getBoundingClientRect().width / width || 1;
        showTip(tip, wrap, spec.tipTitle ? spec.tipTitle(i) : spec.labels[i],
          spec.series.map((s) => ({ color: s.color, name: s.name, value: spec.format(s.values[i]) })),
          xs[i] * scale + (groupW / 2) * scale, m.t * scale);
      };
      const hide = () => { svgEl.querySelectorAll('.bar.dim').forEach((b) => b.classList.remove('dim')); tip.hidden = true; };
      svgEl.querySelectorAll('.hit').forEach((h) => h.addEventListener('pointerenter', () => show(Number(h.dataset.i))));
      svgEl.addEventListener('pointerleave', hide);
      svgEl.addEventListener('focus', () => show(current));
      svgEl.addEventListener('blur', hide);
      svgEl.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') { show(Math.min(n - 1, current + 1)); e.preventDefault(); }
        if (e.key === 'ArrowLeft') { show(Math.max(0, current - 1)); e.preventDefault(); }
      });
    },
  };
}
