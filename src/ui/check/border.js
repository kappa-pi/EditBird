/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Draws the border of a picture round it, for the mail programs that show none: the fix of the finding
// picture-border. The canvas is that of the picture window (ui/picture/draw.js).

const MOST_PX = 10000;

// natural, shown: { width, height } of the picture itself and as the message shows it, in px; border:
// { width in pt, style, color }. Answers the size the new picture is shown at, and the job for encode().
// The picture keeps its own pixels where it has more than are shown.
export function borderJob({ natural, shown, border, type }) {
  const line = Math.max(1, Math.round(border.width / 0.75));
  const width = shown.width + 2 * line, height = shown.height + 2 * line;
  const across = natural.width / shown.width, down = natural.height / shown.height;
  const k = Math.max(1, Math.min(across, down, MOST_PX / width, MOST_PX / height));
  const rect = { x: 0, y: 0, width: Math.round(width * k), height: Math.round(height * k) };
  return {
    width,
    height,
    job: {
      // wider than the picture by the border on every side: nothing is drawn there but the border
      source: { x: -line * across, y: -line * down, width: natural.width + 2 * line * across, height: natural.height + 2 * line * down },
      rotation: 0,
      flip: { horizontal: false, vertical: false },
      width: rect.width,
      height: rect.height,
      rect,
      radius: 0,
      border: { width: line * k, style: border.style, color: border.color },
      shadow: null,
      type: /^image\/jpe?g$/i.test(type) ? "image/jpeg" : "image/png",
      quality: 0.92,
    },
  };
}

// picture: the answer to checkWin.picture; adapter: that of canvasAdapter(). Answers what checkWin.fix
// takes as drawn; throws for a picture that cannot be read or written.
export async function drawBorder(adapter, { data, shown, border }) {
  const image = await adapter.decode(data);
  const { width, height, job } = borderJob({ natural: image, shown, border, type: /^data:([^;,]*)/i.exec(data)?.[1] ?? "" });
  const { dataUrl } = await adapter.encode(image, job);
  return { dataUrl, width, height };
}
