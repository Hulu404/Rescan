import React from 'react';
import { STICKER } from '../../shared/bloodStickers.js';

const SANS = "Arimo, Arial, 'Liberation Sans', sans-serif";

/** @param {{stickers:object[]}} props  result of layoutStickers */
export function StickerPreview({ stickers }) {
  return (
    <div className="stickers">
      {stickers.map(({ key, title, items }) => (
        <svg key={key} className="sticker" viewBox={`0 0 ${STICKER.width} ${STICKER.height}`} role="img" aria-label={`Наклейка: ${title}`}>
          {items.map((item, i) => item.type === 'line'
            ? <line key={i} x1={item.x1} x2={item.x2} y1={item.y} y2={item.y} stroke="#000" strokeWidth={item.width} />
            : <text key={i} fontFamily={item.font === 'sans' ? SANS : undefined} x={item.x} y={item.y} fontSize={item.size} fontWeight={item.bold ? 700 : 400} xmlSpace="preserve">{item.value}</text>)}
        </svg>
      ))}
    </div>
  );
}
