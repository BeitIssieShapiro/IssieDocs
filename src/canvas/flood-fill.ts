// Paint-bucket region detection on an RGBA raster.
//
// A pixel is a "barrier" if it is a wall, or its color is far from the color at the seed point.
// A closed area is filled exactly. To treat almost-closed shapes as closed, barriers are
// dilated by `gap` pixels before flooding, and the resulting region is grown back so it
// reaches the shape outline. If the region reaches the raster edge, the shape is considered
// open and no region is returned.

export interface FillRegion {
    mask: Uint8Array; // width * height, 1 = fill, cropped to the bounding box
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface FloodFillOptions {
    gap: number; // max half-gap (pixels) to bridge
    tolerance: number; // max per-channel distance from seed color
}

// Sets out[i] = 1 if any src pixel within `r` (Chebyshev distance) is set.
export function dilate(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
    if (r <= 0) return src.slice();
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);

    // along the rows: every set pixel spreads r to each side
    for (let y = 0; y < h; y++) {
        const row = y * w;
        let done = row; // set up to here
        for (let i = row; i < row + w; i++) {
            if (!src[i]) continue;
            const from = Math.max(done, i - r), to = Math.min(row + w, i + r + 1);
            for (let k = from; k < to; k++) tmp[k] = 1;
            done = to;
        }
    }
    // along the columns, row by row: how many more rows each column stays set
    const left = new Int32Array(w);
    for (let y = 0; y < h + r; y++) {
        const ahead = y * w, row = (y - r) * w;
        for (let x = 0; x < w; x++) {
            if (y < h && tmp[ahead + x]) left[x] = 2 * r + 1;
            if (left[x] > 0) {
                left[x]--;
                if (y >= r) out[row + x] = 1;
            }
        }
    }
    return out;
}

// A full-raster mask and the box its set pixels are in (inclusive), so later steps visit only that box
interface Region { mask: Uint8Array; x0: number; y0: number; x1: number; y1: number }

// 4-connected scanline flood over open pixels. Returns undefined if the region touches the raster border.
// `state`: 0 = not known yet (asks `isBarrier`, and keeps the answer), 1 = barrier, 2 = open
function flood(state: Uint8Array, isBarrier: ((i: number) => boolean) | undefined, w: number, h: number, seedX: number, seedY: number)
    : Region | undefined {
    const region = new Uint8Array(w * h);
    const stack = [seedX, seedY];
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    const open = (i: number) => {
        if (region[i]) return false;
        if (!isBarrier) return !state[i];
        return (state[i] || (state[i] = isBarrier(i) ? 1 : 2)) === 2;
    };
    while (stack.length) {
        const y = stack.pop()!;
        let x = stack.pop()!;
        const row = y * w;
        if (!open(row + x)) continue;

        while (x > 0 && open(row + x - 1)) x--;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        let spanAbove = false, spanBelow = false;
        for (; x < w && open(row + x); x++) {
            region[row + x] = 1;
            if (x === 0 || x === w - 1 || y === 0 || y === h - 1) return undefined;

            const upOpen = open(row - w + x);
            if (upOpen && !spanAbove) stack.push(x, y - 1);
            spanAbove = upOpen;
            const downOpen = open(row + w + x);
            if (downOpen && !spanBelow) stack.push(x, y + 1);
            spanBelow = downOpen;
        }
        if (x - 1 > x1) x1 = x - 1;
    }
    return { mask: region, x0, y0, x1, y1 };
}

// BFS from `start` over non-barrier pixels (within maxDist steps) to the closest pixel that is not blocked
function nearestUnblocked(barrier: Uint8Array, blocked: Uint8Array, w: number, h: number, start: number, maxDist: number)
    : number | undefined {
    const visited = new Set<number>([start]);
    let frontier = [start];
    for (let d = 0; d < maxDist && frontier.length; d++) {
        const next: number[] = [];
        for (const i of frontier) {
            const x = i % w, y = Math.floor(i / w);
            for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
                if (n < 0 || visited.has(n) || barrier[n]) continue;
                if (!blocked[n]) return n;
                visited.add(n);
                next.push(n);
            }
        }
        frontier = next;
    }
    return undefined;
}

export function computeFillRegion(
    pixels: Uint8Array, w: number, h: number,
    seedX: number, seedY: number,
    options: FloodFillOptions,
    walls?: Uint8Array, // w * h, 1 = always a barrier (e.g. ink), regardless of color
): FillRegion | undefined {
    const result = fillMask(pixels, w, h, seedX, seedY, options, walls);
    return result.region && crop(result.region, w);
}

/** Where the fill stops: walls, and colors too far from `ref` (the color the fill spreads over) */
interface Barriers {
    isBarrier: (i: number) => boolean;
    known: Uint8Array; // the answers so far (see flood): a closed area needs only its own pixels checked
    barrier?: Uint8Array; // all pixels, made when first needed
    blocked?: Uint8Array; // barrier thickened by `gap`, made when first needed
}

function makeBarriers(pixels: Uint8Array, w: number, h: number, [sr, sg, sb]: number[], tolerance: number,
    walls?: Uint8Array, wallLevel = 0): Barriers {
    return {
        known: new Uint8Array(w * h),
        isBarrier: i => {
            if (walls && walls[i] > wallLevel) return true;
            const p = i * 4;
            const r = pixels[p] - sr, g = pixels[p + 1] - sg, b = pixels[p + 2] - sb;
            return r > tolerance || r < -tolerance || g > tolerance || g < -tolerance || b > tolerance || b < -tolerance;
        },
    };
}

/**
 * The fill area. `leak`: no area, because the shape is open (reaches the raster edge);
 * `thin`: no area, the seed is on a line - the line's pixels.
 */
function fillMask(pixels: Uint8Array, w: number, h: number, seedX: number, seedY: number,
    { gap, tolerance }: FloodFillOptions, walls?: Uint8Array, prepared?: Barriers,
): { region?: Region, leak?: boolean, thin?: Region } {
    seedX = Math.round(seedX);
    seedY = Math.round(seedY);
    if (seedX <= 0 || seedY <= 0 || seedX >= w - 1 || seedY >= h - 1) return { leak: true };

    let seed = seedY * w + seedX;
    const b = prepared ?? makeBarriers(pixels, w, h, [...pixels.subarray(seed * 4, seed * 4 + 3)], tolerance, walls);
    if (b.isBarrier(seed)) return {};

    // A truly closed area is filled exactly, into every corner
    const exact = flood(b.known, b.isBarrier, w, h, seedX, seedY);
    if (exact) return isThin(exact, w) ? { thin: exact } : { region: exact }; // thin: tapped on a line itself

    // Almost closed: close openings by thickening the outlines, flood, then grow back to the outline
    if (!b.barrier) {
        const all = b.barrier = new Uint8Array(w * h);
        for (let i = 0; i < all.length; i++) {
            const known = b.known[i];
            all[i] = known ? (known === 1 ? 1 : 0) : b.isBarrier(i) ? 1 : 0;
        }
    }
    const barrier = b.barrier;
    const blocked = b.blocked ??= dilate(barrier, w, h, gap);
    if (blocked[seed]) {
        // Tapped close to an outline: start from the nearest point clear of the thickened outlines
        const nearest = nearestUnblocked(barrier, blocked, w, h, seed, 3 * gap);
        if (nearest === undefined) return {};
        seed = nearest;
    }

    const core = flood(blocked, undefined, w, h, seed % w, Math.floor(seed / w));
    if (!core) return { leak: true };
    return { region: growBack(barrier, blocked, core, w, h, 4 * gap + 2) };
}

/** One paper of the page (the base page, or a piece), rendered at the size of the whole page */
export interface FillSheet {
    pixels: Uint8Array; // rgba: the paper (photo or piece image), without ink
    walls: Uint8Array; // 1 = the fill stops: ink, or not this paper (outside the piece / under a piece)
    ink: Uint8Array; // 1 = ink of this paper
    level?: number; // walls and ink are set where their value is above this (default 0)
}

const CROSS_STEPS = 3; // pixels walked across a paper's edge to find the paper on the other side
const EDGE_STEPS = 4; // pixels walked into the other paper, past its own soft edge
const MAX_SHEET_FLOODS = 24;

/**
 * A fill as seen on screen, across papers: fills paper `start` at the seed as usual, and wherever
 * the area meets the edge of its paper, fills on as if the paper on the other side (`owner`: the
 * top paper at each pixel) were tapped just beyond the edge - again and again, until no new area
 * is reached. Every paper is filled over the color tapped first.
 * Returns one region per paper, or undefined when nothing is filled or the shape (as seen) is open.
 */
export async function computeFillAcrossSheets(
    getSheet: (sheet: number) => Promise<FillSheet | undefined>,
    owner: Uint8Array, w: number, h: number,
    start: number, seedX: number, seedY: number,
    options: FloodFillOptions,
    singleSheet = false, // the page has no pieces: no edges to cross
): Promise<Map<number, FillRegion> | undefined> {
    const perSheet = new Map<number, { sheet: FillSheet, barriers: Barriers, filled: Region, seen: Uint8Array }>();
    const seeds: [sheet: number, pixel: number, step: number][] = [[start, Math.round(seedY) * w + Math.round(seedX), 0]];
    let refColor: number[] | undefined;
    let floods = 0;

    const stateOf = async (s: number, seed: number) => {
        let st = perSheet.get(s);
        if (st) return st;
        const sheet = await getSheet(s);
        if (!sheet) return undefined;
        refColor ??= [...sheet.pixels.subarray(seed * 4, seed * 4 + 3)];
        st = {
            sheet,
            barriers: makeBarriers(sheet.pixels, w, h, refColor, options.tolerance, sheet.walls, sheet.level),
            filled: { mask: new Uint8Array(w * h), x0: w, y0: h, x1: -1, y1: -1 },
            seen: new Uint8Array(w * h), // filled, queued as a seed, or found to be no area
        };
        perSheet.set(s, st);
        return st;
    };

    for (let next = 0; next < seeds.length && floods < MAX_SHEET_FLOODS; next++) {
        let [s, seed, step] = seeds[next];
        const st = await stateOf(s, seed);
        if (!st) {
            if (floods === 0) return undefined;
            continue;
        }
        const { walls, ink, level = 0 } = st.sheet;
        const filled = st.filled;
        if (floods > 0) {
            if (filled.mask[seed]) continue; // already reached from an earlier seed
            // just across the edge: step past the paper's own soft edge, but not across its ink
            for (let k = 0; k < EDGE_STEPS && walls[seed] > level && !(ink[seed] > level); k++) {
                const n = seed + step;
                if (n < 0 || n >= owner.length || owner[n] !== s || Math.abs((n % w) - (seed % w)) > 1) break;
                seed = n;
            }
            if (walls[seed] > level || filled.mask[seed]) continue;
        }
        floods++;
        const result = fillMask(st.sheet.pixels, w, h, seed % w, Math.floor(seed / w), options, walls, st.barriers);
        if (result.leak) return undefined;
        const region = result.region;
        if (!region) {
            if (floods === 1) return undefined; // the tapped point itself is not an area
            if (result.thin) forEachPixel(result.thin, w, i => { st.seen[i] = 1; });
            continue;
        }
        const mask = region.mask;
        forEachPixel(region, w, i => { filled.mask[i] = st.seen[i] = 1; });
        filled.x0 = Math.min(filled.x0, region.x0);
        filled.y0 = Math.min(filled.y0, region.y0);
        filled.x1 = Math.max(filled.x1, region.x1);
        filled.y1 = Math.max(filled.y1, region.y1);

        // the area's edge where another paper lies: continue there, unless ink of this paper is in between
        if (singleSheet) continue;
        const dirs = [-1, 1, -w, w];
        forEachPixel(region, w, i => {
            // inside the area: nothing to cross
            if (mask[i - 1] && mask[i + 1] && mask[i - w] && mask[i + w]) return;
            const x = i % w;
            for (const dir of dirs) {
                for (let d = 1; d <= CROSS_STEPS; d++) {
                    if (dir === -1 && x - d < 0 || dir === 1 && x + d >= w) break;
                    const n = i + d * dir;
                    if (n < 0 || n >= mask.length) break;
                    const o = owner[n];
                    if (o === s) {
                        if (mask[n]) break; // still inside the area
                        if (ink[n] > level) break; // the area ends at this paper's ink
                        continue; // the soft edge of the paper
                    }
                    const other = perSheet.get(o);
                    if (!other || !other.seen[n]) {
                        if (other) other.seen[n] = 1;
                        seeds.push([o, n, dir]);
                    }
                    break;
                }
            }
        });
    }

    const regions = new Map<number, FillRegion>();
    for (const [s, st] of perSheet) {
        const region = crop(st.filled, w);
        if (region) regions.set(s, region);
    }
    return regions.size ? regions : undefined;
}

/**
 * Grows `core` back over the thickened-outline zone, up to the real outline. Every other open
 * area grows at the same time, and each pixel goes to whichever reaches it first (walking around
 * outlines, never across them): the fill reaches deep into sharp corners, while at an opening it
 * meets the outside halfway instead of leaking out.
 */
function growBack(barrier: Uint8Array, blocked: Uint8Array, core: Region, w: number, h: number, maxDist: number)
    : Region {
    const OURS = 1, OTHER = 2;
    const label = new Uint8Array(w * h);
    // `core` grows at most maxDist, and only areas within maxDist of that can meet it: the rest is left out
    const x0 = Math.max(0, core.x0 - 2 * maxDist), x1 = Math.min(w - 1, core.x1 + 2 * maxDist);
    const y0 = Math.max(0, core.y0 - 2 * maxDist), y1 = Math.min(h - 1, core.y1 + 2 * maxDist);
    const queue = new Int32Array((x1 - x0 + 1) * (y1 - y0 + 1));
    let head = 0, tail = 0;
    for (let y = y0; y <= y1; y++) {
        for (let i = y * w + x0; i <= y * w + x1; i++) {
            if (barrier[i]) continue;
            if (core.mask[i]) label[i] = OURS;
            else if (!blocked[i]) label[i] = OTHER;
            else continue;
            // only pixels at the edge of their area can grow
            if (blocked[i - 1] || blocked[i + 1] || blocked[i - w] || blocked[i + w]) queue[tail++] = i;
        }
    }
    const grow = (n: number, l: number) => {
        if (label[n] || barrier[n]) return;
        label[n] = l;
        queue[tail++] = n;
    };
    // one step of distance at a time
    for (let d = 0; d < maxDist && head < tail; d++) {
        for (const end = tail; head < end; head++) {
            const i = queue[head], l = label[i];
            const x = i % w, y = (i - x) / w;
            if (x > x0) grow(i - 1, l);
            if (x < x1) grow(i + 1, l);
            if (y > y0) grow(i - w, l);
            if (y < y1) grow(i + w, l);
        }
    }
    const region = { mask: label, x0: w, y0: h, x1: -1, y1: -1 };
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            const i = y * w + x;
            if (label[i] !== OURS) {
                label[i] = 0;
                continue;
            }
            if (x < region.x0) region.x0 = x;
            if (x > region.x1) region.x1 = x;
            if (y < region.y0) region.y0 = y;
            region.y1 = y;
        }
    }
    return region;
}

function forEachPixel({ mask, x0, y0, x1, y1 }: Region, w: number, visit: (i: number) => void) {
    for (let y = y0; y <= y1; y++) {
        for (let i = y * w + x0; i <= y * w + x1; i++) if (mask[i]) visit(i);
    }
}

// Whether no pixel of the region has its whole 3x3 neighbourhood in it (a line, not an area)
function isThin({ mask, x0, y0, x1, y1 }: Region, w: number): boolean {
    for (let y = y0 + 1; y < y1; y++) {
        for (let i = y * w + x0 + 1; i < y * w + x1; i++) {
            if (mask[i] && mask[i - w - 1] && mask[i - w] && mask[i - w + 1] && mask[i - 1] &&
                mask[i + 1] && mask[i + w - 1] && mask[i + w] && mask[i + w + 1]) return false;
        }
    }
    return true;
}

// Crops a full-raster mask to its box
function crop({ mask: full, x0, y0, x1, y1 }: Region, w: number): FillRegion | undefined {
    if (x1 < 0) return undefined;
    const width = x1 - x0 + 1, height = y1 - y0 + 1;
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        const srcRow = (y + y0) * w + x0;
        mask.set(full.subarray(srcRow, srcRow + width), y * width);
    }
    return { mask, x: x0, y: y0, width, height };
}

type Pt = [number, number];

/**
 * Finds invisible segments that close almost-closed pen drawings: each stroke end is joined to the
 * nearest point (within maxGap) of another stroke, or of a far part of its own stroke.
 * `strokes` are polylines; nearby points of the same stroke (arc length < 2 * maxGap) are ignored
 * so an end is not joined to its own neighbourhood.
 */
export function gapConnectors(strokes: Pt[][], maxGap: number): [Pt, Pt][] {
    const connectors: [Pt, Pt][] = [];
    const arcLengths = strokes.map(s => {
        const acc = [0];
        for (let i = 1; i < s.length; i++) acc.push(acc[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
        return acc;
    });

    strokes.forEach((stroke, si) => {
        if (stroke.length < 2) return;
        const total = arcLengths[si][stroke.length - 1];
        for (const endIdx of [0, stroke.length - 1]) {
            const end = stroke[endIdx];
            const endArc = arcLengths[si][endIdx];
            let best: Pt | undefined, bestDist = maxGap;
            strokes.forEach((other, oi) => {
                for (let i = 0; i < Math.max(1, other.length - 1); i++) {
                    // closest point on segment i (or the single point)
                    const a = other[i], b = other[Math.min(i + 1, other.length - 1)];
                    const dx = b[0] - a[0], dy = b[1] - a[1];
                    const len2 = dx * dx + dy * dy;
                    const t = len2 ? Math.max(0, Math.min(1, ((end[0] - a[0]) * dx + (end[1] - a[1]) * dy) / len2)) : 0;
                    const p: Pt = [a[0] + t * dx, a[1] + t * dy];
                    if (oi === si) {
                        const arc = arcLengths[oi][i] + t * Math.sqrt(len2);
                        if (Math.abs(arc - endArc) < Math.min(2 * maxGap, total / 2)) continue;
                    }
                    const d = Math.hypot(p[0] - end[0], p[1] - end[1]);
                    if (d < bestDist) {
                        bestDist = d;
                        best = p;
                    }
                }
            });
            if (best) connectors.push([end, best]);
        }
    });
    return connectors;
}
