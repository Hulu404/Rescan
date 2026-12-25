import React from 'react';
import { PAGE } from '../../shared/bloodForm.js';
import { IMAGES } from './images.js';

/** @param {{items:object[]}} props  primitives from layoutBloodForm */
export function FormPreview({ items }) {
  return (
    <svg className="blood-form" viewBox={`0 0 ${PAGE.width} ${PAGE.height}`} role="img" aria-label="Заполненный бланк анализов">
      {items.map((item, i) => {
        if (item.type === 'line') return <line key={i} className={item.role === 'mark' ? 'mark' : undefined} x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} stroke="#000" strokeWidth={item.width} />;
        if (item.type === 'rect') return <rect key={i} x={item.x} y={item.y} width={item.width} height={item.height} fill="none" stroke="#000" strokeWidth={item.line} />;
        if (item.type === 'image') return <image key={i} href={IMAGES[item.name]} x={item.x} y={item.y} width={item.width} height={item.height} preserveAspectRatio="xMidYMid meet" />;
        if (item.type === 'ellipse') return <ellipse key={i} cx={item.cx} cy={item.cy} rx={item.rx} ry={item.ry} fill="none" stroke="#000" strokeWidth={item.line} />;
        return <text key={i} x={item.x} y={item.y} fontSize={item.size} fontWeight={item.bold ? 700 : 400} textAnchor={item.align === 'center' ? 'middle' : 'start'}>{item.value}</text>;
      })}
    </svg>
  );
}
