/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The rectangle of the crop frame, in whole pixels of the picture as shown. Pure.
// rect is {x, y, width, height}, bounds {width, height} and ratio width / height, or null for free.

export const HANDLES = Object.freeze(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);

const clamp = (n, least, most) => Math.min(most, Math.max(least, n));
const round = (n, fallback = 0) => (Number.isFinite(n) ? Math.round(n) : fallback);

export const full = (bounds) => ({ x: 0, y: 0, width: bounds.width, height: bounds.height });
export const isFull = (rect, bounds) =>
  rect.x === 0 && rect.y === 0 && rect.width === bounds.width && rect.height === bounds.height;

export function inside(rect, bounds) {
  const width = clamp(round(rect.width, bounds.width), 1, bounds.width);
  const height = clamp(round(rect.height, bounds.height), 1, bounds.height);
  return { x: clamp(round(rect.x), 0, bounds.width - width), y: clamp(round(rect.y), 0, bounds.height - height), width, height };
}

export const move = (rect, dx, dy, bounds) => inside({ ...rect, x: rect.x + round(dx), y: rect.y + round(dy) }, bounds);

// The largest size of the ratio inside maxWidth x maxHeight that is not above `width` wide.
function sized(width, ratio, maxWidth, maxHeight) {
  const w = clamp(width, 1, Math.max(1, Math.min(maxWidth, maxHeight * ratio)));
  return { width: clamp(Math.round(w), 1, maxWidth), height: clamp(Math.round(w / ratio), 1, maxHeight) };
}

// Drags a handle by dx, dy. The opposite side or corner stays; with a ratio an edge handle keeps
// the middle of the other direction where it can.
export function resize(rect, handle, dx, dy, bounds, ratio = null) {
  if (!HANDLES.includes(handle)) return rect;
  const west = handle.includes("w"), east = handle.includes("e");
  const north = handle.includes("n"), south = handle.includes("s");
  let left = rect.x, right = rect.x + rect.width, top = rect.y, bottom = rect.y + rect.height;
  if (west) left = clamp(left + round(dx), 0, right - 1);
  if (east) right = clamp(right + round(dx), left + 1, bounds.width);
  if (north) top = clamp(top + round(dy), 0, bottom - 1);
  if (south) bottom = clamp(bottom + round(dy), top + 1, bounds.height);
  if (!ratio) return { x: left, y: top, width: right - left, height: bottom - top };

  // The side of the rectangle that stays, and the room from there.
  const maxWidth = west ? rect.x + rect.width : east ? bounds.width - rect.x : bounds.width;
  const maxHeight = north ? rect.y + rect.height : south ? bounds.height - rect.y : bounds.height;
  const byHeight = !(west || east) || ((north || south) && Math.abs(dy) > Math.abs(dx));
  const size = sized(byHeight ? (bottom - top) * ratio : right - left, ratio, maxWidth, maxHeight);
  const x = west ? rect.x + rect.width - size.width : east ? rect.x : rect.x + (rect.width - size.width) / 2;
  const y = north ? rect.y + rect.height - size.height : south ? rect.y : rect.y + (rect.height - size.height) / 2;
  return inside({ x, y, ...size }, bounds);
}

// The largest rectangle of the ratio, around the middle of `rect`.
export function withRatio(rect, ratio, bounds) {
  if (!ratio) return rect;
  const size = sized(bounds.width, ratio, bounds.width, bounds.height);
  return inside({ x: rect.x + (rect.width - size.width) / 2, y: rect.y + (rect.height - size.height) / 2, ...size }, bounds);
}

// A typed value for one of x, y, width, height. The place gives way to a typed size.
export function setField(rect, field, value, bounds, ratio = null) {
  if (!Number.isFinite(value)) return rect;
  if (field === "x" || field === "y") return inside({ ...rect, [field]: value }, bounds);
  if (field !== "width" && field !== "height") return rect;
  if (!ratio) return inside({ ...rect, [field]: value }, bounds);
  const wanted = field === "width" ? Math.round(value) : Math.round(value) * ratio;
  return inside({ ...rect, ...sized(wanted, ratio, bounds.width, bounds.height) }, bounds);
}

// The frame after the picture was turned by 90 (clockwise) or -90 degrees; bounds are those before.
export function turned(rect, angle, bounds) {
  return angle === 90
    ? { x: bounds.height - rect.y - rect.height, y: rect.x, width: rect.height, height: rect.width }
    : { x: rect.y, y: bounds.width - rect.x - rect.width, width: rect.height, height: rect.width };
}

export const mirrored = (rect, axis, bounds) => (axis === "horizontal"
  ? { ...rect, x: bounds.width - rect.x - rect.width }
  : { ...rect, y: bounds.height - rect.y - rect.height });
