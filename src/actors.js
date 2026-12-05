// actors.js - Josepho, the creatures, and every object you can touch.
//
// All positions are in subpixels (see world.js: SUB = 16 per pixel) and describe the top-left of the
// collision box. Sprites are drawn centered on the box, feet on its bottom edge.

import { C } from './colors.js';
import { isGrounded, moveBody, SUB, TILE } from './world.js';

// ---------------------------------------------------------------------------------------------- tuning

export const PHYS = {
    walkMax: 16, // 1 pixel per frame
    runMax: 26,
    accel: 1,
    skid: 3,
    friction: 1,
    gravityHold: 2, // rising while jump is held
    gravity: 6, // everything else
    maxFall: 56,
    jumpBase: 48,
    jumpRunBonus: 0.3, // faster running -> higher jump
    coyote: 6,
    buffer: 6,
    flutterMax: 72, // frames of flutter per jump
    flutterFall: 5, // slow sinking speed while fluttering
    stompBounce: 44,
    springPower: 70,
    // on ice (level 7)
    iceAccel: 0.5,
    iceFriction: 0.25,
    // swimming (in water whose color is on)
    swimMax: 12, // slower than walking
    swimGravity: 1,
    swimSink: 14, // fastest sinking speed
    swimStroke: 28, // one press of jump underwater
    swimLeap: 52, // a stroke with the head out of the water: enough to climb onto a 1-tile shore
};

// ---------------------------------------------------------------------------------------------- Josepho

export class Player {
    w = 6;
    h = 10;

    constructor(x, y) {
        this.reset(x, y);
    }

    reset(x, y) {
        this.x = x * SUB;
        this.y = y * SUB;
        this.vx = 0;
        this.vy = 0;
        this.facing = 1;
        this.greyT = 0; // frames left grey after a Discolorer's ray (level 8)
        this.onGround = false;
        this.coyote = 0;
        this.buffer = 0;
        this.jumping = false;
        this.fluttering = false;
        this.flutterFuel = PHYS.flutterMax;
        this.canFlutter = false;
        this.spring = false;
        this.glow = false;
        this.invuln = 0;
        this.dead = false;
        this.deadTimer = 0;
        this.deathCause = null;
        this.anim = 0;
        this.blink = 0;
        this.landSquash = 0;
        this.happy = false;
        this.inWater = false;
        this.platform = null; // driftwood Josepho stands on
        this.prevBottom = this.y + this.h * SUB;
    }

    get px() {
        return Math.floor(this.x / SUB);
    }

    get py() {
        return Math.floor(this.y / SUB);
    }

    get cx() {
        return this.px + this.w / 2;
    }

    get bottom() {
        return this.py + this.h;
    }

    /** @param {object} inp  @param {import('./game.js').Game} game */
    update(inp, game) {
        const level = game.level;
        if (this.dead) {
            this.deadTimer++;
            // (in water, or caught by the grey wave: Josepho stays where they are)
            if (this.deathCause !== 'water' && this.deathCause !== 'wave' && this.deadTimer > 20) {
                this.vy = Math.min(this.vy + 3, PHYS.maxFall);
                this.y += this.vy;
            }
            return;
        }
        if (this.happy) {
            this.vx = 0;
            this.anim++;
            return;
        }

        this.prevBottom = this.bottom;
        const dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        const wasInWater = this.inWater;
        this.inWater = level.isWater(this.cx, this.py + 6);
        if (this.inWater !== wasInWater && Math.abs(this.vy) > 8) {
            game.fx.splash(this.cx, this.py + 6);
            game.sound.play('splash', { volume: 0.5 });
        }
        const max = this.inWater ? PHYS.swimMax : inp.run ? PHYS.runMax : PHYS.walkMax;

        // horizontal (on ice: slow to speed up, slower still to stop)
        const icy = this.onGround && level.iceAt(this.cx, this.bottom + 1);
        const accel = icy ? PHYS.iceAccel : PHYS.accel;
        const friction = icy ? PHYS.iceFriction : PHYS.friction;
        const skid = icy ? PHYS.iceAccel : PHYS.skid;
        if (dir !== 0) {
            this.facing = dir;
            if (this.onGround && Math.sign(this.vx) === -dir && this.vx !== 0) {
                this.vx += dir * skid;
                if (Math.abs(this.vx) > 6 && game.tick % 4 === 0) {
                    game.fx.dust(this.cx, this.bottom, -dir);
                }
            } else if (Math.abs(this.vx) < max || Math.sign(this.vx) !== dir) {
                this.vx += dir * accel;
            } else if (this.onGround || this.inWater) {
                // slow down gently when letting go of run
                this.vx -= Math.sign(this.vx) * friction;
            }
        } else if (this.onGround || this.inWater) {
            if (Math.abs(this.vx) <= friction) {
                this.vx = 0;
            } else {
                this.vx -= Math.sign(this.vx) * friction;
            }
        }

        // jump: buffered presses and a little "coyote time" after running off a ledge
        if (inp.jumpPressed) {
            this.buffer = PHYS.buffer;
        } else if (this.buffer > 0) {
            this.buffer--;
        }
        this.coyote = this.onGround ? PHYS.coyote : Math.max(0, this.coyote - 1);

        let dropThrough = false;
        if (this.inWater) {
            // swimming: every press is a stroke; with the head above the surface it is a leap out
            if (inp.jumpPressed) {
                const headOut = !level.isWater(this.cx, this.py - 1);
                this.vy = -(headOut ? PHYS.swimLeap : PHYS.swimStroke);
                this.jumping = headOut;
                this.buffer = 0;
                this.onGround = false;
                game.sound.play('flutter', { pitch: 0.6 });
                game.fx.add({ kind: 'px', x: this.cx, y: this.py + 2, vx: 0, vy: -0.4, life: 40, color: C.WATER_FOAM });
            }
            this.fluttering = false;
            this.coyote = 0;
        } else if (this.buffer > 0 && this.coyote > 0) {
            if (inp.down && this.onGround && level.onOneWay(this.px, this.py, this.w, this.h)) {
                dropThrough = true;
                this.y += SUB;
            } else {
                this.vy = -(PHYS.jumpBase + Math.floor(Math.abs(this.vx) * PHYS.jumpRunBonus));
                this.jumping = true;
                this.canFlutter = true;
                game.sound.play('jump');
            }
            this.buffer = 0;
            this.coyote = 0;
            this.onGround = false;
        } else if (inp.jumpPressed && !this.onGround && this.flutterFuel > 0) {
            // a second press in the air opens the wings
            this.fluttering = true;
            this.canFlutter = true;
        }
        if (!inp.jump) {
            this.fluttering = false;
            this.jumping = false;
        }

        // gravity
        let g = PHYS.gravity;
        if (this.vy < 0 && (this.jumping || this.spring)) {
            g = PHYS.gravityHold;
        }
        if (this.vy >= 0) {
            this.spring = false;
        }
        if (this.inWater) {
            // water holds Josepho up: slow sinking, strokes slow down quickly
            this.vy = Math.max(-PHYS.swimLeap, Math.min(this.vy + PHYS.swimGravity, PHYS.swimSink));
            if (this.vy < 0 && !this.jumping) {
                this.vy += 1;
            }
            if (game.tick % 50 === 0) {
                game.fx.add({ kind: 'px', x: this.cx + this.facing * 2, y: this.py + 1, vx: 0, vy: -0.3, life: 45, color: C.WATER_FOAM });
            }
        } else {
            this.vy = Math.min(this.vy + g, PHYS.maxFall);
        }
        if (this.fluttering && this.flutterFuel > 0 && this.vy > -8) {
            this.flutterFuel--;
            this.vy = Math.max(this.vy - 9, Math.min(this.vy, PHYS.flutterFall));
            if (this.flutterFuel % 10 === 0) {
                game.sound.play('flutter');
            }
            if (this.flutterFuel % 5 === 0) {
                game.fx.add({ kind: 'px', x: this.cx - this.facing * 4, y: this.py + 5, vx: -this.facing * 0.3, vy: 0.4, life: 18, color: C.MOTE });
            }
        } else if (this.flutterFuel <= 0) {
            this.fluttering = false;
        }

        // move
        const wasGround = this.onGround;
        const res = moveBody(level, this, dropThrough);
        if (res.hitX) {
            this.vx = 0;
        }
        if (res.hitUp) {
            this.vy = 0;
            this.jumping = false;
            game.headBump(this);
        }
        if (res.landed) {
            this.vy = 0;
        }
        this.onGround = res.landed || (this.vy >= 0 && isGrounded(level, this));
        if (this.onGround) {
            this.flutterFuel = PHYS.flutterMax;
            this.fluttering = false;
            this.canFlutter = false;
            if (!wasGround) {
                this.landSquash = 4;
                game.fx.dust(this.cx - 3, this.bottom, -1);
                game.fx.dust(this.cx + 3, this.bottom, 1);
            }
        }

        // running dust
        if (this.onGround && Math.abs(this.vx) >= PHYS.runMax - 2 && game.tick % 6 === 0) {
            game.fx.dust(this.cx - this.facing * 3, this.bottom, -this.facing);
        }

        if (this.invuln > 0) {
            this.invuln--;
        }
        if (this.landSquash > 0) {
            this.landSquash--;
        }
        this.anim += Math.max(1, Math.abs(this.vx) / 8);
        this.blink = (this.blink + 1) % 190;

        // hazards and falling out of the world
        const hz = level.hazard(this.px, this.py, this.w, this.h);
        if (hz) {
            game.killPlayer(hz);
        } else if (this.py > level.ph + 8) {
            game.killPlayer('pit');
        }
    }

    hurt(game) {
        if (this.invuln > 0 || this.dead) {
            return;
        }
        if (this.glow) {
            this.glow = false;
            this.invuln = 110;
            game.sound.play('hurt');
            game.fx.burst(this.cx, this.py + 5, 16, [C.MOTE, C.MOTE_HI], 1.4);
            game.fx.kick(2);
            return;
        }
        game.killPlayer('hit');
    }

    frameName() {
        if (this.dead) {
            return 'j.hurt';
        }
        if (this.happy) {
            return Math.floor(this.anim / 20) % 2 ? 'j.happy' : 'j.idle0';
        }
        if (this.inWater && !this.onGround) {
            // paddling with the wings of light
            return Math.floor(this.anim / 10) % 2 ? 'j.flutter0' : 'j.flutter1';
        }
        if (!this.onGround) {
            if (this.fluttering && this.flutterFuel > 0) {
                return Math.floor(this.anim / 3) % 2 ? 'j.flutter0' : 'j.flutter1';
            }
            return this.vy < 0 ? 'j.jump' : 'j.fall';
        }
        if (this.vx !== 0) {
            return ['j.run0', 'j.run1', 'j.run2', 'j.run1'][Math.floor(this.anim / 5) % 4];
        }
        if (this.blink > 182) {
            return 'j.blink';
        }
        return this.anim % 80 < 40 ? 'j.idle0' : 'j.idle1';
    }

    /** sortColor: a palette slot for a soft glow around Josepho (the color of the last arch), or null. */
    render(gfx, camX, camY, tick, sortColor = null) {
        if (this.invuln > 0 && Math.floor(this.invuln / 3) % 2 === 0) {
            return;
        }
        let name = this.frameName();
        if (this.facing < 0 && !this.dead) {
            name += '<';
        }
        const w = gfx.width(name);
        const h = gfx.height(name);
        const x = Math.round(this.px + this.w / 2 - w / 2) - camX;
        let y = this.bottom - h - camY;
        if (this.landSquash > 2) {
            y += 1;
        }
        if (this.glow) {
            const aura = `${name}~`;
            const color = tick % 8 < 4 ? C.MOTE : C.MOTE_HI;
            gfx.tint(aura, x - 1, y - 1, color);
        } else if (sortColor !== null && Math.floor(tick / 20) % 4 !== 0) {
            // sorted by an arch: a soft glow in that color, now and then fading out for a moment
            gfx.tint(`${name}~`, x - 1, y - 1, sortColor);
        }
        if (this.flagWings && this.fluttering && this.flutterFuel > 0 && !this.onGround) {
            // after the Tower: wings of light in the colors of Josepho's own flag
            const flap = Math.floor(this.anim / 3) % 2;
            const colors = [C.MOTE, C.WHITE, C.J_BODY, C.INK];
            colors.forEach((c, i) => {
                gfx.pixel(x - 2 - i, y + 3 + i - flap * i, c);
                gfx.pixel(x + w + 1 + i, y + 3 + i - flap * i, c);
            });
        }
        gfx.draw(name, x, y);
    }
}

// ---------------------------------------------------------------------------------------------- creatures

class Walker {
    alive = true;
    state = 'walk'; // walk | squash | flip
    timer = 0;
    active = false;
    anim = 0;

    constructor(tx, ty, w, h, speed) {
        this.w = w;
        this.h = h;
        this.speed = speed;
        this.x = (tx * TILE + Math.floor((TILE - w) / 2)) * SUB;
        this.y = ((ty + 1) * TILE - h) * SUB;
        this.vx = -speed;
        this.vy = 0;
    }

    get px() {
        return Math.floor(this.x / SUB);
    }

    get py() {
        return Math.floor(this.y / SUB);
    }

    update(game) {
        const level = game.level;
        if (!this.active) {
            if (this.px < game.camX + 192 + 24 && this.px > game.camX - 40) {
                this.active = true;
            } else {
                return;
            }
        }
        this.anim++;
        if (this.state === 'squash') {
            this.timer++;
            if (this.timer > 30) {
                this.alive = false;
            }
            return;
        }
        if (this.state === 'flip') {
            this.vy = Math.min(this.vy + 4, PHYS.maxFall);
            this.x += this.vx;
            this.y += this.vy;
            if (this.py > level.ph + 20) {
                this.alive = false;
            }
            return;
        }
        this.vy = Math.min(this.vy + 5, 48);
        const res = moveBody(level, this);
        if (res.hitX) {
            this.vx = -this.vx;
        }
        if (res.landed) {
            this.vy = 0;
            if (this.turnsAtLedges) {
                const ahead = this.vx > 0 ? this.px + this.w : this.px - 1;
                if (!level.collides(ahead, this.py + this.h, 1, 1, true)) {
                    this.vx = -this.vx;
                }
            }
        }
        if (this.py > level.ph + 20) {
            this.alive = false;
        }
    }

    overlaps(p) {
        return p.px < this.px + this.w && p.px + p.w > this.px && p.py < this.py + this.h && p.py + p.h > this.py;
    }

    flip(game, dir) {
        this.state = 'flip';
        this.vy = -40;
        this.vx = dir * 10;
        game.fx.burst(this.px + this.w / 2, this.py + this.h / 2, 8, [C.GREY_LT, C.WHITE], 1);
    }
}

export class Greyling extends Walker {
    stompable = true;
    turnsAtLedges = false;

    constructor(tx, ty) {
        super(tx, ty, 8, 7, 6);
    }

    /**
     * Level 5 on: a stomp frees a greyling instead of squashing it. It gets its colors back, glows (a light for
     * aura tiles) and runs off ahead; after a while it is gone - home, wherever that is.
     */
    free() {
        this.state = 'freed';
        this.timer = 0;
        this.vx = 22;
        this.vy = -30;
    }

    update(game) {
        if (this.state === 'freed') {
            this.anim++;
            this.timer++;
            this.vy = Math.min(this.vy + 5, 48);
            const res = moveBody(game.level, this);
            if (res.hitX) {
                // a wall: hop over it if it is low, turn around if not
                if (res.landed || this.vy === 0) {
                    this.vy = -52;
                }
                if (this.timer % 90 === 89) {
                    this.vx = -this.vx;
                }
            }
            if (res.landed) {
                this.vy = 0;
            }
            if (this.timer > 900 || this.py > game.level.ph + 20) {
                this.alive = false;
            }
            if (this.anim % 12 === 0) {
                game.fx.add({ kind: 'px', x: this.px + 4, y: this.py + 2, vx: 0, vy: -0.3, life: 30, color: C.SPEC0 + (this.anim % 6) });
            }
            return;
        }
        super.update(game);
        // they exhale grey vapor: the color they drank
        if (this.active && this.state === 'walk' && this.anim % 40 === 0) {
            game.fx.add({ kind: 'px', x: this.px + 2 + (this.anim % 5), y: this.py - 1, vx: 0, vy: -0.25, life: 30, color: C.GREY_LT });
        }
    }

    render(gfx, camX, camY) {
        const x = this.px - 1 - camX;
        const y = this.py + this.h - 8 - camY;
        if (this.state === 'squash') {
            gfx.draw('greylingFlat', x, y);
            return;
        }
        if (this.state === 'freed') {
            const name = (Math.floor(this.anim / 5) % 2 ? 'greylingFree1' : 'greylingFree0') + (this.vx > 0 ? '<' : '');
            gfx.draw(name, x, y);
            return;
        }
        let name = Math.floor(this.anim / 10) % 2 ? 'greyling1' : 'greyling0';
        if (this.vx > 0) {
            name += '<';
        }
        if (this.state === 'flip') {
            gfx.draw(name, x, y - 2);
            return;
        }
        gfx.draw(name, x, y);
    }
}

export class Thornback extends Walker {
    stompable = false;
    turnsAtLedges = true;

    constructor(tx, ty) {
        super(tx, ty, 8, 8, 4);
    }

    render(gfx, camX, camY) {
        let name = Math.floor(this.anim / 12) % 2 ? 'thorn1' : 'thorn0';
        if (this.vx > 0) {
            name += '<';
        }
        gfx.draw(name, this.px - 1 - camX, this.py + this.h - 9 - camY);
    }
}

// ---------------------------------------------------------------------------------------------- objects

export class Mote {
    taken = false;

    constructor(tx, ty) {
        this.x = tx * TILE + 1;
        this.y = ty * TILE + 1;
        this.phase = (tx * 7 + ty * 3) % 32;
    }

    hits(p) {
        return p.px < this.x + 7 && p.px + p.w > this.x - 1 && p.py < this.y + 7 && p.py + p.h > this.y - 1;
    }

    render(gfx, camX, camY, tick) {
        const f = Math.floor((tick + this.phase) / 8) % 4;
        const bob = Math.round(Math.sin((tick + this.phase * 4) * 0.08));
        gfx.draw(`mote${f}`, this.x - camX, this.y + bob - camY);
    }
}

/** A mote that pops out of a prism block and is collected at once. */
export class PopMote {
    alive = true;
    t = 0;

    constructor(x, y) {
        this.x = x;
        this.y = y;
        this.vy = -3.2;
    }

    update() {
        this.t++;
        this.y += this.vy;
        this.vy += 0.22;
        if (this.t > 24) {
            this.alive = false;
        }
    }

    render(gfx, camX, camY) {
        gfx.draw(`mote${Math.floor(this.t / 3) % 4}`, this.x - camX, this.y - camY);
    }
}

/** The glow petal: rises out of its block, then floats until Josepho takes it. */
export class Petal {
    alive = true;
    t = 0;

    constructor(tx, ty) {
        this.x = tx * TILE;
        this.baseY = ty * TILE;
        this.y = this.baseY;
    }

    update() {
        this.t++;
        if (this.t < 32) {
            this.y = this.baseY - Math.floor(this.t / 4);
        } else {
            this.y = this.baseY - 9 + Math.round(Math.sin(this.t * 0.07) * 1.5);
        }
    }

    hits(p) {
        return this.t > 16 && p.px < this.x + 8 && p.px + p.w > this.x && p.py < this.y + 8 && p.py + p.h > this.y;
    }

    render(gfx, camX, camY) {
        gfx.draw('petal', this.x - camX, this.y - camY);
    }
}

export class Prism {
    awake = false;
    t = 0;

    constructor(tx, ty, index) {
        this.index = index;
        this.cx = tx * TILE + 4;
        this.bottom = (ty + 1) * TILE;
    }

    /** Touching anywhere in its column counts, so it cannot be jumped over by accident. */
    hits(p) {
        // (and near its height - a jump over it counts - so in a tall level the floors under and over it do not)
        return !this.awake && p.px + p.w > this.cx - 5 && p.px < this.cx + 5 && p.py < this.bottom && p.bottom > this.bottom - 56;
    }

    render(gfx, camX, camY, tick) {
        const name = this.awake ? 'prismAwake' : 'prismDormant';
        const x = this.cx - 6 - camX;
        const top = this.bottom - 18 - camY;
        const bob = this.awake ? Math.round(Math.sin(tick * 0.06) * 1.5) - 1 : 0;
        gfx.drawPart(name, 0, 0, 12, 12, x, top + bob);
        gfx.drawPart(name, 0, 13, 12, 5, x, top + 13);
        if (!this.awake && tick % 90 < 3) {
            gfx.pixel(x + 5, top + 3, C.WHITE);
        }
    }
}

export class GreatPrism {
    awake = false;

    constructor(tx, ty) {
        this.cx = tx * TILE + 4;
        this.bottom = (ty + 1) * TILE;
    }

    hits(p) {
        // (and at its height: in a tall level the flag may stand right above the start)
        return !this.awake && p.px + p.w > this.cx - 6 && p.px < this.cx + 6 && p.py < this.bottom && p.bottom > this.bottom - 32;
    }

    render(gfx, camX, camY, tick) {
        const x = this.cx - 10 - camX;
        const top = this.bottom - 30 - camY;
        const bob = Math.round(Math.sin(tick * 0.05) * 2) - 2;
        gfx.drawPart('greatPrism', 0, 0, 20, 23, x, top + bob);
        gfx.drawPart('greatPrism', 0, 23, 20, 7, x, top + 23);
        // light rays around it
        if (!this.awake) {
            for (let i = 0; i < 6; i++) {
                const a = tick * 0.02 + i * 1.047;
                const r = 16 + Math.sin(tick * 0.1 + i) * 2;
                gfx.pixel(this.cx - camX + Math.cos(a) * r, top + 11 + bob + Math.sin(a) * r * 0.6, C.SPEC0 + i);
            }
        }
    }
}

export class Lantern {
    lit = false;

    constructor(tx, ty) {
        this.tx = tx;
        this.ty = ty;
        this.x = tx * TILE + 1;
        this.bottom = (ty + 1) * TILE;
    }

    /** Passing its column lights it, even mid-jump. */
    hits(p) {
        // (and near its height - a jump over it counts - so a lantern a floor up does not light from below)
        return p.px < this.x + 6 && p.px + p.w > this.x && p.py < this.bottom && p.bottom > this.bottom - 56;
    }

    render(gfx, camX, camY) {
        gfx.draw(this.lit ? 'lanternOn' : 'lanternOff', this.x - camX, this.bottom - 14 - camY);
    }
}

export class Sign {
    constructor(tx, ty, index) {
        this.index = index;
        this.x = tx * TILE - 1;
        this.bottom = (ty + 1) * TILE;
        this.read = false;
    }

    near(p) {
        return p.px + p.w > this.x - 2 && p.px < this.x + 12 && p.bottom > this.bottom - 20 && p.py < this.bottom;
    }

    render(gfx, camX, camY, tick) {
        const x = this.x - camX;
        const y = this.bottom - 10 - camY;
        gfx.draw('sign', x, y);
        if (!this.read) {
            const bob = Math.floor(tick / 15) % 2;
            gfx.text('!', x + 4, y - 8 - bob, C.MOTE);
        }
    }
}

export class Bell {
    squash = 0;

    constructor(tx, ty) {
        this.x = tx * TILE;
        this.bottom = (ty + 1) * TILE;
    }

    get padTop() {
        return this.bottom - 6;
    }

    render(gfx, camX, camY, open) {
        const name = !open ? 'bellClosed' : this.squash > 0 ? 'bellSquash' : 'bellOpen';
        gfx.draw(name, this.x - camX, this.bottom - 10 - camY);
    }
}

export class Decor {
    constructor(ch, tx, ty) {
        this.ch = ch;
        this.tx = tx;
        this.x = tx * TILE;
        this.bottom = (ty + 1) * TILE;
        this.variant = (tx * 13 + ty * 7) % 3;
    }

    render(gfx, camX, camY, bloom, tick) {
        if (this.x < camX - 20 || this.x > camX + 200) {
            return;
        }
        if (this.ch === 'T') {
            gfx.draw(this.tree ?? 'tree', this.x - 4 - camX, this.bottom - 24 - camY);
        } else if (this.ch === 'c') {
            // a clerk behind the counter, stamping forms
            const x = this.x - 1 - camX;
            const y = this.bottom - camY;
            gfx.draw(Math.floor((tick + this.tx * 17) / 18) % 3 === 0 ? 'clerk1' : 'clerk0', x, y - 12);
            gfx.rect(x - 3, y - 5, 16, 5, C.WOOD_DK);
            gfx.rect(x - 3, y - 5, 16, 1, C.WOOD);
        } else {
            const name = bloom ? `flower${this.variant}` : 'flowerBud';
            const sway = bloom && Math.floor((tick + this.tx * 11) / 40) % 2 ? 1 : 0;
            gfx.draw(name, this.x + sway - camX, this.bottom - 9 - camY);
        }
    }
}

// ---------------------------------------------------------------------------------------------- level 2 on

/**
 * Driftwood: a floating plank that bobs on the water and drifts slowly back and forth. Josepho can stand on
 * it (the game moves Josepho along with it). Position in whole pixels; `dx`/`dy` is the last frame's motion.
 */
export class Driftwood {
    w = 24;
    h = 4;

    constructor(tx, ty) {
        this.homeX = tx * TILE - 8;
        // put 'd' just above the water: the plank then sits half in it, its lower edge under the surface
        this.baseY = ty * TILE + 7;
        this.x = this.homeX;
        this.y = this.baseY;
        this.t = (tx * 17) % 200;
        this.range = 20; // pixels to each side
        this.dx = 0;
        this.dy = 0;
    }

    update(level) {
        this.t++;
        // floats while its water is there; when the water is drained it settles on the sea floor
        this.sunk ??= 0;
        const floating = level.isWater(this.homeX + 12, this.baseY + 6);
        if (floating) {
            this.sunk = Math.max(0, this.sunk - 1);
        } else if (!level.collides(this.x + 2, this.baseY + this.sunk + this.h, this.w - 4, 1, true)) {
            this.sunk = Math.min(this.sunk + 2, 64);
        }
        const drifting = floating ? Math.sin(this.t * 0.012) * this.range : this.x - this.homeX;
        const nx = Math.round(this.homeX + drifting);
        const ny = Math.round(this.baseY + this.sunk + (floating ? Math.sin(this.t * 0.06) * 1.2 : 0));
        this.dx = nx - this.x;
        this.dy = ny - this.y;
        this.x = nx;
        this.y = ny;
    }

    render(gfx, camX, camY) {
        gfx.draw('drift', this.x - camX, this.y - 1 - camY);
    }
}

// how the leaping fish behave
const FISH = {
    leapSpeed: 2.0, // up to about 2.5 tiles above the surface
    gravity: 0.1,
    drift: 0.4, // sideways speed during a leap
    waitMin: 180, // frames between leaps (3-5 seconds)
    waitMax: 300,
    near: 72, // only leaps when Josepho is this close (pixels, sideways)
};

/**
 * Leaping fish: waits under the surface, then leaps out in an arc and dives back. Stompable like a greyling.
 * It only leaps when Josepho is near, and always lands back in its own water. Where its water has been
 * drained (the color is off), it lies on the sea floor and only flops - harmless.
 */
export class Fish {
    alive = true;
    state = 'swim'; // swim | leap | squash | stranded
    w = 8;
    h = 6;
    stompable = true;
    active = true;
    timer = 0;

    constructor(tx, ty) {
        this.homeX = tx * TILE;
        this.homeY = ty * TILE + 2;
        this.x = this.homeX;
        this.y = this.homeY;
        this.vy = 0;
        this.dir = -1;
        this.wait = FISH.waitMin + ((tx * 37) % (FISH.waitMax - FISH.waitMin));
        this.minX = null; // the stretch of its water, found on the first update
        this.maxX = null;
    }

    /** The water the fish lives in, left to right on its row (whether or not its color is on right now). */
    findWater(level) {
        const ty = Math.floor((this.homeY + 3) / TILE);
        const isWaterTile = (tx) => level.legend[level.tile(tx, ty)]?.kind === 'water';
        let left = Math.floor((this.homeX + 4) / TILE);
        let right = left;
        while (isWaterTile(left - 1)) {
            left--;
        }
        while (isWaterTile(right + 1)) {
            right++;
        }
        this.minX = left * TILE + 1;
        this.maxX = (right + 1) * TILE - this.w - 1;
    }

    get px() {
        return Math.round(this.x);
    }

    get py() {
        return Math.round(this.y);
    }

    overlaps(p) {
        return p.px < this.px + this.w && p.px + p.w > this.px && p.py < this.py + this.h && p.py + p.h > this.py;
    }

    update(game) {
        const level = game.level;
        this.timer++;
        if (this.minX === null) {
            this.findWater(level);
        }
        if (this.state === 'squash') {
            this.y += 1;
            if (this.timer > 30) {
                this.alive = false;
            }
            return;
        }
        const watery = level.isWater(this.homeX + 4, this.homeY + 3);
        if (!watery) {
            // drained: drop to the floor and flop
            if (this.state !== 'stranded') {
                this.state = 'stranded';
                this.vy = 0;
            }
            if (!level.collides(this.px, this.py + this.h, this.w, 1, true)) {
                this.vy = Math.min(this.vy + 0.25, 3);
                this.y += this.vy;
            }
            return;
        }
        if (this.state === 'stranded') {
            // the water came back: swim up home
            this.y += (this.homeY - this.y) * 0.1;
            if (Math.abs(this.y - this.homeY) < 1) {
                this.state = 'swim';
                this.y = this.homeY;
            }
            return;
        }
        if (this.state === 'swim') {
            this.x = Math.max(this.minX, Math.min(this.maxX, this.homeX + Math.sin(this.timer * 0.03) * 6));
            const near = Math.abs(game.player.cx - (this.x + this.w / 2)) < FISH.near;
            if (this.timer > this.wait && near) {
                this.state = 'leap';
                this.vy = -FISH.leapSpeed;
                this.dir = game.player.cx < this.x ? -1 : 1;
                this.timer = 0;
            }
            return;
        }
        // leap: an arc that never leaves its own water
        this.vy += FISH.gravity;
        this.y += this.vy;
        this.x = Math.max(this.minX, Math.min(this.maxX, this.x + this.dir * FISH.drift));
        if (this.vy > 0 && this.y >= this.homeY) {
            this.y = this.homeY;
            this.homeX = this.x;
            this.state = 'swim';
            this.timer = 0;
            this.wait = FISH.waitMin + ((Math.round(this.homeX) * 7) % (FISH.waitMax - FISH.waitMin));
            game.fx.splash(this.x + 4, this.homeY);
        }
    }

    get harmless() {
        return this.state === 'stranded' || this.state === 'squash';
    }

    render(gfx, camX, camY) {
        const x = this.px - 1 - camX;
        const y = this.py - camY;
        if (this.state === 'stranded') {
            gfx.draw('fishFlop', x, y - 1 + (Math.floor(this.timer / 12) % 2));
            return;
        }
        let name = Math.floor(this.timer / 8) % 2 ? 'fish1' : 'fish0';
        if (this.dir > 0) {
            name += '<';
        }
        gfx.draw(name, x, y);
    }
}

/** A lost shade: one of three hidden in each level. */
export class Shade {
    taken = false;

    constructor(tx, ty, index) {
        this.index = index;
        this.x = tx * TILE;
        this.y = ty * TILE;
    }

    hits(p) {
        return p.px < this.x + 8 && p.px + p.w > this.x && p.py < this.y + 8 && p.py + p.h > this.y;
    }

    render(gfx, camX, camY, tick) {
        const bob = Math.round(Math.sin(tick * 0.07 + this.index) * 1.5);
        gfx.draw('shade', this.x - camX, this.y + bob - camY);
        if (tick % 40 < 3) {
            gfx.pixel(this.x + 3 - camX, this.y - 2 + bob - camY, C.WHITE);
        }
    }
}

// ---------------------------------------------------------------------------------------------- level 3 on

// how a Skatulka behaves
const BOX = {
    reach: 26, // wakes up when Josepho is this close (pixels, sideways)
    warn: 24, // frames it rattles in the ground first, peeking out - time to stop or jump over it
    peek: 4, // pixels it peeks out while it rattles
    rise: 8, // frames to come up (and to go down)
    snap: 12, // frames the lid stays open, then closed, then open...
    snaps: 3, // lid openings each time it comes up
    rest: 80, // frames it stays hidden before it can come up again
};

/**
 * Skatulka: one of the Sorter's boxes, hidden in the ground. When Josepho comes close it rattles (a warning),
 * pops up and snaps its lid a few times, then hides again. From the side, an open lid bites. From above it can
 * always be stomped - landing on the lid slams it shut for good, open or not - once at least half of the box is
 * out of the ground. It is drawn before the tiles, so the ground covers the part of it still underground.
 */
export class Skatulka {
    alive = true;
    active = true;
    behindTiles = true;
    w = 10;
    h = 10;
    state = 'hidden'; // hidden | warn | rising | snapping | sinking | squash | flat
    timer = 0;
    rest = 0;

    constructor(tx, ty) {
        this.x = tx * TILE - 1;
        this.bottom = (ty + 1) * TILE;
        this.sunk = this.h; // pixels still in the ground
    }

    get px() {
        return this.x;
    }

    /** Top of the part above the ground. */
    get py() {
        return this.bottom - this.h + this.sunk;
    }

    get open() {
        return this.state === 'snapping' && Math.floor(this.timer / BOX.snap) % 2 === 0;
    }

    /** Landing on it from above always shuts it (the game only asks while it is out of the ground). */
    get stompable() {
        return true;
    }

    get harmless() {
        return this.state === 'hidden' || this.state === 'flat' || this.sunk > 5;
    }

    overlaps(p) {
        return p.px < this.x + this.w && p.px + p.w > this.x && p.py < this.bottom && p.py + p.h > this.py;
    }

    update(game) {
        this.timer++;
        // where its top was before this frame's move: a box rising under a falling Josepho is still a stomp
        this.prevTop = this.py;
        const p = game.player;
        switch (this.state) {
            case 'hidden':
                if (this.rest > 0) {
                    this.rest--;
                } else if (Math.abs(p.cx - (this.x + this.w / 2)) < BOX.reach && Math.abs(p.bottom - this.bottom) < 24) {
                    this.state = 'warn';
                    this.timer = 0;
                }
                break;
            case 'warn': {
                // peeks out and rattles: a warning before it comes up
                this.sunk = this.h - BOX.peek;
                if (this.timer % 8 === 0) {
                    game.sound.play('bump', { pitch: 1.8, volume: 0.5 });
                }
                // it never comes up under Josepho's feet: while they stand on its spot, it only rattles
                const onTop = p.px + p.w > this.x && p.px < this.x + this.w && Math.abs(p.bottom - this.bottom) < 3;
                if (this.timer >= BOX.warn && !onTop) {
                    this.state = 'rising';
                    this.timer = 0;
                }
                break;
            }
            case 'rising':
                // from the peek up to fully out
                this.sunk = Math.max(0, this.h - BOX.peek - Math.round((this.timer / BOX.rise) * (this.h - BOX.peek)));
                if (this.sunk === 0) {
                    this.state = 'snapping';
                    this.timer = 0;
                }
                break;
            case 'snapping':
                if (this.timer % BOX.snap === 0 && this.open) {
                    game.sound.play('stomp', { pitch: 1.6, volume: 0.5 });
                }
                if (this.timer >= BOX.snap * BOX.snaps * 2) {
                    this.state = 'sinking';
                    this.timer = 0;
                }
                break;
            case 'sinking':
                this.sunk = Math.min(this.h, Math.round((this.timer / BOX.rise) * this.h));
                if (this.sunk === this.h) {
                    this.state = 'hidden';
                    this.rest = BOX.rest;
                }
                break;
            case 'squash':
                // stomped while shut: it stays a flat, harmless box
                this.state = 'flat';
                this.sunk = 0;
                game.fx.burst(this.x + 5, this.bottom - 4, 8, [C.GREY_LT, C.WHITE], 1);
                break;
        }
    }

    /**
     * Drawn after the tiles: when hidden, a thin crack in the ground gives it away; when it warns, its lid
     * rattles in front of the grass so the warning cannot be missed.
     */
    renderFront(gfx, camX, camY) {
        if (this.state === 'hidden') {
            gfx.rect(this.x + 2 - camX, this.bottom - camY, this.w - 4, 1, C.INK);
        } else if (this.state === 'warn') {
            const rattle = Math.floor(this.timer / 3) % 2 ? 1 : -1;
            gfx.drawPart('kBoxClosed', 0, 2, this.w, 4, this.x + rattle - camX, this.bottom - 4 - camY);
        }
    }

    render(gfx, camX, camY) {
        if (this.state === 'hidden' || this.state === 'warn') {
            return;
        }
        const name = this.state === 'flat' ? 'kBoxFlat' : this.open ? 'kBoxOpen' : 'kBoxClosed';
        gfx.draw(name, this.x - camX, this.bottom - this.h + this.sunk - camY);
    }
}

// ---------------------------------------------------------------------------------------------- level 4 on

/**
 * The Sorter's arch: walking (or jumping) through it sorts Josepho - its `turnsOn` colors come on and its
 * `turnsOff` colors go grey. It works from either side. The white arch of level 4 turns both banks on at once.
 * Placed with its foot on the map cell of its character; 3 tiles tall.
 */
export class Arch {
    h = 24;

    constructor(tx, ty, entry, stripeIndex) {
        this.entry = entry;
        this.cx = tx * TILE + 4;
        this.bottom = (ty + 1) * TILE;
        this.top = this.bottom - this.h;
        this.offset = (stripeIndex[entry.shows] ?? 0) * 2; // hint shades of the color it shows
        this.flash = 0;
    }

    /** Did Josepho's middle cross the arch's middle this frame (either way), inside its height? */
    crossed(p, prevCx) {
        const through = (prevCx < this.cx && p.cx >= this.cx) || (prevCx > this.cx && p.cx <= this.cx);
        return through && p.py < this.bottom && p.bottom > this.top;
    }

    render(gfx, camX, camY) {
        const x = this.cx - 5 - camX;
        gfx.draw('arch', x, this.top - camY, this.offset);
        if (this.flash > 0) {
            this.flash--;
            gfx.frame(x - 1, this.top - 1 - camY, 12, this.h + 2, C.WHITE);
        }
    }
}

// how a flutterer moves
const FLY = {
    range: 28, // pixels it flies to each side of its home
    speed: 0.5,
    bob: 6, // pixels up and down while flying
    rise: 0.8, // taking off again, pixels per frame
    walk: 0.3,
};

/**
 * Flutterer (level 4): a grey creature with wings in one color (legend kind 'flyer', `gate` = the color). The
 * world's rule - colored things have volume, grey ones do not - holds for its wings too: while its color is on
 * it flies back and forth around its home; while it is grey its wings cannot carry it, so it drops to the ground
 * and toddles about like a greyling (and takes off again when the color comes back). Stompable either way;
 * from the side it hurts.
 */
export class Flyer {
    alive = true;
    active = true;
    stompable = true;
    w = 8;
    h = 6;
    state = 'fly'; // fly | fall | walk | rise | squash
    timer = 0;

    constructor(tx, ty, entry, stripeIndex) {
        this.gate = entry.gate;
        this.offset = (stripeIndex[entry.gate] ?? 0) * 4; // the wings' stripe
        this.homeX = tx * TILE;
        this.homeY = ty * TILE + 1;
        this.x = this.homeX;
        this.y = this.homeY;
        this.vx = -FLY.walk;
        this.vy = 0;
        this.dir = -1;
        this.t = (tx * 13) % 100;
    }

    get px() {
        return Math.round(this.x);
    }

    get py() {
        return Math.round(this.y);
    }

    get harmless() {
        return this.state === 'squash';
    }

    overlaps(p) {
        return p.px < this.px + this.w && p.px + p.w > this.px && p.py < this.py + this.h && p.py + p.h > this.py;
    }

    update(game) {
        const level = game.level;
        this.timer++;
        this.t++;
        if (this.state === 'squash') {
            if (this.timer > 30) {
                this.alive = false;
            }
            return;
        }
        const flying = !!level.gates[this.gate];
        if (flying) {
            if (this.state === 'fall' || this.state === 'walk') {
                this.state = 'rise';
            }
            if (this.state === 'rise') {
                // back up to where it flies
                this.y -= FLY.rise;
                this.x += (this.homeX - this.x) * 0.02;
                if (this.y <= this.homeY) {
                    this.y = this.homeY;
                    this.state = 'fly';
                }
                return;
            }
            // flying: back and forth, bobbing
            this.x += this.dir * FLY.speed;
            if (this.x < this.homeX - FLY.range) {
                this.dir = 1;
            } else if (this.x > this.homeX + FLY.range) {
                this.dir = -1;
            }
            this.y = this.homeY + Math.sin(this.t * 0.05) * FLY.bob;
            return;
        }
        // grey wings: down to the ground, then toddle
        if (this.state === 'fly' || this.state === 'rise') {
            this.state = 'fall';
            this.vy = 0;
        }
        const onGround = level.collides(this.px + 1, this.py + this.h, this.w - 2, 1, true);
        if (!onGround) {
            this.vy = Math.min(this.vy + 0.15, 2.5);
            for (let i = 0; i < Math.ceil(this.vy); i++) {
                if (level.collides(this.px + 1, this.py + this.h, this.w - 2, 1, true)) {
                    break;
                }
                this.y += Math.min(1, this.vy);
            }
            return;
        }
        this.state = 'walk';
        this.vy = 0;
        const ahead = this.vx > 0 ? this.px + this.w : this.px - 1;
        const wall = level.collides(ahead, this.py, 1, this.h - 1);
        const edge = !level.collides(ahead, this.py + this.h, 1, 1, true);
        if (wall || edge) {
            this.vx = -this.vx;
        } else {
            this.x += this.vx;
        }
        this.dir = Math.sign(this.vx);
    }

    render(gfx, camX, camY) {
        const x = this.px - camX;
        const y = this.py - camY;
        if (this.state === 'squash') {
            gfx.draw('flyBody', x, y + 2);
            return;
        }
        const up = this.state === 'fly' || this.state === 'rise';
        const wings = up ? (Math.floor(this.t / 6) % 2 ? 'flyWings0' : 'flyWings1') : 'flyWingsFold';
        gfx.draw(wings, x - 2, y - 3, this.offset);
        gfx.draw(this.dir > 0 ? 'flyBody<' : 'flyBody', x, y);
    }
}

// ---------------------------------------------------------------------------------------------- level 5 on

/**
 * A freed greyling that stays with Josepho in a dark level (up to three): it flies a little ahead and above,
 * the way Josepho faces, a bit behind in time, and lights the way. At the end of the level it flies home.
 */
export class Companion {
    // where each of the three flies, relative to Josepho: ahead (in the direction Josepho faces) and up
    static SLOTS = [
        { ahead: 18, up: -14 },
        { ahead: 30, up: -22 },
        { ahead: 10, up: -26 },
    ];

    constructor(x, y, slot) {
        this.x = x;
        this.y = y;
        this.slot = slot;
        this.t = slot * 40;
        this.dir = 1;
        this.leaving = false;
    }

    get cx() {
        return this.x + 4;
    }

    get cy() {
        return this.y + 3;
    }

    update(p) {
        this.t++;
        if (this.leaving) {
            // home: up and away, waving
            this.y -= 1.2;
            this.x += Math.sin(this.t * 0.2) * 0.8;
            return;
        }
        const s = Companion.SLOTS[this.slot];
        const tx = p.cx + p.facing * s.ahead - 4;
        const ty = p.py + s.up + Math.sin(this.t * 0.07 + this.slot * 2) * 3;
        this.dir = tx > this.x + 1 ? 1 : tx < this.x - 1 ? -1 : this.dir;
        this.x += (tx - this.x) * 0.07;
        this.y += (ty - this.y) * 0.07;
    }

    render(gfx, camX, camY) {
        const x = Math.round(this.x) - 1 - camX;
        const y = Math.round(this.y) - 1 - camY;
        // little wings of light, flapping
        const flap = Math.floor(this.t / 5) % 2;
        gfx.pixel(x - 1, y + 2 - flap, C.WHITE);
        gfx.pixel(x - 2, y + 1 - flap * 2, C.WHITE);
        gfx.pixel(x + 10, y + 2 - flap, C.WHITE);
        gfx.pixel(x + 11, y + 1 - flap * 2, C.WHITE);
        gfx.draw((flap ? 'greylingFree1' : 'greylingFree0') + (this.dir > 0 ? '<' : ''), x, y);
    }
}

/**
 * A firefly in a dark level: drifts slowly around its home and glows, pulsing. Only for the mood - its light
 * does not give aura tiles their volume.
 */
export class Firefly {
    constructor(x, y, seed) {
        this.homeX = x;
        this.homeY = y;
        this.t = seed * 97;
        this.x = x;
        this.y = y;
    }

    update() {
        this.t++;
        this.x = this.homeX + Math.sin(this.t * 0.011) * 18 + Math.sin(this.t * 0.037) * 4;
        this.y = this.homeY + Math.sin(this.t * 0.017) * 10;
    }

    /** Its glow radius right now (pixels): a slow pulse. */
    get glow() {
        return 7 + Math.sin(this.t * 0.05) * 3;
    }

    render(gfx, camX, camY) {
        const x = Math.round(this.x) - camX;
        const y = Math.round(this.y) - camY;
        gfx.pixel(x, y, C.MOTE_HI);
        if (this.glow > 8) {
            gfx.pixel(x + 1, y, C.MOTE);
        }
    }
}

// ---------------------------------------------------------------------------------------------- level 6 on

/**
 * An office lamp (legend kind 'lamp'): it hangs under the ceiling and shines a column of its color straight
 * down, `width` tiles wide (3 by default), to the first solid tile. With `range` (tiles, + right / - left first)
 * and `speed` (pixels per frame) it rides a rail back and forth. Beam tiles of its color have volume in its light.
 */
export class Lamp {
    constructor(tx, ty, entry, stripeIndex) {
        this.gate = entry.gate;
        this.offset = (stripeIndex[entry.gate] ?? 0) * 2; // hint shades of its color
        this.homeX = tx * TILE + 4;
        this.x = this.homeX;
        this.top = ty * TILE;
        this.range = (entry.range ?? 0) * TILE;
        this.speed = entry.speed ?? 0;
        this.dir = Math.sign(this.range) || 1;
        this.width = (entry.width ?? 3) * TILE;
        this.bottom = this.top + TILE;
    }

    update(level) {
        if (this.range && this.speed) {
            this.x += this.dir * this.speed;
            const a = Math.min(this.homeX, this.homeX + this.range);
            const b = Math.max(this.homeX, this.homeX + this.range);
            if (this.x <= a) {
                this.x = a;
                this.dir = 1;
            } else if (this.x >= b) {
                this.x = b;
                this.dir = -1;
            }
        }
        // the light reaches down to the first solid tile under the lamp
        const tx = Math.floor(this.x / TILE);
        let ty = Math.floor(this.top / TILE) + 1;
        while (ty < level.h && !level.isSolidTile(level.tile(tx, ty), tx, ty)) {
            ty++;
        }
        this.bottom = ty * TILE;
    }

    get beam() {
        return { x0: this.x - this.width / 2, x1: this.x + this.width / 2, y0: this.top + 4, y1: this.bottom, gate: this.gate };
    }

    /** color: the hint slot of its color; phase: which dither rows (two lamps' light interleaves where they meet). */
    render(gfx, camX, camY, color, phase) {
        const x = Math.round(this.x) - camX;
        const top = this.top - camY;
        if (this.range) {
            const a = Math.min(this.homeX, this.homeX + this.range) - camX;
            gfx.rect(a - 4, top - 1, Math.abs(this.range) + 8, 1, C.GREY_DK);
        }
        // the light: a dotted column, thick right under the lamp and thinning out below, so it reads as light
        // coming out of the lamp
        const x0 = Math.round(x - this.width / 2);
        for (let y = top + 4; y < this.bottom - camY; y++) {
            if (y >= 0 && y < 108) {
                gfx.ditherRow(y - top < 14 ? 'dither50' : 'dither25', x0, y, this.width, color, phase);
            }
        }
        // a glint on the shade
        gfx.rect(x - 2, top + 4, 4, 1, color);
        gfx.rect(x - 1, top - 1, 2, 1, C.INK);
        gfx.draw('lamp', x - 4, top, this.offset);
    }
}

// how a stamp behaves
const STAMP = {
    reach: 12, // starts when Josepho's middle is this close to its middle (pixels, sideways) and below it
    warn: 30, // frames it shakes first
    gravity: 0.35,
    maxFall: 5,
    rest: 50, // frames it stays down
    rise: 0.6, // pixels per frame going back up
    cool: 40, // frames at the top before it can fall again
};

/**
 * The Sorter's stamp (level 6): it hangs under the ceiling; when Josepho steps under it, it shakes, drops like a
 * stone and stamps ZAMITNUTO on the floor, then slowly rises again. It hurts while falling and lying on the
 * floor, never while shaking or rising; it cannot be stomped.
 */
export class Stamp {
    alive = true;
    active = true;
    stompable = false;
    w = 16;
    h = 12;
    state = 'wait'; // wait | warn | fall | land | rise
    timer = 0;

    constructor(tx, ty) {
        this.x = tx * TILE - 4;
        this.homeY = ty * TILE;
        this.y = this.homeY;
        this.vy = 0;
    }

    get px() {
        return Math.round(this.x);
    }

    get py() {
        return Math.round(this.y);
    }

    get harmless() {
        return this.state !== 'fall' && this.state !== 'land';
    }

    overlaps(p) {
        return p.px < this.px + this.w && p.px + p.w > this.px && p.py < this.py + this.h && p.py + p.h > this.py;
    }

    update(game) {
        const level = game.level;
        const p = game.player;
        this.timer++;
        switch (this.state) {
            case 'wait':
                if (this.timer > STAMP.cool && Math.abs(p.cx - (this.x + this.w / 2)) < STAMP.reach && p.py > this.y) {
                    this.state = 'warn';
                    this.timer = 0;
                }
                break;
            case 'warn':
                if (this.timer % 6 === 0) {
                    game.sound.play('bump', { pitch: 0.6, volume: 0.5 });
                }
                if (this.timer >= STAMP.warn) {
                    this.state = 'fall';
                    this.vy = 0;
                }
                break;
            case 'fall':
                this.vy = Math.min(this.vy + STAMP.gravity, STAMP.maxFall);
                for (let i = 0; i < Math.ceil(this.vy); i++) {
                    if (level.collides(this.px + 1, this.py + this.h, this.w - 2, 1, true)) {
                        this.state = 'land';
                        this.timer = 0;
                        game.fx.kick(3);
                        game.sound.play('stomp', { pitch: 0.5 });
                        game.stampMark(this.px + this.w / 2, this.py + this.h);
                        break;
                    }
                    this.y += 1;
                }
                break;
            case 'land':
                if (this.timer >= STAMP.rest) {
                    this.state = 'rise';
                }
                break;
            case 'rise':
                this.y -= STAMP.rise;
                if (this.y <= this.homeY) {
                    this.y = this.homeY;
                    this.state = 'wait';
                    this.timer = 0;
                }
                break;
        }
    }

    render(gfx, camX, camY) {
        const shake = this.state === 'warn' ? (Math.floor(this.timer / 2) % 2 ? 1 : -1) : 0;
        const x = this.px + shake - camX;
        const y = this.py - camY;
        // the rod it hangs on
        const rodTop = this.homeY - 8 - camY;
        gfx.rect(x + 7, rodTop, 2, y - rodTop, C.GREY_DK);
        gfx.draw('stamp', x, y);
    }
}

// ---------------------------------------------------------------------------------------------- level 7 on

/**
 * A compass stone (legend kind 'pole'): one pole, `side` 'N' or 'S', of a `pair`. Alone it does nothing; when both
 * poles of its pair are awake, the field line between them (arc tiles of that pair) gets its volume. A pole wakes
 * when Josepho touches it; with `awake: true` it is lit from the start.
 */
export class Pole {
    constructor(tx, ty, entry, stripeIndex) {
        this.pair = entry.pair;
        this.side = entry.side;
        this.turnsOn = entry.turnsOn ?? [];
        this.awake = !!entry.awake;
        this.offset = (stripeIndex[entry.gate] ?? 0) * 2;
        this.x = tx * TILE;
        this.bottom = (ty + 1) * TILE;
        this.t = 0;
    }

    touches(p) {
        return p.px < this.x + 8 && p.px + p.w > this.x && p.py < this.bottom && p.bottom > this.bottom - 9;
    }

    render(gfx, camX, camY) {
        this.t++;
        const x = this.x - camX;
        const y = this.bottom - 7 - camY;
        gfx.draw('pole', x, y);
        gfx.text(this.side, x + 3, y + 2, this.awake ? C.WHITE : C.GREY_DK, null);
        if (this.awake && Math.floor(this.t / 12) % 3 !== 0) {
            gfx.draw('poleGlow', x, y - 6, this.offset);
        }
    }
}

// how an icicle behaves
const ICICLE = { reach: 9, warn: 30, gravity: 0.3, maxFall: 5, regrow: 240 };

/**
 * An icicle (`i`) under an overhang: when Josepho walks under it, it quivers and drips, then breaks off and falls;
 * it shatters on the ground and grows back after a while. It hurts only while falling.
 */
export class Icicle {
    alive = true;
    active = true;
    stompable = false;
    w = 6;
    h = 7;
    state = 'hang'; // hang | warn | fall | gone
    timer = 0;

    constructor(tx, ty) {
        this.x = tx * TILE + 1;
        this.homeY = ty * TILE;
        this.y = this.homeY;
        this.vy = 0;
    }

    get px() {
        return Math.round(this.x);
    }

    get py() {
        return Math.round(this.y);
    }

    get harmless() {
        return this.state !== 'fall';
    }

    overlaps(p) {
        return p.px < this.px + this.w && p.px + p.w > this.px && p.py < this.py + this.h && p.py + p.h > this.py;
    }

    update(game) {
        const p = game.player;
        this.timer++;
        switch (this.state) {
            case 'hang':
                if (Math.abs(p.cx - (this.x + 3)) < ICICLE.reach && p.py > this.y) {
                    this.state = 'warn';
                    this.timer = 0;
                }
                break;
            case 'warn':
                if (this.timer % 10 === 0) {
                    game.fx.add({ kind: 'px', x: this.x + 3, y: this.y + this.h, vx: 0, vy: 1.5, life: 20, color: C.WHITE });
                }
                if (this.timer >= ICICLE.warn) {
                    this.state = 'fall';
                }
                break;
            case 'fall':
                this.vy = Math.min(this.vy + ICICLE.gravity, ICICLE.maxFall);
                for (let i = 0; i < Math.ceil(this.vy); i++) {
                    if (game.level.collides(this.px + 1, this.py + this.h, this.w - 2, 1, true)) {
                        this.state = 'gone';
                        this.timer = 0;
                        game.fx.burst(this.x + 3, this.y + this.h, 10, [C.WHITE, C.GREY_LT], 1.2);
                        game.sound.play('bump', { pitch: 1.8 });
                        break;
                    }
                    this.y += 1;
                }
                break;
            case 'gone':
                if (this.timer >= ICICLE.regrow) {
                    this.state = 'hang';
                    this.y = this.homeY;
                    this.vy = 0;
                    this.timer = 0;
                }
                break;
        }
    }

    render(gfx, camX, camY) {
        if (this.state === 'gone') {
            return;
        }
        const shake = this.state === 'warn' ? (Math.floor(this.timer / 3) % 2 ? 1 : 0) : 0;
        gfx.draw('icicle', this.px + shake - camX, this.py - camY);
    }
}

/**
 * The arctic fox (`a`): white in winter, brown in summer - so which box does it belong in? It sits; when Josepho
 * comes close it runs off ahead and away. Its coat is white on ice and snow, brown on the tundra.
 */
export class Fox {
    constructor(tx, ty, white) {
        this.x = tx * TILE - 1;
        this.bottom = (ty + 1) * TILE;
        this.white = white;
        this.vx = 0;
        this.t = 0;
        this.gone = false;
    }

    update(p) {
        this.t++;
        if (this.vx === 0 && Math.abs(p.cx - this.x) < 40) {
            this.vx = 2.2;
        }
        this.x += this.vx;
        if (this.vx && this.x - p.cx > 260) {
            this.gone = true;
        }
    }

    render(gfx, camX, camY) {
        if (this.gone) {
            return;
        }
        const run = this.vx ? Math.floor(this.t / 4) % 2 : 0;
        const name = (this.white ? 'fox' : 'foxBrown') + (run ? '1' : '0') + '<';
        gfx.draw(name, Math.round(this.x) - camX, this.bottom - 7 - camY);
    }
}

// ---------------------------------------------------------------------------------------------- level 8 on

// how a Discolorer behaves: `charge` frames of breathing in, in three stages (see Discolorer), `fire` frames of ray
const DISCOLOR = { rest: 150, charge: 60, fire: 18, range: 20 };

/**
 * A Discolorer (legend kind 'discolor'): a device of the Sorter's, set in a wall or a floor (its cell is solid).
 * `dir` is where it fires - 1 right, -1 left, 'up' or 'down'; `size` how thick its ray is in tiles (1, or 2 for a
 * shaft); `rest` frames between shots; `phase` frames into the rest at the start.
 *
 * Its ray is exactly the band it draws: from the device to the first solid tile, `size` tiles thick. Before each shot
 * it breathes in for a second, louder and louder - its eye glows and it ticks; grey motes are drawn in, the ticking
 * quickens and the band's edges show as dashes; then the eye flashes in a frame, the dashes darken and the tone
 * rises - and the band fills with grey. For as long as it is there, paint in it goes grey (and loses its volume) and
 * Josepho in it loses their color. A kicked box shuts it down for good.
 */
export class Discolorer {
    alive = true;
    active = true;
    stompable = false;
    harmless = true;
    w = 8;
    h = 8;

    constructor(tx, ty, entry) {
        this.tx = tx;
        this.ty = ty;
        this.x = tx * TILE;
        this.y = ty * TILE;
        this.dir = entry.dir ?? -1;
        this.vertical = this.dir === 'up' || this.dir === 'down';
        this.step = this.dir === 'up' || this.dir === -1 ? -1 : 1;
        this.size = entry.size ?? 1;
        this.rest = entry.rest ?? DISCOLOR.rest;
        this.state = 'rest'; // rest | charge | fire | off
        this.timer = entry.phase ?? 0;
        this.path = [];
    }

    get px() {
        return this.x;
    }

    get py() {
        return this.y;
    }

    overlaps(p) {
        return p.px < this.x + 8 && p.px + p.w > this.x && p.py < this.y + 8 && p.bottom > this.y;
    }

    /**
     * The ray's cells: step by step away from the device, `size` cells thick (sideways: its own row and the ones
     * below; up or down: its own column and the ones to the right), up to the first step where every cell is solid
     * (and not paint), at most `range` steps.
     */
    trace(level) {
        const cells = [];
        for (let i = 1; i <= DISCOLOR.range; i++) {
            const across = [...Array(this.size).keys()].map((k) =>
                this.vertical ? [this.tx + k, this.ty + i * this.step] : [this.tx + i * this.step, this.ty + k],
            );
            const blocked = across.every(([x, y]) => {
                const ch = level.tile(x, y);
                return level.isSolidTile(ch) && level.legend[ch]?.kind !== 'paint';
            });
            if (blocked) {
                break;
            }
            cells.push(...across);
        }
        return cells;
    }

    /** The ray's band in pixels: { x0, x1, y0, y1 }. */
    rayBox() {
        if (!this.path.length) {
            return null;
        }
        const xs = this.path.map(([x]) => x);
        const ys = this.path.map(([, y]) => y);
        return {
            x0: Math.min(...xs) * TILE,
            x1: (Math.max(...xs) + 1) * TILE,
            y0: Math.min(...ys) * TILE,
            y1: (Math.max(...ys) + 1) * TILE,
        };
    }

    /** Does the ray's band cover this box (pixels)? */
    inRay(px0, px1, py0, py1) {
        const r = this.rayBox();
        return !!r && px1 > r.x0 && px0 < r.x1 && py1 > r.y0 && py0 < r.y1;
    }

    /** Which stage of breathing in it is at: 0 none, 1 glowing, 2 drawing in, 3 about to fire. */
    get stage() {
        if (this.state !== 'charge') {
            return 0;
        }
        return this.timer < 20 ? 1 : this.timer < 44 ? 2 : 3;
    }

    update(game) {
        if (this.state === 'off') {
            return;
        }
        if (!this.path.length) {
            this.path = this.trace(game.level);
        }
        this.timer++;
        if (this.state === 'rest' && this.timer >= this.rest) {
            this.state = 'charge';
            this.timer = 0;
        } else if (this.state === 'charge') {
            // louder and faster as it breathes in
            const every = [0, 15, 6, 3][this.stage];
            if (this.timer % every === 0 && this.onScreen(game)) {
                game.sound.play('text', { pitch: 0.5 + this.stage * 0.35 + this.timer / 120, volume: 0.3 + this.stage * 0.2 });
            }
            if (this.stage >= 2 && this.timer % 3 === 0) {
                // grey motes drawn into its eye
                const a = (this.timer * 1.7) % (Math.PI * 2);
                game.fx.add({
                    kind: 'px',
                    x: this.x + 4 + Math.cos(a) * 12,
                    y: this.y + 4 + Math.sin(a) * 12,
                    vx: -Math.cos(a) * 0.8,
                    vy: -Math.sin(a) * 0.8,
                    life: 14,
                    color: C.GREY_LT,
                });
            }
            if (this.timer >= DISCOLOR.charge) {
                this.state = 'fire';
                this.timer = 0;
                this.path = this.trace(game.level);
                if (this.onScreen(game)) {
                    game.sound.play('break', { pitch: 0.5 });
                    game.sound.play('bump', { pitch: 0.3 });
                    game.fx.kick(2);
                }
            }
        } else if (this.state === 'fire') {
            this.burn(game);
            if (this.timer >= DISCOLOR.fire) {
                this.state = 'rest';
                this.timer = 0;
            }
        }
    }

    onScreen(game) {
        return Math.abs(this.x - (game.camX + 96)) < 140 && Math.abs(this.y - (game.camY + 54)) < 100;
    }

    /** While the ray is there: paint in its band goes grey, and Josepho in it loses their color. */
    burn(game) {
        const level = game.level;
        for (const [x, y] of this.path) {
            if (level.legend[level.tile(x, y)]?.kind === 'paint') {
                level.greyed.add(`${x},${y}`);
            }
        }
        const p = game.player;
        if (!p.dead && this.inRay(p.px, p.px + p.w, p.py, p.bottom)) {
            game.loseColor();
        }
    }

    switchOff(game) {
        this.state = 'off';
        game.fx.burst(this.x + 4, this.y + 4, 14, [C.GREY_LT, C.WHITE, C.INK], 1.8);
        game.fx.kick(3);
        game.sound.play('break');
    }

    render(gfx, camX, camY) {
        const x = this.x - camX;
        const y = this.y - camY;
        const r = this.rayBox();
        const stage = this.stage;
        if (r) {
            const bx = r.x0 - camX;
            const by = r.y0 - camY;
            const bw = r.x1 - r.x0;
            const bh = r.y1 - r.y0;
            if (this.state === 'fire') {
                // the ray: a grey band with hard white edges - exactly where it reaches
                for (let yy = 0; yy < bh; yy++) {
                    gfx.ditherRow('dither50', bx, by + yy, bw, C.GREY_LT, yy + this.timer);
                }
                if (this.vertical) {
                    gfx.rect(bx, by, 1, bh, C.WHITE);
                    gfx.rect(bx + bw - 1, by, 1, bh, C.WHITE);
                } else {
                    gfx.rect(bx, by, bw, 1, C.WHITE);
                    gfx.rect(bx, by + bh - 1, bw, 1, C.WHITE);
                }
            } else if (stage >= 2) {
                // where the ray will be: the band's two edges, dashed - darker at the last moment
                const color = stage === 3 ? C.INK : C.GREY;
                const dash = Math.floor(this.timer / 2) % 4;
                if (this.vertical) {
                    for (let yy = dash; yy < bh; yy += 4) {
                        gfx.rect(bx, by + yy, 1, 2, color);
                        gfx.rect(bx + bw - 1, by + yy, 1, 2, color);
                    }
                } else {
                    for (let xx = dash; xx < bw; xx += 4) {
                        gfx.rect(bx + xx, by, 2, 1, color);
                        gfx.rect(bx + xx, by + bh - 1, 2, 1, color);
                    }
                }
            }
        }
        gfx.rect(x, y, 8, 8, C.INK);
        gfx.rect(x + 1, y + 1, 6, 6, this.state === 'off' ? C.GREY_DK : C.GREY);
        // its eye: dark at rest, glowing, flickering, then flashing white
        let eye = C.GREY_DK;
        if (this.state === 'off') {
            eye = C.INK;
        } else if (this.state === 'fire' || (stage === 3 && Math.floor(this.timer / 2) % 2 === 0)) {
            eye = C.WHITE;
        } else if (stage >= 1) {
            eye = Math.floor(this.timer / (stage === 1 ? 8 : 4)) % 2 ? C.GREY_LT : C.WHITE;
        }
        const ex = this.vertical ? 3 : this.step > 0 ? 5 : 1;
        const ey = this.vertical ? (this.step > 0 ? 5 : 1) : 3;
        gfx.rect(x + ex, y + ey, 2, 2, eye);
        if (stage === 3) {
            gfx.frame(x - 1, y - 1, 10, 10, Math.floor(this.timer / 2) % 2 ? C.WHITE : C.GREY_LT);
        }
    }
}

/**
 * A box (`p`): left behind by a stomped Skatulkar, or lying about. Touch a still box from the side and it is kicked:
 * it slides, bounces off walls and sweeps creatures away - and Josepho too: a sliding box hurts whoever it runs into
 * (except for a moment right after the kick). Stomp a sliding box to stop it. A Discolorer it hits falls silent for
 * good, and the box breaks. A Skatulka in the ground it slides over slams shut for good.
 */
export class Box {
    alive = true;
    active = true;
    stompable = true;
    harmless = true;
    w = 8;
    h = 7;
    state = 'still'; // still | slide

    constructor(px, py) {
        this.x = px * SUB;
        this.y = py * SUB;
        this.vx = 0;
        this.vy = 0;
        this.kickT = 0;
    }

    get px() {
        return Math.floor(this.x / SUB);
    }

    get py() {
        return Math.floor(this.y / SUB);
    }

    overlaps(p) {
        return p.px < this.px + this.w && p.px + p.w > this.px && p.py < this.py + this.h && p.bottom > this.py;
    }

    /** Josepho touches it: from above a sliding box stops; from the side (or on top of a still one) it is kicked. */
    touch(game, p, fromAbove) {
        if (this.kickT > 0) {
            return;
        }
        if (fromAbove && this.state === 'slide') {
            this.state = 'still';
            this.vx = 0;
            p.vy = -40;
        } else if (this.state === 'slide') {
            // it runs into Josepho
            if (!p.invuln) {
                p.hurt(game);
            }
            return;
        } else if (this.state === 'still') {
            this.state = 'slide';
            this.vx = (p.cx < this.px + 4 ? 1 : -1) * 48;
            game.sound.play('stomp', { pitch: 1.4 });
            if (fromAbove) {
                p.vy = -40;
            }
        }
        this.kickT = 12;
    }

    update(game) {
        if (this.kickT > 0) {
            this.kickT--;
        }
        this.vy = Math.min(this.vy + 5, 48);
        const res = moveBody(game.level, this);
        if (res.landed) {
            this.vy = 0;
        }
        if (this.state !== 'slide') {
            return;
        }
        if (res.hitX) {
            this.vx = -this.vx;
            game.sound.play('bump', { pitch: 1.2 });
        }
        for (const e of game.enemies) {
            if (e === this || !e.alive) {
                continue;
            }
            if (e instanceof Skatulka) {
                // a Skatulka in the ground it slides over (hidden or not): its lid slams shut, for good
                const over = e.x < this.px + this.w && e.x + e.w > this.px && Math.abs(e.bottom - (this.py + this.h)) < 4;
                if (over && e.state !== 'flat' && e.state !== 'squash') {
                    e.state = 'squash';
                    game.sound.play('stomp', { pitch: 1.6, volume: 0.6 });
                }
                continue;
            }
            const hit = e.px < this.px + this.w + 1 && e.px + (e.w ?? 8) > this.px - 1 && e.py < this.py + this.h && e.py + (e.h ?? 8) > this.py;
            if (!hit) {
                continue;
            }
            if (e instanceof Discolorer && e.state !== 'off') {
                e.switchOff(game);
                // the box breaks on it (it does not fly back at Josepho)
                this.alive = false;
                game.fx.burst(this.px + 4, this.py + 3, 10, [C.WOOD, C.WOOD_DK, C.INK], 1.6);
                return;
            } else if (e.state === 'walk' && e !== this) {
                // swept away
                if (typeof e.free === 'function' && game.def.freeGreylings) {
                    e.free();
                } else {
                    e.state = 'squash';
                    e.timer = 0;
                }
            }
        }
        if (this.py > game.level.ph + 16) {
            this.alive = false;
        }
    }

    render(gfx, camX, camY) {
        const x = this.px - camX;
        const y = this.py - camY;
        gfx.rect(x, y, 8, 7, C.INK);
        gfx.rect(x + 1, y + 1, 6, 5, C.WOOD);
        gfx.rect(x + 1, y + 3, 6, 1, C.WOOD_DK);
    }
}

/**
 * A Skatulkar (`J`): one of the Sorter's clerks, walking about with a box on its head. A stomp knocks the box off -
 * the box stays (to kick) and the clerk runs off, harmless. From the side it hurts.
 */
export class Skatulkar extends Walker {
    constructor(tx, ty) {
        super(tx, ty, 8, 14, 5);
    }

    get harmless() {
        return this.state !== 'walk';
    }

    touch(game, p, fromAbove) {
        if (this.state !== 'walk') {
            return;
        }
        if (fromAbove) {
            this.state = 'flee';
            this.vx = (this.px > p.px ? 1 : -1) * 30;
            p.vy = -PHYS.stompBounce;
            game.enemies.push(new Box(this.px, this.py));
            game.sound.play('stomp');
        } else if (!p.invuln) {
            p.hurt(game);
        }
    }

    update(game) {
        if (this.state === 'flee') {
            this.anim++;
            this.vy = Math.min(this.vy + 5, 48);
            const res = moveBody(game.level, this);
            if (res.landed) {
                this.vy = 0;
            }
            if (res.hitX) {
                this.vy = -50;
            }
            if (this.px < game.camX - 60 || this.px > game.camX + 260) {
                this.alive = false;
            }
            return;
        }
        super.update(game);
    }

    render(gfx, camX, camY) {
        const x = this.px - camX;
        const y = this.py - camY;
        const step = Math.floor(this.anim / 8) % 2;
        const top = this.state === 'flee' ? y + 7 : y;
        if (this.state !== 'flee') {
            // the box on its head
            gfx.rect(x, y, 8, 7, C.INK);
            gfx.rect(x + 1, y + 1, 6, 5, C.WOOD);
            gfx.rect(x + 1, y + 3, 6, 1, C.WOOD_DK);
        }
        // a grey clerk: head, body, legs
        gfx.rect(x + 1, top + 7, 6, 4, C.GREY);
        gfx.rect(x + 2, top + 8, 1, 1, C.INK);
        gfx.rect(x + 5, top + 8, 1, 1, C.INK);
        gfx.rect(x + 1 + step, y + 11, 2, 3, C.GREY_DK);
        gfx.rect(x + 5 - step, y + 11, 2, 3, C.GREY_DK);
    }
}

/**
 * The mirror at the top of the Tower (`Z`): 16 x 24. It shows Josepho the way the Sorter sees them - split in two, a
 * black half and a white half with a crack between, always, so it can be seen from afar. In the scene at the end of
 * the Tower (`join` going from 0 to 1) the crack glows and the halves slide together; then (`whole`) the reflection is
 * Josepho in their own colors, framed by the stripes of their flag.
 */
export class Mirror {
    constructor(tx, ty) {
        this.x = tx * TILE - 4;
        this.cx = tx * TILE + 4;
        this.bottom = (ty + 1) * TILE;
        this.join = 0;
        this.whole = false;
    }

    /** flag: the palette slots of the flag's stripes, for the frame once the reflection is whole. */
    render(gfx, camX, camY, player, tick, flag = []) {
        const x = this.x - camX;
        const y = this.bottom - 24 - camY;
        if (this.whole && flag.length) {
            // a frame in the stripes of the flag, turning slowly
            flag.forEach((c, i) => {
                const k = (i + Math.floor(tick / 12)) % flag.length;
                gfx.frame(x - 2 - k, y - 2 - k, 20 + 2 * k, 28 + 2 * k, c);
            });
        }
        // a dark glass, so both halves - the black one and the white one - show on it
        gfx.rect(x - 1, y - 1, 18, 26, C.INK);
        gfx.rect(x, y, 16, 24, C.GREY);
        gfx.ditherRow('dither25', x, y + 2, 16, C.GREY_LT, 0);
        gfx.ditherRow('dither25', x, y + 4, 16, C.GREY_LT, 1);
        const rx = x + 4;
        const ry = y + 24 - 12;
        if (this.whole) {
            gfx.draw('j.idle0', rx, ry);
            if (Math.floor(tick / 10) % 2) {
                gfx.tint('j.idle0~', rx - 1, ry - 1, C.MOTE);
            }
            return;
        }
        // Josepho's silhouette in two halves - black on the left, white on the right - apart, with a crack down the
        // glass between them; the gap closes as they join
        const gap = Math.round((1 - this.join) * 3);
        const sx = x + 4;
        const sy = y + 24 - 11;
        gfx.drawPart('mirrorSilhouette', 0, 0, 4, 10, sx - gap, sy, C.INK - 1);
        gfx.drawPart('mirrorSilhouette', 5, 0, 4, 10, sx + 5 + gap, sy, C.WHITE - 1);
        const crack = this.join > 0 && Math.floor(tick / 3) % 2 ? C.WHITE : C.GREY_DK;
        gfx.rect(x + 8, y + 1, 1, 22, crack);
    }
}
