import React from 'react';
import { BLOCKS } from '../../shared/blood.js';
import { STICKER } from '../../shared/bloodStickers.js';

/** @param {{stickers:object[]}} props  result of layoutStickers */
export function StickerPreview({ stickers }) {
  return (
    <div className="stickers">
      {stickers.map(({ block, items }) => (
        <svg key={block} className="sticker" viewBox={`0 0 ${STICKER.width} ${STICKER.height}`} role="img" aria-label={`Наклейка: ${BLOCKS[block].toLowerCase()}`}>
          {items.map((item, i) => <text key={i} x={item.x} y={item.y} fontSize={item.size} fontWeight={item.bold ? 700 : 400} xmlSpace="preserve">{item.value}</text>)}
        </svg>
      ))}
    </div>
  );
}
