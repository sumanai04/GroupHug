import { centroid, haversineKm, midpoint, projectKm, unprojectKm, type XY } from './geo';
import type { LatLng, Objective } from './types';

/**
 * Compute the fair center point.
 * - `minimax`: center of the smallest enclosing circle (minimises the longest trip).
 * - `total`: geometric median via Weiszfeld (minimises total straight-line distance).
 */
export function computeCenter(points: LatLng[], objective: Objective): LatLng | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { lat: points[0].lat, lng: points[0].lng };
  if (points.length === 2) return midpoint(points[0], points[1]);
  return objective === 'minimax' ? minimaxCenter(points) : geometricMedian(points);
}

/** Weiszfeld's algorithm for the geometric median (Fermat–Weber point). */
export function geometricMedian(points: LatLng[]): LatLng {
  const origin = centroid(points);
  const local = points.map((p) => projectKm(p, origin));
  let cur: XY = { x: 0, y: 0 };

  for (let iter = 0; iter < 500; iter++) {
    let numX = 0;
    let numY = 0;
    let den = 0;
    let coincident: XY | null = null;

    for (const p of local) {
      const d = Math.hypot(p.x - cur.x, p.y - cur.y);
      if (d < 1e-7) {
        coincident = p;
        break;
      }
      const w = 1 / d;
      numX += w * p.x;
      numY += w * p.y;
      den += w;
    }

    // One input point is already the median (or all points coincide).
    if (coincident || den === 0) {
      return unprojectKm(coincident ?? cur, origin);
    }

    const next: XY = { x: numX / den, y: numY / den };
    const moved = Math.hypot(next.x - cur.x, next.y - cur.y);
    cur = next;
    if (moved < 1e-8) break;
  }

  return unprojectKm(cur, origin);
}

type Circle = { x: number; y: number; r: number };

function circleFromTwo(a: XY, b: XY): Circle {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: Math.hypot(a.x - b.x, a.y - b.y) / 2 };
}

function circleFromThree(a: XY, b: XY, c: XY): Circle | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null; // collinear
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { x: ux, y: uy, r: Math.hypot(a.x - ux, a.y - uy) };
}

function containsAll(c: Circle, pts: XY[]): boolean {
  const eps = 1e-5; // 1 cm tolerance for floating-point / projection error
  return pts.every((p) => Math.hypot(p.x - c.x, p.y - c.y) <= c.r + eps);
}

/**
 * Exact smallest enclosing circle on the local plane.
 * Brute force over circles defined by 1, 2 or 3 boundary points — optimal and trivial for
 * meetup-sized groups (≤ ~30 friends). O(n^4) worst case but tiny in practice.
 */
export function minimaxCenter(points: LatLng[]): LatLng {
  const origin = centroid(points);
  const pts = points.map((p) => projectKm(p, origin));
  const n = pts.length;

  let best: Circle = { x: pts[0].x, y: pts[0].y, r: Number.POSITIVE_INFINITY };

  const consider = (c: Circle) => {
    if (!containsAll(c, pts)) return;
    if (c.r < best.r) best = c;
  };

  for (let i = 0; i < n; i++) {
    consider({ x: pts[i].x, y: pts[i].y, r: 0 });
    for (let j = i + 1; j < n; j++) {
      consider(circleFromTwo(pts[i], pts[j]));
      for (let k = j + 1; k < n; k++) {
        const c = circleFromThree(pts[i], pts[j], pts[k]);
        if (c) consider(c);
      }
    }
  }

  return unprojectKm({ x: best.x, y: best.y }, origin);
}

/** Radius (km) that contains every point around `center` — the minimax worst-case distance. */
export function coveringRadiusKm(center: LatLng, points: LatLng[]): number {
  return points.reduce((max, p) => Math.max(max, haversineKm(center, p)), 0);
}
