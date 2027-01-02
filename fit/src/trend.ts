import { kst, round } from './lib/fields.mjs';
for (const panel of document.querySelectorAll<HTMLElement>('[data-series]')) {
  const data: [string, string, ...number[]][] = JSON.parse(panel.dataset.series!);
  const plot = panel.querySelector<HTMLElement>('.plot')!;
  const metric = panel.querySelector<HTMLSelectElement>('[data-metric]')!;
  const device = panel.querySelector<HTMLSelectElement>('[data-device]');
  let days = 0;
  function draw() {
    if(device?.selectedOptions[0]?.hasAttribute('data-assisted')){
      const assisted=device.selectedOptions[0].dataset.assisted==='true';
      metric.options[0].textContent=assisted?'최소 보조 무게':'최고 중량';
      const volume=metric.querySelector<HTMLOptionElement>('option[value="4"]')!;
      volume.disabled=volume.hidden=assisted;
      if(assisted&&metric.value==='4')metric.value='2';
    }
    const idx = Number(metric.value),
      unit = metric.selectedOptions[0].dataset.unit!;
    const cutoff = days ? kst(Date.now() - (days - 1) * 86400000).slice(0, 10) : '';
    const rows = data
      .filter((r) => r[0] >= cutoff && r[idx] != null && (!device?.value || device.value === r[1]))
      .map((r) => ({ time: r[0], t: Date.parse(r[0].length===10?r[0]:r[0]+'Z'), group: r[1], v: Number(r[idx]) }));
    const first = rows[0],
      last = rows.at(-1);
    const summary = panel.querySelector<HTMLElement>('[data-summary]')!;
    const legend = panel.querySelector<HTMLElement>('[data-legend]')!;
    plot.replaceChildren();
    legend.textContent = '';
    summary.textContent = '';
    if (!last) {
      plot.textContent = days ? '이 기간에 측정한 기록이 없습니다.' : '측정 기록이 없습니다.';
      return;
    }
    const groups = [...new Set(rows.map((r) => r.group))];
    const text = rows.length + '회 측정 · 최근 ' + last.v + ' ' + unit;
    summary.textContent = text;
    legend.textContent = groups.map((g) => (g === '인바디' ? '◆ ' : '● ') + (g || '공복')).join('   ');
    const w = Math.max(230, plot.clientWidth),
      L = 46,
      R = w - 13;
    const values = rows.map((r) => r.v),
      lo = Math.min(...values),
      hi = Math.max(...values),
      ratio = metric.selectedOptions[0].dataset.key === 'whtr',
      margin = Math.max((hi - lo) / 6, ratio ? 0.01 : 1);
    const x = (t: number) =>
      first.t === last.t ? (L + R) / 2 : L + ((R - L) * (t - first.t)) / (last.t - first.t);
    const y = (v: number) => 10 + ((hi + margin - v) * 126) / (hi - lo + 2 * margin);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + w + ' 166');
    svg.setAttribute('role', 'img');
    svg.setAttribute(
      'aria-label',
      metric.selectedOptions[0].textContent + ' 최근 ' + last.v + ' ' + unit,
    );
    function add(
      tag: string,
      attrs: Record<string, string | number>,
      label?: string,
      parent: Element = svg,
    ) {
      const el = document.createElementNS(svg.namespaceURI, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      if (label) el.textContent = label;
      parent.append(el);
      return el;
    }
    for (let i = 0; i <= 4; i++) {
      const v = hi + margin - ((hi - lo + margin * 2) * i) / 4;
      add('line', {
        x1: L,
        x2: R,
        y1: y(v),
        y2: y(v),
        stroke: 'var(--color-border)',
        'stroke-dasharray': '3 3',
      });
      add('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, String(ratio ? Math.round(v*1000)/1000 : round(v)));
    }
    const date = (d: string) => d.slice(0, 10).replaceAll('-', '.');
    if (first.t === last.t)
      add('text', { x: x(first.t), y: 159, 'text-anchor': 'middle' }, date(first.time));
    else {
      add('text', { x: L, y: 159 }, date(first.time));
      add('text', { x: R, y: 159, 'text-anchor': 'end' }, date(last.time));
    }
    for (const g of groups) {
      const group = rows.filter((r) => r.group === g),
        color = g === '인바디' ? 'var(--color-success)' : g === '직접 입력' ? 'var(--color-heading)' : 'var(--color-link)';
      add('polyline', {
        points: group.map((r) => x(r.t) + ',' + y(r.v)).join(' '),
        fill: 'none',
        stroke: color,
        'stroke-width': 2,
      });
      for (const r of group) {
        const cx = x(r.t),
          cy = y(r.v);
        const dot =
          g === '인바디'
            ? add('rect', {
                x: cx - 4,
                y: cy - 4,
                width: 8,
                height: 8,
                transform: 'rotate(45 ' + cx + ' ' + cy + ')',
                fill: color,
              })
            : add('circle', { cx, cy, r: 3.6, fill: color });
        add('title', {}, date(r.time) + ' ' + r.v + ' ' + unit, dot);
      }
    }
    if (rows.length === 1)
      add(
        'text',
        { x: x(first.t), y: y(first.v) - 14, 'text-anchor': 'middle', class: 'point' },
        first.v + ' ' + unit,
      );
    svg.addEventListener('pointermove', (e) => {
      const pos = e.clientX - svg.getBoundingClientRect().left;
      const nearest = rows.reduce((a, b) => (Math.abs(x(a.t) - pos) < Math.abs(x(b.t) - pos) ? a : b));
      summary.textContent = date(nearest.time) + ' · ' + nearest.v + ' ' + unit;
    });
    svg.addEventListener('pointerleave', () => (summary.textContent = text));
    plot.append(svg);
  }
  metric.onchange = draw;
  if (device) device.onchange = draw;
  const filters = panel.querySelectorAll<HTMLButtonElement>('[data-days]');
  for (const b of filters)
    b.onclick = () => {
      days = Number(b.dataset.days);
      for (const a of filters) a.setAttribute('aria-pressed', String(a === b));
      draw();
    };
  new ResizeObserver(draw).observe(plot);
}
