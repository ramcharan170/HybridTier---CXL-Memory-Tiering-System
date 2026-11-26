const palette = ['#54dfc0','#ffb36f','#9caaff','#f594c1','#d8e886','#7fbafa','#e6b3ff'];

export function chart(container, title, series, shift=0) {
  const article = document.createElement('article');
  article.className = 'panel';
  const heading = document.createElement('h2');
  heading.textContent = title;
  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 180;
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label', title);
  const keys = document.createElement('div');
  keys.className = 'keys';
  article.append(heading, canvas, keys);
  container.append(article);
  const flat = series.flatMap(item => item.points).filter(point => Number.isFinite(point[1]));
  if (!flat.length) return;
  const left=49, right=545, top=12, bottom=150;
  const maxX=Math.max(1,shift,...flat.map(point=>point[0]));
  const maxY=Math.max(1,...flat.map(point=>point[1]));
  const x = value => left + value / maxX * (right-left);
  const y = value => bottom - value / maxY * (bottom-top);
  const ctx = canvas.getContext('2d');
  ctx.font='12px monospace';
  for(let i=0;i<=4;i++){
    const value=maxY*i/4, pos=y(value);
    ctx.strokeStyle='#26384a';ctx.beginPath();ctx.moveTo(left,pos);ctx.lineTo(right,pos);ctx.stroke();
    ctx.fillStyle='#adc0d3';ctx.fillText(Number(value.toPrecision(3)),3,pos+4);
  }
  ctx.fillText('0',left,168);
  ctx.textAlign='right';ctx.fillText(String(maxX),right,168);ctx.textAlign='left';
  if(shift>0){
    ctx.setLineDash([4,4]);ctx.strokeStyle='#c5a1ef';ctx.beginPath();
    ctx.moveTo(x(shift),top);ctx.lineTo(x(shift),bottom);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle='#c5a1ef';ctx.fillText('shift',Math.min(x(shift)+4,right-32),top+9);
  }
  series.forEach((line,index)=>{
    const color=palette[index%palette.length];
    ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=2;
    const points=line.points.filter(point=>Number.isFinite(point[1]));
    if(line.bar){
      for(const [a,b] of points)ctx.fillRect(x(a)-8,y(b),16,bottom-y(b));
    }else if(points.length){
      ctx.beginPath();ctx.moveTo(x(points[0][0]),y(points[0][1]));
      for(const [a,b] of points.slice(1))ctx.lineTo(x(a),y(b));
      ctx.stroke();
      if(points.length===1){ctx.beginPath();ctx.arc(x(points[0][0]),y(points[0][1]),3,0,2*Math.PI);ctx.fill();}
    }
    const key=document.createElement('span');key.className='key';key.style.color=color;
    key.textContent='● '+line.name;keys.append(key);
  });
}

