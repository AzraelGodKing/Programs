// Spell areas on the battle map: a sphere, cube, cone, or line the DM places,
// and the squares and rows it covers. One square is 5 feet. A square is in
// the area when its center is: the 2014 DMG's template method, read simply.
// A cone and a line start at the caster's square and leave it out; a sphere
// is centered on its square; a cube grows from its square toward the aim.

export const AREA_SHAPES = ["sphere", "cube", "cone", "line"];
export const AREA_TEXT = { sphere: "radius", cube: "cube", cone: "cone", line: "line" };
const CONE_COS = Math.cos(Math.atan(0.5)) - 1e-9;
const EPSILON = 1e-9;

const int = (value, fallback, min, max) => {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** A placed area, or null. Feet round down to whole squares, from 5 to 300. */
export function cleanArea(raw, cols, rows) {
  if (!raw || typeof raw !== "object" || !AREA_SHAPES.includes(raw.shape)) return null;
  const size = Math.floor(int(raw.size, 20, 5, 300) / 5) * 5;
  const x = int(raw.x, null, 0, cols - 1);
  const y = int(raw.y, null, 0, rows - 1);
  if (x == null || y == null) return null;
  return { shape: raw.shape, size, x, y, tx: int(raw.tx, x, 0, cols - 1), ty: int(raw.ty, y, 0, rows - 1) };
}

/** Cell indexes (y * cols + x) the area covers, inside the map. */
export function areaCells(area, cols, rows) {
  if (!area) return [];
  const squares = area.size / 5;
  let dx = area.tx - area.x;
  let dy = area.ty - area.y;
  if (!dx && !dy) dx = 1;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  const cells = [];
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const vx = x - area.x;
      const vy = y - area.y;
      let inside = false;
      if (area.shape === "sphere") inside = Math.hypot(vx, vy) <= squares + EPSILON;
      else if (area.shape === "cube") {
        const xs = dx >= 0 ? vx >= 0 && vx < squares : vx <= 0 && vx > -squares;
        const ys = dy >= 0 ? vy >= 0 && vy < squares : vy <= 0 && vy > -squares;
        inside = xs && ys;
      } else if (vx || vy) {
        const along = vx * ux + vy * uy;
        // A cone is as wide as it is far from its start, and its length runs along the aim.
        if (area.shape === "cone") inside = along <= squares + EPSILON && along / Math.hypot(vx, vy) >= CONE_COS;
        else inside = along > 0 && along <= squares + EPSILON && Math.abs(vx * uy - vy * ux) <= 0.5 + EPSILON;
      }
      if (inside) cells.push(y * cols + x);
    }
  }
  return cells;
}

/** Order rows with a token touching the area. Height is not counted. */
export function rowsInArea(map, area) {
  if (!map || !area) return [];
  const cells = new Set(areaCells(area, map.cols, map.rows));
  const ids = [];
  for (const token of map.tokens || []) {
    if (!token.combatantId) continue;
    const size = Math.max(1, token.size || 1);
    let touches = false;
    for (let y = token.y; y < token.y + size && !touches; y += 1) {
      for (let x = token.x; x < token.x + size && !touches; x += 1) touches = cells.has(y * map.cols + x);
    }
    if (touches) ids.push(token.combatantId);
  }
  return ids;
}

/** "20 ft radius", "15 ft cone". */
export function areaText(area) {
  return area ? `${area.size} ft ${AREA_TEXT[area.shape]}` : "";
}
