// wave.js - the grey wave of level 9: the Sorter's fear, rolling after Josepho.
//
// The wave has a front that moves along a path (the level's `wave.path`): right, column by column - everything
// left of the front is swallowed, at every height - or up a shaft, row by row - everything in the shaft below the
// front is swallowed. What the wave swallows loses its color (it is drawn with the grey copies of the palette,
// see WAVE_GREY in colors.js) and, by the rule of the world, its volume: colored ledges and blocks go grey and
// carry nothing. Plain rock and earth stay. Josepho caught by it is sent back to the last lantern.
//
// A lit lantern holds the wave back for a while (`hold`) when Josepho is still near it: the wave stops just before it
// and breathes, then rolls on.
// After Josepho dies, the wave starts again a little behind the lantern they come back to. At the flag it
// breaks, and the color rolls back over everything it took.

import { C } from './colors.js';
import { TILE } from './world.js';

const HOLD_GAP = 20; // pixels before a lit lantern where the wave stops and waits
const HOLD_NEAR = 72; // ... but only while Josepho is still this close to the lantern (pixels): one who is far ahead
// needs no rest, and the wave keeps after them
const RESTART_GAP = 96; // after a death: how far behind the lantern the wave starts again (pixels)
const RESTART_WAIT = 60; // ... and how long it waits there first
const RECEDE_SPEED = 7; // pixels per frame the color rolls back at the flag

export class Wave {
    /**
     * def: { start, hold, path: [{ right, from?, speed } | { up, from, cols: [a, b], speed }] }
     *   start   the column Josepho passes to set the wave going (it rolls in from `from` of the first step)
     *   hold    frames a lit lantern holds the wave back
     *   path    the front's way: `right: column` - right up to that column; `up: row, from: row, cols: [a, b]` - up a
     *           shaft (columns a..b) from one row to another. Speeds in pixels per frame (walking is 1).
     */
    constructor(def, level, lanterns) {
        this.def = def;
        this.level = level;
        this.hold = def.hold ?? 240;
        // the path in pixels: right steps from where the last right step ended
        let x = (def.path[0].from ?? 0) * TILE;
        this.path = def.path.map((s) => {
            if (s.right !== undefined) {
                const step = {
                    kind: 'right',
                    from: s.from !== undefined ? s.from * TILE : x,
                    to: s.right * TILE,
                    speed: s.speed,
                };
                x = step.to;
                return step;
            }
            return {
                kind: 'up',
                from: (s.from ?? level.h) * TILE,
                to: s.up * TILE,
                x0: s.cols[0] * TILE,
                x1: (s.cols[1] + 1) * TILE,
                speed: s.speed,
            };
        });
        // where each lantern holds the wave: the step of the path that reaches it first, and the front there
        this.stops = lanterns.map((l) => this.stopFor(l)).filter(Boolean);
        this.reset(null);
    }

    /**
     * Where on the path a lantern would be swallowed - the wave waits a little before that - and where the wave starts
     * again after Josepho dies and comes back to it (a little further back, on an earlier step if need be).
     */
    stopFor(l) {
        const lx = l.x + 3;
        for (let i = 0; i < this.path.length; i++) {
            const s = this.path[i];
            if (s.kind === 'right' && lx >= s.from && lx < s.to) {
                // (back along the right steps before it, if the lantern stands near the start of this one)
                const back = (x) => {
                    let k = i;
                    while (x < this.path[k].from && k > 0 && this.path[k - 1].kind === 'right') {
                        k--;
                    }
                    return [k, Math.max(this.path[k].from, x)];
                };
                const [seg, pos] = back(lx - HOLD_GAP);
                const [restartSeg, at] = back(lx - RESTART_GAP);
                return { lantern: l, seg, pos, restartSeg, at };
            }
            if (s.kind === 'up' && lx >= s.x0 && lx < s.x1 && l.bottom <= s.from && l.bottom > s.to) {
                return {
                    lantern: l,
                    seg: i,
                    pos: Math.min(s.from, l.bottom + HOLD_GAP),
                    restartSeg: i,
                    at: Math.min(s.from, l.bottom + RESTART_GAP),
                };
            }
        }
        return null;
    }

    /**
     * Back to how it is when Josepho starts from this lantern (null: the start of the level - the wave has not come
     * yet). Called when the level starts, after a death and when a saved game continues.
     */
    reset(lantern) {
        this.on = false;
        this.seg = 0;
        this.pos = this.path[0].from;
        this.wait = 0;
        this.holding = null; // the stop the wave is waiting at
        this.passed = new Set(); // lanterns the wave has already waited at
        this.cut = Number.POSITIVE_INFINITY; // at the flag: the color rolls back from here
        const stop = lantern && this.stops.find((s) => s.lantern === lantern);
        if (stop) {
            this.on = true;
            this.seg = stop.restartSeg;
            this.pos = stop.at;
            this.wait = RESTART_WAIT;
            // (this lantern, and those behind it, do not hold the wave again: it starts a little behind it instead)
            for (const s of this.stops) {
                if (s.seg < stop.seg || (s.seg === stop.seg && this.order(s, stop) <= 0) || s.seg < this.seg) {
                    this.passed.add(s.lantern);
                }
            }
        }
    }

    /** How far `pos` lies beyond `ref` along the current direction of a step (right: larger x, up: smaller y). */
    ahead(pos, ref) {
        return this.path[this.seg].kind === 'right' ? pos - ref : ref - pos;
    }

    /** Which of two stops on the same step the wave reaches first: negative if `a`. */
    order(a, b) {
        return this.path[a.seg].kind === 'right' ? a.pos - b.pos : b.pos - a.pos;
    }

    get step() {
        return this.path[this.seg];
    }

    /** Sets the wave going (Josepho passed the start column). */
    start() {
        if (!this.on) {
            this.on = true;
            this.wait = 30;
        }
    }

    /**
     * One frame: the front moves on, waits at lit lanterns (while Josepho is still near one), and goes on to the next
     * step of the path.
     */
    update(player) {
        if (!this.on || this.cut !== Number.POSITIVE_INFINITY) {
            if (this.cut !== Number.POSITIVE_INFINITY) {
                this.cut -= RECEDE_SPEED;
            }
            return;
        }
        if (this.wait > 0) {
            this.wait--;
            if (this.wait === 0) {
                this.holding = null;
            }
            return;
        }
        const s = this.step;
        // a lit lantern ahead on this step: stop before it, and wait
        for (const stop of this.stops) {
            if (stop.seg !== this.seg || this.passed.has(stop.lantern) || !stop.lantern.lit) {
                continue;
            }
            if (this.ahead(stop.pos, this.pos) <= s.speed) {
                this.passed.add(stop.lantern);
                const l = stop.lantern;
                if (Math.hypot(player.cx - (l.x + 3), player.bottom - l.bottom) < HOLD_NEAR) {
                    this.pos = stop.pos;
                    this.holding = stop;
                    this.wait = this.hold;
                    return;
                }
            }
        }
        if (s.kind === 'right') {
            this.pos = Math.min(s.to, this.pos + s.speed);
        } else {
            this.pos = Math.max(s.to, this.pos - s.speed);
        }
        if (this.pos === s.to && this.seg < this.path.length - 1) {
            this.seg++;
            this.pos = this.path[this.seg].from;
        }
    }

    /** Has the wave swallowed this point (pixels)? */
    covers(x, y) {
        if (!this.on || x >= this.cut) {
            return false;
        }
        for (let i = 0; i <= this.seg; i++) {
            const s = this.path[i];
            const done = i < this.seg;
            if (s.kind === 'right') {
                if (x < (done ? s.to : this.pos)) {
                    return true;
                }
            } else if (x >= s.x0 && x < s.x1 && y >= (done ? s.to : this.pos)) {
                return true;
            }
        }
        return false;
    }

    /** Has the wave swallowed this tile (its middle)? */
    coversTile(tx, ty) {
        return this.covers(tx * TILE + 4, ty * TILE + 4);
    }

    /** Everything left of this x (pixels) is swallowed, at every height (for the background); -1: nothing. */
    get greyX() {
        if (!this.on) {
            return -1;
        }
        let x = -1;
        for (let i = 0; i <= this.seg; i++) {
            const s = this.path[i];
            if (s.kind === 'right') {
                x = i < this.seg ? s.to : this.pos;
            }
        }
        return Math.min(x, this.cut);
    }

    /**
     * How many frames until the wave reaches Josepho if they stood still (along its path, step by step; a lantern
     * holding it now counts too), or Infinity when it is not coming (not started, broken at the flag, or its path never
     * passes them).
     */
    framesTo(p) {
        if (!this.on || this.cut !== Number.POSITIVE_INFINITY) {
            return Number.POSITIVE_INFINITY;
        }
        const x = p.cx;
        const y = p.py + 6;
        let t = this.wait;
        let pos = this.pos;
        for (let i = this.seg; i < this.path.length; i++) {
            const s = this.path[i];
            if (i > this.seg) {
                pos = s.from;
            }
            if (s.kind === 'right') {
                if (x < s.to) {
                    return t + Math.max(0, x - pos) / s.speed;
                }
                t += (s.to - pos) / s.speed;
            } else {
                if (x >= s.x0 && x < s.x1 && y >= s.to) {
                    return t + Math.max(0, pos - y) / s.speed;
                }
                t += (pos - s.to) / s.speed;
            }
        }
        return Number.POSITIVE_INFINITY;
    }

    /** At the flag: the wave breaks, and the color rolls back over everything it swallowed. */
    recede() {
        if (this.on) {
            this.cut = this.greyX + 8;
        }
    }

    /**
     * The front: a boiling grey crest along the edge of what is swallowed, colors being pulled into it. While a
     * lantern holds it, it breathes. At the flag: a rainbow edge rolling back.
     */
    render(gfx, camX, camY, tick) {
        if (!this.on) {
            return;
        }
        if (this.cut !== Number.POSITIVE_INFINITY) {
            const sx = this.cut - camX;
            for (let y = 0; y < 108; y += 2) {
                gfx.pixel(sx + ((y * 7 + tick) % 5) - 2, y, C.SPEC0 + (((y >> 3) + Math.floor(tick / 3)) % 6));
            }
            return;
        }
        const s = this.step;
        const breathe = this.holding ? 1 + Math.sin(tick * 0.12) * 1.5 : 1;
        if (s.kind === 'right') {
            const sx = this.pos - camX;
            if (sx < -12 || sx > 204) {
                return;
            }
            for (let y = 0; y < 108; y++) {
                const wy = y + camY;
                const j = Math.round(
                    (Math.sin(wy * 0.31 + tick * 0.17) * 2 + Math.sin(wy * 0.09 - tick * 0.05) * 2) * breathe,
                );
                const x = sx + j;
                this.crest(gfx, x, y, wy, tick);
            }
        } else {
            const sy = this.pos - camY;
            if (sy < -12 || sy > 120) {
                return;
            }
            for (let wx = s.x0; wx < s.x1; wx++) {
                const j = Math.round(
                    (Math.sin(wx * 0.31 + tick * 0.17) * 2 + Math.sin(wx * 0.09 - tick * 0.05) * 1.5) * breathe,
                );
                this.crest(gfx, wx - camX, sy + j, wx, tick, true);
            }
        }
    }

    /** One line of the crest: a bright churning edge, grey spray behind it, flecks of color ahead being pulled in. */
    crest(gfx, x, y, n, tick, up = false) {
        // (right: "behind" is to the left; up: "behind" is below)
        const behind = (d, color) => (up ? gfx.pixel(x, y + d, color) : gfx.pixel(x - d, y, color));
        const ahead = (d, color) => (up ? gfx.pixel(x, y - d, color) : gfx.pixel(x + d, y, color));
        const h = (n * 13 + Math.floor(tick / 2) * 7) % 17;
        behind(0, h < 9 ? C.WHITE : C.GHOST);
        behind(1, C.GREY_LT);
        if (h % 3 === 0) {
            behind(2, C.GREY_LT);
        }
        if (h % 4 === 1) {
            behind(3 + (h % 3), C.GREY);
        }
        // flecks of color being drawn into the wave
        const f = (n * 29 + tick) % 61;
        if (f < 3) {
            ahead(2 + ((tick + n) % 9), C.SPEC0 + (n % 6));
        }
    }
}
