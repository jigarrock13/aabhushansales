import { html, useState, useRef, useEffect } from './ui.js';
import { rs, short } from './format.js';

const nice = (max) => { if (!max) return 1; const p = 10 ** Math.floor(Math.log10(max)); return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((m) => m >= max); };

/**
 * Stacked columns. bars: [{ key, label, tick, parts: [paise per series] }], series: [{ name, tone }]
 * Tap a column to read it; the table holds every number.
 */
export function Columns({ bars, series, caption }) {
  const box = useRef(), [width, setWidth] = useState(340), [at, setAt] = useState(null), [table, setTable] = useState(false);
  useEffect(() => { const o = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width))); o.observe(box.current); return () => o.disconnect(); }, []);
  const H = 168, top = 8, base = H - 24, left = 40, total = (b) => b.parts.reduce((a, x) => a + x, 0);
  const max = nice(Math.max(...bars.map(total), 0)), y = (v) => base - (v / max) * (base - top), slot = (width - left) / bars.length, w = Math.min(24, slot - 2 > 4 ? slot * 0.72 : slot - 2);
  const i = at ?? bars.length - 1, cur = bars[i];
  const pick = (e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(bars.length - 1, Math.floor((e.clientX - r.left - left) / slot)))); };
  const key = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); setAt(Math.max(0, Math.min(bars.length - 1, i + d))); } };
  return html`<figure class="chart"><figcaption aria-live="polite"><span class="chart-when">${cur.label}</span><span class="chart-total">${rs(total(cur))}</span></figcaption>
    ${series.length > 1 && html`<ul class="legend">${series.map((s, k) => html`<li><i class=${s.tone}></i><span>${s.name}</span><b>${rs(cur.parts[k])}</b></li>`)}</ul>`}
    <div ref=${box}>${table
      ? html`<div class="table-wrap"><table><thead><tr><th>Period</th>${series.map((s) => html`<th>${series.length > 1 ? s.name : 'Sales'}</th>`)}</tr></thead><tbody>${bars.map((b) => html`<tr><th>${b.label}</th>${b.parts.map((p) => html`<td>${rs(p)}</td>`)}</tr>`)}</tbody></table></div>`
      : html`<svg width=${width} height=${H} role="img" aria-label=${caption} tabindex="0" onClick=${pick} onPointerMove=${(e) => e.pressure > 0 && pick(e)} onKeyDown=${key}>
        ${[0, 0.5, 1].map((f) => html`<g><line class="grid" x1=${left} x2=${width} y1=${y(max * f)} y2=${y(max * f)} /><text class="tick" x=${left - 8} y=${y(max * f) + 4} text-anchor="end">${f ? short(max * f) : '0'}</text></g>`)}
        ${bars.map((b, n) => {
          const x = left + slot * n + (slot - w) / 2; let up = 0; const last = b.parts.findLastIndex((p) => p > 0);
          return html`<g class=${n === i ? 'col on' : 'col'}>${b.parts.map((p, k) => {
            if (!p) return null;
            const y0 = y(up), y1 = y(up + p); up += p;
            const h = Math.max(1.5, y0 - y1 - (k === last ? 0 : 2)), t = y0 - h, r = k === last ? Math.min(4, h, w / 2) : 0;
            return html`<path class=${series[k].tone} d=${`M${x} ${y0}V${t + r}Q${x} ${t} ${x + r} ${t}H${x + w - r}Q${x + w} ${t} ${x + w} ${t + r}V${y0}Z`} />`;
          })}${b.tick && html`<text class="tick" x=${x + w / 2} y=${H - 6} text-anchor="middle">${b.tick}</text>`}</g>`;
        })}</svg>`}</div>
    <button class="text-btn" onClick=${() => setTable(!table)}>${table ? 'Show chart' : 'Show as table'}</button></figure>`;
}
