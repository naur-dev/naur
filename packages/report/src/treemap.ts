// A squarified treemap (Bruls, Huizing and van Wijk, 2000): rectangles with areas proportional
// to their values, laid out row by row so each stays close to a square. Pure and deterministic.

export interface TreemapItem<T> {
  value: number;
  data: T;
}

export interface TreemapRect<T> {
  x: number;
  y: number;
  width: number;
  height: number;
  data: T;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The worst aspect ratio in a row of areas laid along a side of length `side`. */
function worst(row: readonly number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  if (sum === 0) return Number.POSITIVE_INFINITY;
  const max = Math.max(...row);
  const min = Math.min(...row);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

/**
 * Lays out `items` (largest first; zero and negative values are left out) in a box of
 * `width` × `height`. Ties keep their input order, so the same input gives the same layout.
 */
export function squarify<T>(
  items: readonly TreemapItem<T>[],
  width: number,
  height: number,
): TreemapRect<T>[] {
  const positive = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.value > 0 && Number.isFinite(item.value))
    .sort((a, b) => b.item.value - a.item.value || a.index - b.index)
    .map(({ item }) => item);
  const total = positive.reduce((a, b) => a + b.value, 0);
  if (total === 0 || width <= 0 || height <= 0) return [];
  const scale = (width * height) / total;
  const areas = positive.map((item) => ({ area: item.value * scale, data: item.data }));

  const out: TreemapRect<T>[] = [];
  let box: Box = { x: 0, y: 0, width, height };
  let row: { area: number; data: T }[] = [];

  const placeRow = () => {
    const sum = row.reduce((a, b) => a + b.area, 0);
    if (box.width >= box.height) {
      // A column on the left, as wide as the row's area needs.
      const w = sum / box.height;
      let y = box.y;
      for (const r of row) {
        const h = r.area / w;
        out.push({ x: box.x, y, width: w, height: h, data: r.data });
        y += h;
      }
      box = { x: box.x + w, y: box.y, width: box.width - w, height: box.height };
    } else {
      // A row along the top.
      const h = sum / box.width;
      let x = box.x;
      for (const r of row) {
        const w = r.area / h;
        out.push({ x, y: box.y, width: w, height: h, data: r.data });
        x += w;
      }
      box = { x: box.x, y: box.y + h, width: box.width, height: box.height - h };
    }
    row = [];
  };

  for (const next of areas) {
    const side = Math.min(box.width, box.height);
    const current = row.map((r) => r.area);
    if (row.length === 0 || worst([...current, next.area], side) <= worst(current, side)) {
      row.push(next);
    } else {
      placeRow();
      row.push(next);
    }
  }
  if (row.length > 0) placeRow();
  return out;
}
