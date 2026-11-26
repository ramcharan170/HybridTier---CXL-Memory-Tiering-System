// Pure Dark Monochromatic Telemetry Palette
// White, silver-slate, cool cyan, graphite, steel
const palette = ['#ffffff', '#94a3b8', '#38bdf8', '#64748b', '#cbd5e1', '#475569'];

const chartInstances = new Map();

export function chart(container, id, title, series, shift = 0, options = {}) {
  let instance = chartInstances.get(id);

  if (!instance || instance.container !== container) {
    const article = document.createElement('article');
    article.className = 'panel chart-panel';
    article.id = 'chart-' + id;

    const header = document.createElement('div');
    header.className = 'chart-header';
    const heading = document.createElement('h3');
    heading.textContent = title;
    const valueBadge = document.createElement('span');
    valueBadge.className = 'chart-badge';
    valueBadge.id = 'badge-' + id;
    header.append(heading, valueBadge);

    const canvas = document.createElement('canvas');
    canvas.width = 560;
    canvas.height = 185;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', title);

    const keys = document.createElement('div');
    keys.className = 'keys';

    article.append(header, canvas, keys);
    container.append(article);

    instance = {
      container,
      article,
      canvas,
      ctx: canvas.getContext('2d'),
      keys,
      badge: valueBadge,
      heading,
      hoverX: null
    };

    // Attach listeners once
    canvas.onmousemove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const scale = canvas.width / rect.width;
      instance.hoverX = (e.clientX - rect.left) * scale;
      if (instance.lastRender) instance.lastRender();
    };

    canvas.onmouseleave = () => {
      instance.hoverX = null;
      if (instance.lastRender) instance.lastRender();
    };

    chartInstances.set(id, instance);
  }

  instance.heading.textContent = title;
  const canvas = instance.canvas;
  const ctx = instance.ctx;

  const flat = series.flatMap(item => item.points).filter(point => Number.isFinite(point[1]));
  if (!flat.length) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    instance.keys.replaceChildren();
    return;
  }

  const left = 54, right = 544, top = 18, bottom = 144;
  const maxX = Math.max(1, shift, ...flat.map(point => point[0]));
  const maxY = Math.max(1, ...flat.map(point => point[1]));
  const x = value => left + (value / maxX) * (right - left);
  const y = value => bottom - (value / maxY) * (bottom - top);

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = '11px ui-monospace, "SF Mono", monospace';

    // Rulers / Gridlines (Deep subtle slate)
    for (let i = 0; i <= 4; i++) {
      const val = (maxY * i) / 4;
      const py = y(val);
      ctx.strokeStyle = '#1e1e24';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, py);
      ctx.lineTo(right, py);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'right';
      ctx.fillText(Number(val.toPrecision(3)), left - 8, py + 4);
    }

    // Baseline axis
    ctx.strokeStyle = '#33333a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, bottom);
    ctx.lineTo(right, bottom);
    ctx.stroke();

    // Axis bounds labels
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('0', left, 162);
    ctx.textAlign = 'right';
    ctx.fillText(String(maxX), right, 162);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#64748b';
    ctx.fillText(options.xLabel || 'Accesses', (left + right) / 2, 162);

    if (options.yLabel) {
      ctx.save();
      ctx.translate(14, (top + bottom) / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#64748b';
      ctx.fillText(options.yLabel, 0, 0);
      ctx.restore();
    }

    // Phase Shift marker (Crisp White/Silver dashed line)
    if (shift > 0) {
      const sx = x(shift);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, top);
      ctx.lineTo(sx, bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.fillText('Phase Shift', Math.min(sx + 4, right - 68), top + 10);
    }

    // Data Series
    const hoveredValues = [];

    series.forEach((line, idx) => {
      const color = palette[idx % palette.length];
      const points = line.points.filter(p => Number.isFinite(p[1]));

      if (line.bar) {
        const barWidth = Math.max(16, Math.min(32, (right - left) / (points.length * 2.2)));
        points.forEach(([a, b]) => {
          const bx = x(a);
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.roundRect(bx - barWidth / 2, y(b), barWidth, bottom - y(b), [2, 2, 0, 0]);
          ctx.fill();

          ctx.fillStyle = '#f8fafc';
          ctx.textAlign = 'center';
          ctx.fillText(Number(b.toPrecision(3)), bx, Math.max(top + 10, y(b) - 6));
        });
      } else if (points.length) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x(points[0][0]), y(points[0][1]));
        for (let i = 1; i < points.length; i++) {
          ctx.lineTo(x(points[i][0]), y(points[i][1]));
        }
        ctx.stroke();

        // Single dot if only one point
        if (points.length === 1) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(x(points[0][0]), y(points[0][1]), 3.5, 0, 2 * Math.PI);
          ctx.fill();
        }

        // Closest point for tooltip
        if (instance.hoverX !== null) {
          const targetVal = ((instance.hoverX - left) / (right - left)) * maxX;
          let closest = points[0];
          let minDist = Math.abs(closest[0] - targetVal);
          for (const p of points) {
            const dist = Math.abs(p[0] - targetVal);
            if (dist < minDist) { minDist = dist; closest = p; }
          }
          if (closest) {
            ctx.beginPath();
            ctx.arc(x(closest[0]), y(closest[1]), 4.5, 0, 2 * Math.PI);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.stroke();
            hoveredValues.push({ name: line.name, val: closest[1], access: closest[0] });
          }
        }
      }
    });

    // Crosshair and Tooltip
    if (instance.hoverX !== null && instance.hoverX >= left && instance.hoverX <= right && hoveredValues.length) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(instance.hoverX, top);
      ctx.lineTo(instance.hoverX, bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      const tooltipText = `@${hoveredValues[0].access}: ` + hoveredValues.map(h => `${h.name}: ${Number(h.val.toPrecision(3))}`).join(' | ');
      ctx.font = '11px ui-monospace, "SF Mono", monospace';
      const textW = ctx.measureText(tooltipText).width;
      const bx = Math.max(left, Math.min(right - textW - 12, instance.hoverX - textW / 2));
      const by = top + 2;

      ctx.fillStyle = '#0a0a0c';
      ctx.strokeStyle = '#52525b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx - 4, by, textW + 12, 20, 3);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.fillText(tooltipText, bx + 2, by + 14);
    }
  }

  instance.lastRender = draw;
  draw();

  // Update Legend
  instance.keys.replaceChildren(...series.map((line, idx) => {
    const color = palette[idx % palette.length];
    const span = document.createElement('span');
    span.className = 'key';
    span.style.color = color;
    span.textContent = '■ ' + line.name;
    return span;
  }));
}

export function clearChartInstances() {
  chartInstances.clear();
}
