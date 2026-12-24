/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Everything the picture window draws: its three functions on a canvas. encode() takes a job of plan().
const DASHES = { dashed: [3, 2], dotted: [1, 1] };
export function canvasAdapter(document) {
  const make = (width, height, canvas = document.createElement("canvas")) => {
    canvas.width = width;
    canvas.height = height;
    return [canvas, canvas.getContext("2d")];
  };
  // the source pixels into `rect`, turned clockwise and then mirrored
  function paint(context, image, source, rotation, flip, rect) {
    const turned = rotation % 180 !== 0;
    const width = turned ? rect.height : rect.width, height = turned ? rect.width : rect.height;
    context.save();
    context.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
    context.scale(flip.horizontal ? -1 : 1, flip.vertical ? -1 : 1);
    context.rotate((rotation * Math.PI) / 180);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, source.x, source.y, source.width, source.height, -width / 2, -height / 2, width, height);
    context.restore();
  }
  return {
    async decode(url) {
      const image = document.createElement("img");
      image.src = url;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight, image };
    },
    view(canvas, { image, width, height }, rotation, flip, most) {
      const k = Math.min(1, most / width, most / height), px = (n) => Math.max(1, Math.round(n * k));
      const size = rotation % 180 === 0 ? { width: px(width), height: px(height) } : { width: px(height), height: px(width) };
      const [, context] = make(size.width, size.height, canvas);
      paint(context, image, { x: 0, y: 0, width, height }, rotation, flip, { x: 0, y: 0, ...size });
    },
    async encode({ image }, job) {
      const [canvas, context] = make(job.width, job.height);
      const { rect, radius, border, shadow } = job; // shape(): the outline, `inset` px further in
      const shape = (inset = 0) => {
        context.beginPath();
        context.roundRect(rect.x + inset, rect.y + inset, Math.max(0, rect.width - 2 * inset), Math.max(0, rect.height - 2 * inset), Math.max(0, radius - inset));
      };
      // white behind a JPEG, and the colour that casts the shadow
      context.fillStyle = "#ffffff";
      if (job.type === "image/jpeg") context.fillRect(0, 0, job.width, job.height);
      if (shadow) {
        context.save();
        Object.assign(context, { shadowColor: "rgba(0, 0, 0, 0.45)", shadowBlur: shadow.blur, shadowOffsetX: shadow.offset, shadowOffsetY: shadow.offset });
        shape();
        context.fill();
        context.restore();
      }
      context.save();
      shape();
      context.clip();
      paint(context, image, job.source, job.rotation, job.flip, rect);
      if (border) {
        const double = border.style === "double", line = double ? border.width / 3 : border.width;
        // Half of the line lies outside the clip; a double one has a second line further in.
        Object.assign(context, { strokeStyle: border.color, lineWidth: line * 2 });
        context.setLineDash((DASHES[border.style] ?? []).map((n) => n * line));
        context.stroke();
        if (double) {
          shape(2.5 * line);
          context.lineWidth = line;
          context.stroke();
        }
      }
      context.restore();
      const dataUrl = canvas.toDataURL(job.type, job.quality);
      // too large a canvas gives "data:,"
      if (!dataUrl.startsWith(`data:${job.type}`)) throw new Error("the picture cannot be written");
      return { dataUrl, bytes: globalThis.CS.picture.dataUrlBytes(dataUrl) };
    },
  };
}
