// Josepho - Chapter 1: Svitani (Dawn).
//
// A platformer in the spirit of Mario and SuperTux, on a 192 x 108 pixel screen. Josepho is the last
// colorful being in a world that the Sorter split into black and white. Waking the prisms pours color
// back into the palette - and color changes the world: leaves, clouds and bell flowers only become
// solid once their color has returned.
//
// Files:
//   colors.js      palette slots and the chroma system (grey <-> color, dawn light)
//   art-data.js    all pixel art as editable text, packed into one sprite atlas
//   font.js        a 3 x 5 font with Czech diacritics
//   levels/        the levels (one file each), the world map data, and a README on the level format
//   map.js         the world map screen between levels
//   menu.js        the small menus on the title and pause screens
//   save.js        remembers finished levels in the browser
//   world.js       tiles, collisions, tile drawing
//   actors.js      Josepho, creatures, objects
//   wave.js        the grey wave of level 9
//   background.js  parallax sky, sun and hills
//   fx.js          particles and rings
//   sound.js       synthesized sound effects and the layered music
//   gfx.js         drawing helpers
//   touch.js       on-screen controls for phones and tablets
//   fullscreen.js  fullscreen and landscape lock (browser API)
//   audio-unlock.js  starts the sound on phones (works around an engine limitation)

// Must come first: it has to be in place before the engine creates its audio (see the file).
import './audio-unlock.js';
import { bootstrap, BT, Color32, Vector2i } from 'blit386';
import {
    Arch,
    Bell,
    Box,
    Companion,
    Decor,
    Discolorer,
    Driftwood,
    Firefly,
    Fish,
    Flyer,
    Fox,
    GreatPrism,
    Greyling,
    Icicle,
    Lamp,
    Lantern,
    Mirror,
    Mote,
    Pole,
    Petal,
    PHYS,
    Player,
    PopMote,
    Prism,
    Shade,
    Sign,
    Skatulka,
    Skatulkar,
    Stamp,
    Thornback,
} from './actors.js';
import { Background } from './background.js';
import {
    C,
    computePalette,
    createChromaState,
    createPaletteSpec,
    HINT0,
    HINT_SHADES,
    hexToRgb,
    PALETTE_SLOTS,
    STRIPE0,
    STRIPE_SHADES,
    WAVE_GREY,
} from './colors.js';
import { fullscreen } from './fullscreen.js';
import { Fx } from './fx.js';
import { gfx } from './gfx.js';
import { LEVELS, levelByNumber } from './levels/index.js';
import { WORLD } from './levels/worldmap.js';
import { WorldMap } from './map.js';
import { Menu } from './menu.js';
import { emptySave, hasProgress, loadSave, recordClear, writeSave } from './save.js';
import { Sound } from './sound.js';
import { TouchControls } from './touch.js';
import { Wave } from './wave.js';
import { Level, SUB, TILE } from './world.js';

const SCREEN_W = 192;
const SCREEN_H = 108;
const SAT_SPEED = 0.009; // a color fading in over about two seconds
const TIDE_SPEED = 0.15; // a tide switch recolors almost at once
const TIMER_WARN = 90; // the last frames of a timer color: its tiles blink and a clock ticks
// light for aura tiles and against the dark (radius in pixels)
const LIGHT = { josepho: 32, lantern: 30, greyling: 20, companion: 24, soft: 8 };
// level 8: how far Josepho gives color back to grey paint (pixels from their feet), and for how long a ray takes it
const COLOR_REACH = 24;
const NO_COLOR = 150;
// at most this many freed greylings fly along with Josepho in a dark level
const MAX_COMPANIONS = 3;
// how far below the top of the screen the camera keeps Josepho: more room above in taller levels, for
// blocks and signs (a 14-row level like level 1 barely scrolls up and down at all)
const CAMERA_ABOVE = 50;
const CAMERA_ABOVE_TALL = 64;

// Keep in step with "version" in package.json and CHANGELOG.md.
export const VERSION = '0.10.0';

const STORY = [
    'KDYSI ZÁŘIL SVĚT LUMEN VŠEMI BARVAMI.',
    'PAK PŘIŠEL TŘÍDIČ. ROZDĚLIL SVĚTLO DO DVOU KRABIC - ČERNÉ A BÍLÉ. CO SE NEVEŠLO, ZMIZELO.',
    'JOSEPHO SE NEVEJDE DO ŽÁDNÉ KRABICE. A PROTO JOSEPHO NESE V SOBĚ VŠECHNY BARVY.',
    'ÚSVIT ZAČÍNÁ. PROBUĎ HRANOLY A VRAŤ SVĚTU SPEKTRUM.',
];


export class Game {
    configure() {
        return {
            displaySize: new Vector2i(SCREEN_W, SCREEN_H),
            targetFPS: 60,
            isCapturingKeyboardScroll: true,
            // touches belong to the game: no page scrolling or zooming under the fingers
            isCapturingPointerScroll: true,
            // keep the phone screen awake while playing
            isWakeLockEnabled: true,
            preferredOrientation: 'landscape',
            // let the canvas grow to fill big and fullscreen displays (the default stops at 960 x 720)
            maxCanvasSize: new Vector2i(3840, 2160),
            // no engine stats overlay: its toggle icon sat in the bottom-left corner, under the touch arrows
            // (set to true while measuring performance; the ` key then shows the stats)
            isOverlayEnabled: false,
        };
    }

    async init() {
        gfx.init();
        // (all 256 slots: the colors, and their grey copies for the grey wave)
        this.paletteBuf = new Uint8Array(PALETTE_SLOTS * 3);
        this.lastBuf = new Uint8Array(PALETTE_SLOTS * 3);
        this.scratch = new Color32(0, 0, 0, 255);
        this.palette = BT.paletteCreate(PALETTE_SLOTS);
        this.save = loadSave();
        this.useSpec(createPaletteSpec());
        this.resetChroma();
        this.writePalette(this.palette, true);
        BT.paletteSet(this.palette);

        this.sound = new Sound();
        await this.sound.init();
        this.fx = new Fx();
        this.fx.reducedMotion = BT.isReducedMotionPreferred;

        this.touch = new TouchControls();
        fullscreen.install();

        this.tick = 0;
        this.prevKeys = {};
        this.openTitle();
        return true;
    }

    onReducedMotionChange(prefersReduced) {
        this.fx.reducedMotion = prefersReduced;
    }

    // ------------------------------------------------------------------ setup

    /** Switches to another palette arrangement (a level's, or the world map's). */
    useSpec(spec) {
        this.spec = spec;
        this.chroma = createChromaState(spec);
        this.satTarget = new Float32Array(spec.groupCount);
        // how fast each group's color fades in or out, per frame (tide switches are quick)
        this.satSpeed = new Float32Array(spec.groupCount).fill(SAT_SPEED);
        this.paletteDirty = true;
    }

    /** Index of a color group by name ('green', or a stripe id); -1 if this screen has no such group. */
    groupIndex(name) {
        return this.spec.groups[name] ?? -1;
    }

    /** Turns color groups on: their tiles get volume at once, their color fades in (instantly if asked). */
    turnOn(names, instant = false) {
        for (const name of names) {
            const g = this.groupIndex(name);
            if (g < 0) {
                continue;
            }
            this.satTarget[g] = 1;
            if (instant) {
                this.chroma.sat[g] = 1;
            }
            if (this.level) {
                this.level.gates[name] = true;
            }
        }
    }

    /** Turns color groups off: their tiles lose volume at once, their color fades to grey. */
    turnOff(names) {
        for (const name of names) {
            const g = this.groupIndex(name);
            if (g >= 0) {
                this.satTarget[g] = 0;
            }
            if (this.level) {
                this.level.gates[name] = false;
            }
        }
    }

    /** Every group grey except Josepho's own colors, plus whatever the level starts with. */
    resetChroma(startOn = []) {
        this.chroma.sat.fill(0);
        this.satTarget.fill(0);
        this.turnOn(['spirit', ...startOn], true);
        this.chroma.dawn = this.dawnAt(0);
        this.chroma.flash = 0;
        this.chroma.drain = 0;
        this.chroma.fade = 0;
    }

    /** Builds a level from its definition in src/levels/ (the world, creatures, objects and palette). */
    loadLevel(number) {
        const def = levelByNumber(number) ?? LEVELS[0];
        this.def = def;
        this.levelNumber = def.number;
        this.level = null;
        this.useSpec(createPaletteSpec({ colors: def.theme?.colors, sky: def.theme?.sky, stripes: def.spectrum ?? [] }));
        this.level = new Level(def);
        this.background = new Background(this.level.pw, def.theme?.background);
        this.background.stripes = (def.spectrum ?? []).length;
        // (the camera at the bottom of the level: a background can sink as Josepho climbs from there)
        this.background.floorCam = this.level.ph - SCREEN_H;
        this.motes = [];
        this.prisms = [];
        this.lanterns = [];
        this.signs = [];
        this.bells = [];
        this.decor = [];
        this.drifts = [];
        this.arches = [];
        this.lamps = []; // office lamps (level 6)
        this.poles = []; // compass stones (level 7)
        this.mirror = null; // the mirror at the top of the Tower (level 8)
        this.scene = null; // the mirror scene at the end of the Tower: { t }
        this.fizzles = []; // grey paint that could not take color from a grey Josepho: small crosses, fading
        this.hinted = new Set(); // one-time hints shown in this level
        // a level with paint (level 8): Josepho's color reaches around them, and the reach is drawn
        this.paintLevel = Object.values(def.legend ?? {}).some((e) => e.kind === 'paint');
        this.offDiscolorers = new Set(); // Discolorers a kicked box shut down ("x,y"): they stay off
        this.foxes = [];
        this.pulseT = 0; // the aurora's rhythm (level 7)
        this.windT = 0;
        this.fencesOpened = 0;
        this.marks = []; // ZAMITNUTO marks the stamps left on the floor
        this.freed = 0; // greylings freed in this level (level 5 on)
        this.freedSpawns = new Set(); // their map cells ("x,y"), so they are not spawned grey again
        this.companions = []; // freed greylings flying along with Josepho (dark levels)
        // fireflies: only for the mood of a dark level, spread along it in the open air
        this.fireflies = [];
        if (def.theme?.dark) {
            for (let tx = 10, i = 0; tx < this.level.w; tx += 14, i++) {
                const ty = 3 + ((i * 5) % 8);
                if (this.level.tile(tx, ty) === '.') {
                    this.fireflies.push(new Firefly(tx * TILE, ty * TILE, i));
                }
            }
        }
        this.sortedAs = null; // the color the last arch sorted Josepho to (a stripe id), or null
        this.sortedBy = null; // that arch's legend entry (saved with the game, for the world's tint)
        this.tintColors = null;
        this.talks = (def.talks ?? []).map((t) => ({ ...t, done: false }));
        this.talk = null; // the conversation being shown: { lines, line, typed }
        this.timers = new Map(); // timer colors that are on: group -> { left, total } in frames
        this.shades = [];
        this.takenShades = new Set();
        this.greatPrism = null;
        // signs take their texts in the order they are met: left to right - in a level taller than wide (a tower),
        // bottom to top
        const signSpawns = this.level.spawns.filter((s) => s.ch === 's');
        if (this.level.h > this.level.w) {
            signSpawns.sort((a, b) => b.ty - a.ty || a.tx - b.tx);
        }
        const signOrder = new Map(signSpawns.map((s, i) => [s, i]));
        let start = { tx: 3, ty: 10 };
        for (const s of this.level.spawns) {
            switch (s.ch) {
                case '@':
                    start = s;
                    break;
                case 'o':
                    this.motes.push(Object.assign(new Mote(s.tx, s.ty), { id: this.motes.length }));
                    break;
                case '1':
                case '2':
                case '3':
                case '4':
                case '5':
                case '6':
                case '7':
                case '8':
                case '9':
                    this.prisms.push(new Prism(s.tx, s.ty, Number(s.ch) - 1));
                    break;
                case 'F':
                    this.greatPrism = new GreatPrism(s.tx, s.ty);
                    break;
                case 'Z':
                    this.mirror = new Mirror(s.tx, s.ty);
                    break;
                case 'l':
                    this.lanterns.push(new Lantern(s.tx, s.ty));
                    break;
                case 's':
                    this.signs.push(new Sign(s.tx, s.ty, signOrder.get(s)));
                    break;
                case 'b':
                    this.bells.push(new Bell(s.tx, s.ty));
                    break;
                case 'f':
                case 'c':
                case 'T': {
                    const d = new Decor(s.ch, s.tx, s.ty);
                    d.tree = def.theme?.tree;
                    this.decor.push(d);
                    break;
                }
                case 'd':
                    this.drifts.push(new Driftwood(s.tx, s.ty));
                    break;
                case 'z':
                    this.shades.push(new Shade(s.tx, s.ty, this.shades.length));
                    break;
                default:
                    if (def.legend?.[s.ch]?.kind === 'arch') {
                        this.arches.push(new Arch(s.tx, s.ty, def.legend[s.ch], this.level.stripeIndex));
                    } else if (def.legend?.[s.ch]?.kind === 'lamp') {
                        this.lamps.push(new Lamp(s.tx, s.ty, def.legend[s.ch], this.level.stripeIndex));
                    } else if (def.legend?.[s.ch]?.kind === 'pole') {
                        this.poles.push(new Pole(s.tx, s.ty, def.legend[s.ch], this.level.stripeIndex));
                    } else if (s.ch === 'a') {
                        // an arctic fox: white on ice, brown on the tundra
                        this.foxes.push(new Fox(s.tx, s.ty, this.level.tile(s.tx, s.ty + 1) === 'I'));
                    }
            }
        }
        // the grey wave (level 9): it rolls after Josepho, and lit lanterns hold it back for a while
        this.wave = def.wave ? new Wave(def.wave, this.level, this.lanterns) : null;
        this.level.wave = this.wave;
        this.totalShades = this.shades.length;
        this.totalMotes = this.motes.length + this.level.tiles.flat().filter((ch) => ch === '?').length;
        this.startTile = start;
        this.checkpoint = start;
        this.player = new Player(start.tx * TILE + 1, (start.ty + 1) * TILE - 10);
        // after the Tower: wings of light in the colors of Josepho's flag
        this.player.flagWings = !!this.save.done?.[8];
        this.spawnEnemies();
        this.popMotes = [];
        this.petals = [];
        this.moteCount = 0;
        this.takenMotes = new Set();
        this.moteChain = 0;
        this.moteChainTimer = 0;
        this.maxX = 0;
        this.freeze = 0;
        this.banner = null;
        this.activeSign = null;
        this.typed = 0;
        this.paused = false;
        this.finaleTime = -1;
        this.frames = 0;
        this.deaths = 0;
        // (a level that starts in full color, like the canyon of the wave, starts with all of the music)
        this.sound.layers = def.wave ? 4 : 1;
        this.sound.musicOn = true;
        this.camX = 0;
        this.camY = 4;
        this.snapCamera();
    }

    spawnEnemies() {
        this.enemies = [];
        for (const s of this.level.spawns) {
            if (s.ch === 'e') {
                // a greyling once freed stays free (it does not come back grey after Josepho dies)
                const key = `${s.tx},${s.ty}`;
                if (!this.freedSpawns.has(key)) {
                    this.enemies.push(Object.assign(new Greyling(s.tx, s.ty), { spawnKey: key }));
                }
            } else if (s.ch === 't') {
                this.enemies.push(new Thornback(s.tx, s.ty));
            } else if (s.ch === 'r') {
                this.enemies.push(new Fish(s.tx, s.ty));
            } else if (s.ch === 'k') {
                this.enemies.push(new Skatulka(s.tx, s.ty));
            } else if (s.ch === 'x') {
                this.enemies.push(new Stamp(s.tx, s.ty));
            } else if (s.ch === 'i') {
                this.enemies.push(new Icicle(s.tx, s.ty));
            } else if (this.def.legend?.[s.ch]?.kind === 'discolor') {
                const d = new Discolorer(s.tx, s.ty, this.def.legend[s.ch]);
                if (this.offDiscolorers.has(`${s.tx},${s.ty}`)) {
                    d.state = 'off';
                }
                this.enemies.push(d);
            } else if (s.ch === 'J') {
                this.enemies.push(new Skatulkar(s.tx, s.ty));
            } else if (s.ch === 'p') {
                this.enemies.push(new Box(s.tx * TILE, (s.ty + 1) * TILE - 7));
            } else if (this.def.legend?.[s.ch]?.kind === 'flyer') {
                this.enemies.push(new Flyer(s.tx, s.ty, this.def.legend[s.ch], this.level.stripeIndex));
            }
        }
    }

    // ------------------------------------------------------------------ input

    readInput() {
        const t = this.touch;
        t.update();
        const k = (...codes) => codes.some((c) => BT.isKeyDown(c));
        const b = (btn) => BT.isDown(btn, 0);
        const now = {
            left: k('ArrowLeft', 'KeyA') || b(BT.BTN_LEFT) || t.left,
            right: k('ArrowRight', 'KeyD') || b(BT.BTN_RIGHT) || t.right,
            down: k('ArrowDown', 'KeyS') || b(BT.BTN_DOWN),
            jump: k('Space', 'KeyZ', 'KeyK', 'ArrowUp', 'KeyW') || b(BT.BTN_A) || b(BT.BTN_UP) || t.jump,
            // (not Ctrl: Ctrl+W - W being a jump key - closes the browser tab, and no page can stop that)
            run: k('ShiftLeft', 'ShiftRight', 'KeyX', 'KeyJ') || b(BT.BTN_B) || b(BT.BTN_X) || t.run,
            start: k('Enter', 'Escape', 'KeyP') || b(BT.BTN_START),
        };
        // menu input: its own keys, because Up is also a jump key during play
        const ui = {
            up: k('ArrowUp', 'KeyW') || b(BT.BTN_UP),
            down: k('ArrowDown', 'KeyS') || b(BT.BTN_DOWN),
            left: k('ArrowLeft', 'KeyA') || b(BT.BTN_LEFT),
            right: k('ArrowRight', 'KeyD') || b(BT.BTN_RIGHT),
            confirm: k('Space', 'Enter', 'KeyZ', 'KeyK') || b(BT.BTN_A),
            back: k('Escape') || b(BT.BTN_B),
        };
        const prevUi = this.prevUi ?? {};
        this.ui = {
            upPressed: ui.up && !prevUi.up,
            downPressed: ui.down && !prevUi.down,
            leftPressed: ui.left && !prevUi.left,
            rightPressed: ui.right && !prevUi.right,
            confirmPressed: ui.confirm && !prevUi.confirm,
            backPressed: ui.back && !prevUi.back,
        };
        this.prevUi = ui;
        const inp = {
            ...now,
            jumpPressed: now.jump && !this.prevKeys.jump,
            startPressed: (now.start && !this.prevKeys.start) || (t.pausePressed && this.state === 'play'),
            // any new touch or click this frame (menus use it as "confirm")
            tap: t.taps.length > 0,
        };
        this.prevKeys = now;
        return inp;
    }

    /** Phone held upright: the 16:9 screen would be tiny, so the game waits. */
    isPortrait() {
        return this.touch.active && typeof window !== 'undefined' && window.innerHeight > window.innerWidth;
    }

    /** The fullscreen button's tap area on the title screen. */
    fullscreenButton() {
        return { x: 172, y: 0, w: 20, h: 14 };
    }

    /** Handles a tap on the fullscreen button; returns true if the tap was used. */
    handleFullscreenTap() {
        if (!fullscreen.isSupported) {
            return false;
        }
        const r = this.fullscreenButton();
        if (this.touch.tappedIn(r.x, r.y, r.w, r.h)) {
            fullscreen.request();
            return true;
        }
        return false;
    }

    // ------------------------------------------------------------------ update

    update() {
        this.tick++;
        this.stateTime++;
        this.chroma.tick = this.tick;
        this.chroma.lantern = this.tick;
        const inp = this.readInput();

        switch (this.state) {
            case 'title':
                this.updateTitle(inp);
                break;
            case 'story':
                this.updateStory(inp);
                break;
            case 'map':
                this.updateMap(inp);
                break;
            case 'play':
                this.updatePlay(inp);
                break;
            case 'clear':
                this.updateClear(inp);
                break;
        }
        this.sound.update();
        this.updateChroma();
        const pal = BT.isSplashVisible ? null : BT.palette;
        if (pal) {
            this.writePalette(pal, false);
        }
    }

    setState(state) {
        this.state = state;
        this.stateTime = 0;
    }

    updateTitle(inp) {
        this.camX = 0;
        this.camY = 4;
        this.chroma.dawn = 0.06 + Math.sin(this.tick * 0.004) * 0.02;
        this.fx.update();
        if (this.tick % 50 === 0) {
            this.fx.add({ kind: 'spark', x: 60 + Math.random() * 80, y: 60 + Math.random() * 20, vx: 0, vy: -0.2, life: 60, hue: this.tick % 6 });
        }
        if (inp.tap && this.handleFullscreenTap()) {
            return;
        }
        if (this.stateTime <= 20) {
            return;
        }
        let choice = null;
        if (this.titleMenu) {
            choice = this.titleMenu.update(this.ui, this.touch);
        } else if (inp.jumpPressed || inp.startPressed || inp.tap) {
            choice = 'new';
        }
        if (!choice) {
            return;
        }
        if (inp.tap && this.touch.active) {
            // on phones, starting the game also goes fullscreen
            fullscreen.requestEnter();
        }
        if (choice === 'continue') {
            this.sound.play('lantern');
            const p = this.save.inProgress;
            if (p && !p.left && levelByNumber(p.level)) {
                // straight back into the level that was being played, at its last lantern
                this.startLevel(p.level, true);
            } else {
                this.openMap();
            }
        } else if (choice === 'new') {
            if (hasProgress(this.save) && !this.confirmNew) {
                // one more press to confirm wiping the progress
                this.confirmNew = true;
                this.titleMenu.items[1].label = 'OPRAVDU? SMAŽE POSTUP';
                this.sound.play('text');
                return;
            }
            this.save = emptySave();
            writeSave(this.save);
            this.sound.play('lantern');
            this.storyPage = 0;
            this.typed = 0;
            this.setState('story');
        }
    }

    openTitle() {
        this.loadLevel(1);
        this.resetChroma();
        this.fx.clear();
        this.confirmNew = false;
        this.titleMenu = hasProgress(this.save)
            ? new Menu([
                  { label: 'POKRAČOVAT', id: 'continue' },
                  { label: 'NOVÁ HRA', id: 'new' },
              ])
            : null;
        this.setState('title');
    }

    /** The world map. After a finished level, Josepho walks on to the next node by itself. */
    openMap(justCompleted = null) {
        this.level = null;
        this.useSpec(createPaletteSpec({ flags: WORLD.nodes.map((n) => n.flag) }));
        this.chroma.dawn = 1;
        const doneCount = Object.keys(this.save.done).length;
        const on = ['spirit'];
        if (doneCount > 0) {
            // the first finished level brings the land back
            on.push('sky', 'earth', 'green', 'bloom');
        }
        for (const node of WORLD.nodes) {
            if (this.save.done[node.number] && node.number !== justCompleted) {
                on.push(`flag${node.number}`);
            }
        }
        this.turnOn(on, true);
        if (justCompleted !== null) {
            // the flag of the level just finished colors in slowly
            this.turnOn([`flag${justCompleted}`]);
            if (justCompleted === 1) {
                for (const g of ['sky', 'earth', 'green', 'bloom']) {
                    this.chroma.sat[this.groupIndex(g)] = 0;
                }
            }
        }
        this.map = new WorldMap(WORLD, this.save, (n) => !!levelByNumber(n));
        if (justCompleted !== null && justCompleted < this.save.unlocked) {
            this.map.walkTo(justCompleted);
        }
        this.sound.layers = Math.min(4, 1 + doneCount);
        this.sound.musicOn = true;
        this.fx.clear();
        this.chroma.fade = 1;
        this.fadeIn = true;
        this.setState('map');
    }

    updateMap(inp) {
        if (this.fadeIn) {
            this.chroma.fade = Math.max(0, this.chroma.fade - 0.05);
            this.fadeIn = this.chroma.fade > 0;
        }
        const res = this.map.update(inp, this.ui, this.touch);
        const current = this.map.at + 1;
        if (current !== this.save.current && !this.map.moving) {
            this.save.current = current;
            writeSave(this.save);
        }
        if (res?.play) {
            this.sound.play('lantern');
            // a level left half-way continues from its last lantern
            this.startLevel(res.play, true);
        } else if (res?.back) {
            this.openTitle();
        }
    }

    /**
     * Starts a level. With resume, and a saved game for this level, it continues from the last lantern with
     * the prisms, motes and blocks as they were; otherwise it starts from the beginning.
     */
    startLevel(number, resume = false) {
        this.loadLevel(number);
        this.resetChroma(this.def.startOn ?? []);
        // field lines of compass stones that are awake from the start (after the colors are reset)
        for (const pole of this.poles) {
            this.checkField(pole.pair, false);
        }
        const saved = this.save.inProgress;
        if (resume && saved?.level === this.levelNumber) {
            this.restoreProgress(saved);
        }
        this.fx.clear();
        this.chroma.fade = 1;
        this.fadeIn = true;
        this.banner = { text: `${this.def.number}  ${this.def.name}`, t: 0 };
        this.setState('play');
        this.saveProgress();
    }

    /** Remembers where Josepho is in the level (the last lantern) and what has changed since the start. */
    saveProgress() {
        this.save.inProgress = {
            level: this.levelNumber,
            checkpoint: this.checkpoint,
            prisms: this.prisms.filter((p) => p.awake).map((p) => p.index),
            motes: [...this.takenMotes],
            shades: [...this.takenShades],
            tiles: [...this.level.changes],
            moteCount: this.moteCount,
            frames: this.frames,
            maxX: this.maxX,
            tide: this.level.activeSwitch(),
            // stripes that are on (not counting timer colors), and the arch Josepho was sorted by
            stripesOn: (this.def.spectrum ?? []).map((s) => s.id).filter((id) => this.level.gates[id] && !this.timers.has(id)),
            sortedAs: this.sortedAs,
            sortedBy: this.sortedBy,
            freed: [...this.freedSpawns],
            poles: this.poles.filter((p) => p.awake).map((p) => `${p.pair}${p.side}`),
            fences: [...this.level.openFences],
        };
        writeSave(this.save);
    }

    restoreProgress(p) {
        for (const index of p.prisms ?? []) {
            const prism = this.prisms.find((pr) => pr.index === index);
            if (prism) {
                prism.awake = true;
                this.turnOn(this.def.prisms?.[index]?.turnsOn ?? [], true);
                this.sound.layers = Math.min(4, this.sound.layers + 1);
            }
        }
        this.takenMotes = new Set(p.motes ?? []);
        this.motes = this.motes.filter((m) => !this.takenMotes.has(m.id));
        this.takenShades = new Set(p.shades ?? []);
        this.shades = this.shades.filter((s) => !this.takenShades.has(s.index));
        for (const [key, ch] of p.tiles ?? []) {
            const [tx, ty] = key.split(',').map(Number);
            this.level.set(tx, ty, ch);
            this.level.changes.set(key, ch);
        }
        if (p.tide && this.level.switches.includes(p.tide)) {
            // the tide as it was at the lantern
            this.turnOff(this.level.switches.filter((g) => g !== p.tide));
            this.turnOn([p.tide], true);
            for (const g of this.level.switches) {
                if (g !== p.tide) {
                    this.chroma.sat[this.groupIndex(g)] = 0;
                }
            }
        }
        if (p.stripesOn && this.arches.length) {
            // arch levels: the colors exactly as they were at the lantern
            for (const { id } of this.def.spectrum ?? []) {
                if (p.stripesOn.includes(id)) {
                    this.turnOn([id], true);
                } else if (this.level.gates[id]) {
                    this.turnOff([id]);
                    this.chroma.sat[this.groupIndex(id)] = 0;
                }
            }
            this.sortedAs = p.sortedAs ?? null;
            this.sortedBy = p.sortedBy ?? null;
            if (this.sortedBy) {
                this.setTintFor(this.sortedBy);
                this.chroma.tint.amount = this.def.theme?.tint ?? 0;
                this.chroma.tint.rgb = [...this.tintColors[0]];
                this.chroma.tint.rgbLow = [...this.tintColors[1]];
            }
        }
        // the north: awake poles (and their field lines), and fences already taken apart
        for (const pole of this.poles) {
            if ((p.poles ?? []).includes(`${pole.pair}${pole.side}`)) {
                pole.awake = true;
            }
        }
        for (const pole of this.poles) {
            this.checkField(pole.pair, false);
        }
        for (const x of p.fences ?? []) {
            this.level.openFences.add(x);
        }
        // freed greylings stay free; in a dark level they fly along again (as many as there is room for)
        this.freedSpawns = new Set(p.freed ?? []);
        this.enemies = this.enemies.filter((e) => !this.freedSpawns.has(e.spawnKey));
        this.freed = this.freedSpawns.size;
        if (this.def.theme?.dark) {
            const n = Math.min(MAX_COMPANIONS, this.freedSpawns.size);
            for (let i = 0; i < n; i++) {
                this.companions.push(new Companion(this.player.px, this.player.py - 12, i));
            }
        }
        // conversations already behind the lantern are not shown again
        for (const t of this.talks) {
            t.done = t.at <= (p.checkpoint?.tx ?? 0);
        }
        this.moteCount = p.moteCount ?? 0;
        this.frames = p.frames ?? 0;
        this.maxX = p.maxX ?? 0;
        if (p.checkpoint) {
            this.checkpoint = p.checkpoint;
            for (const l of this.lanterns) {
                l.lit = l.tx <= p.checkpoint.tx;
            }
            this.player.reset(p.checkpoint.tx * TILE + 1, (p.checkpoint.ty + 1) * TILE - 10);
            this.resetWave();
        }
        // the sunrise is as far along as Josepho got
        const progress = this.maxX / Math.max(1, this.level.pw - SCREEN_W);
        this.chroma.dawn = this.dawnAt(progress);
        this.snapCamera();
    }

    /** Remembers the finished level and unlocks the next one. */
    completeLevel() {
        const result = {
            motes: this.moteCount,
            total: this.totalMotes,
            frames: this.frames,
            shades: this.takenShades.size,
            totalShades: this.totalShades,
        };
        recordClear(this.save, this.levelNumber, result, WORLD.nodes.length);
        writeSave(this.save);
    }

    updateStory(inp) {
        const page = STORY[this.storyPage];
        if (this.typed < page.length) {
            this.typed++;
            if (this.typed % 2 === 0 && page[this.typed - 1] !== ' ') {
                this.sound.play('text');
            }
        }
        if (inp.startPressed) {
            this.openMap();
            return;
        }
        if (inp.jumpPressed || inp.tap) {
            if (this.typed < page.length) {
                this.typed = page.length;
            } else if (this.storyPage < STORY.length - 1) {
                this.storyPage++;
                this.typed = 0;
            } else {
                this.openMap();
            }
        }
    }

    updatePlay(inp) {
        if (this.fadeIn) {
            this.chroma.fade = Math.max(0, this.chroma.fade - 0.05);
            if (this.chroma.fade === 0) {
                this.fadeIn = false;
            }
        }
        if (this.isPortrait() && this.finaleTime < 0) {
            if (!this.paused) {
                this.setPaused(true);
            }
            return;
        }
        if (inp.startPressed && this.finaleTime < 0 && !this.player.dead) {
            this.setPaused(!this.paused);
            return;
        }
        if (this.paused) {
            const choice = this.pauseMenu.update(this.ui, this.touch);
            if (choice === 'resume') {
                this.setPaused(false);
            } else if (choice === 'map') {
                if (this.save.inProgress?.level === this.levelNumber) {
                    // left on purpose: "Continue" on the title then opens the map, the map resumes the level
                    this.save.inProgress.left = true;
                    writeSave(this.save);
                }
                this.openMap();
            } else if (choice === 'restart') {
                this.startLevel(this.levelNumber);
            } else if (choice === 'fullscreen') {
                fullscreen.request();
            }
            return;
        }
        this.frames++;
        this.fx.update();
        this.updateLeaves();
        this.level.update(this.player.px, this.player.w);
        if (this.banner) {
            this.banner.t++;
            if (this.banner.t > 200) {
                this.banner = null;
            }
        }
        if (this.freeze > 0) {
            this.freeze--;
            if (this.freeze === 0 && this.pendingSat) {
                this.turnOn(this.pendingSat);
                this.pendingSat = null;
            }
            return;
        }
        this.updateTimers();
        for (const c of this.companions) {
            c.update(this.player);
        }
        for (const f of this.fireflies) {
            f.update();
        }
        this.updateLights();
        for (const l of this.lamps) {
            l.update(this.level);
        }
        this.level.beams = this.lamps.map((l) => l.beam);
        this.updateNorth();
        this.updatePaint();
        this.background.herdRun = this.fencesOpened;
        if (this.talk) {
            // a conversation holds the game still until it is read
            this.updateTalk(inp);
            return;
        }
        if (this.scene) {
            // the mirror scene holds the game still too
            this.updateMirrorScene();
            return;
        }
        this.updateWave();

        const p = this.player;
        const prevCx = p.cx;
        this.carryOnDrift(p);
        p.update(inp, this);
        this.landOnDrift(p);
        this.rideBelt(p);
        this.blowWind(p);
        if (this.wave && !p.dead && this.wave.covers(p.cx, p.py + 6)) {
            // the grey wave caught Josepho
            this.killPlayer('wave');
        }
        if (!p.dead) {
            this.updateArches(p, prevCx);
            this.startTalks(p);
        }

        if (p.dead) {
            this.updateDeath();
            this.updateCamera();
            return;
        }

        this.updateEnemies(inp);
        this.updateObjects(inp);
        this.updateCamera();

        this.maxX = Math.max(this.maxX, p.px);
        if (this.finaleTime >= 0) {
            this.updateFinale();
        }
    }

    setPaused(paused) {
        this.paused = paused;
        this.sound.play('text');
        if (paused) {
            const items = [
                { label: 'POKRAČOVAT', id: 'resume' },
                { label: 'ZNOVU OD ZAČÁTKU', id: 'restart' },
                { label: 'ZPĚT NA MAPU', id: 'map' },
            ];
            if (fullscreen.isSupported) {
                items.push({ label: fullscreen.isOn ? 'ZRUŠIT CELOU OBRAZOVKU' : 'CELÁ OBRAZOVKA', id: 'fullscreen' });
            }
            this.pauseMenu = new Menu(items);
        }
    }

    updateEnemies(inp) {
        const p = this.player;
        for (const e of this.enemies) {
            e.update(this);
            if (e.touch) {
                // things that handle being touched themselves (boxes, Skatulkari) - harmless or not
                if (e.active && !p.dead && e.overlaps(p)) {
                    e.touch(this, p, p.vy > 0 && p.prevBottom <= e.py + 3);
                }
                continue;
            }
            // fish and boxes tell whether they can hurt right now; walkers are dangerous while walking
            const dangerous = 'harmless' in e ? !e.harmless : e.state === 'walk';
            if (!e.active || !dangerous) {
                continue;
            }
            // creatures bounce off each other
            for (const o of this.enemies) {
                if (e.state !== 'walk') {
                    break;
                }
                if (o !== e && o.state === 'walk' && o.active && e.overlaps(o) && Math.sign(o.px - e.px) === Math.sign(e.vx)) {
                    e.vx = -e.vx;
                }
            }
            if (!e.overlaps(p) || p.dead) {
                continue;
            }
            // a stomp: falling onto its top (a box that moves up, like a Skatulka, is judged by its top before
            // this frame, so rising under Josepho does not count as running into its side)
            const top = Math.min(e.py, e.prevTop ?? e.py);
            const stomp = e.stompable && p.vy > 0 && p.prevBottom <= top + 3;
            if (stomp && this.def.freeGreylings && e instanceof Greyling) {
                // level 5 on: a stomp frees a greyling - it gets its colors back and leaves a mote behind. In a
                // dark level it flies along with Josepho and lights the way; otherwise it runs off home.
                this.freedSpawns.add(e.spawnKey);
                if (this.def.theme?.dark && this.companions.length < MAX_COMPANIONS) {
                    e.alive = false;
                    this.companions.push(new Companion(e.px, e.py, this.companions.length));
                } else {
                    e.free();
                }
                p.vy = -(inp.jump ? PHYS.stompBounce + 14 : PHYS.stompBounce);
                p.jumping = inp.jump;
                p.flutterFuel = PHYS.flutterMax;
                this.sound.play('lantern', { pitch: 1.3 });
                this.fx.sparks(e.px + 4, e.py + 3, 16, 1.4);
                const m = Object.assign(new Mote(Math.floor((e.px + 4) / TILE), Math.floor(e.py / TILE) - 1), { id: 1000 + this.freed });
                this.motes.push(m);
                this.totalMotes++;
                this.freed++;
                if (this.freed === 1 && this.def.freeTalk) {
                    this.talk = { lines: this.def.freeTalk, line: 0, typed: 0 };
                }
                continue;
            }
            if (stomp) {
                e.state = 'squash';
                e.timer = 0;
                p.vy = -(inp.jump ? PHYS.stompBounce + 14 : PHYS.stompBounce);
                p.jumping = inp.jump;
                p.flutterFuel = PHYS.flutterMax;
                this.sound.play('stomp');
                // the color it drank flies free
                this.fx.sparks(e.px + 4, e.py + 3, 10, 1.2);
                this.fx.kick(1);
            } else {
                p.hurt(this);
            }
        }
        this.enemies = this.enemies.filter((e) => e.alive);
    }

    updateObjects(inp) {
        const p = this.player;
        const level = this.level;

        // motes; quick chains climb the scale
        if (this.moteChainTimer > 0) {
            this.moteChainTimer--;
        } else {
            this.moteChain = 0;
        }
        for (const m of this.motes) {
            if (!m.taken && m.hits(p)) {
                m.taken = true;
                this.takenMotes.add(m.id);
                this.collectMote(m.x + 3, m.y + 3);
            }
        }
        this.motes = this.motes.filter((m) => !m.taken);

        for (const sh of this.shades) {
            if (!sh.taken && sh.hits(p)) {
                sh.taken = true;
                this.takenShades.add(sh.index);
                this.sound.play('power');
                this.sound.arpeggio([74, 78, 81, 86], 4, 'bell', 1);
                this.fx.sparks(sh.x + 3, sh.y + 3, 30, 1.8);
                this.banner = { text: `ZTRACENÝ ODSTÍN ${this.takenShades.size}/${this.totalShades}`, t: 0 };
            }
        }
        this.shades = this.shades.filter((sh) => !sh.taken);

        for (const m of this.popMotes) {
            m.update();
        }
        this.popMotes = this.popMotes.filter((m) => m.alive);

        for (const pe of this.petals) {
            pe.update();
            if (pe.hits(p)) {
                pe.alive = false;
                p.glow = true;
                this.sound.play('power');
                this.fx.sparks(p.cx, p.py + 5, 24, 1.8);
                this.fx.ring(p.cx, p.py + 5, 2, C.MOTE_HI, 24);
            }
        }
        this.petals = this.petals.filter((pe) => pe.alive);

        for (const pr of this.prisms) {
            if (pr.hits(p)) {
                this.wakePrism(pr);
            }
        }
        if (this.greatPrism?.hits(p)) {
            this.startFinale();
        }

        for (const l of this.lanterns) {
            if (!l.lit && l.hits(p)) {
                l.lit = true;
                this.checkpoint = { tx: l.tx, ty: l.ty };
                this.saveProgress();
                this.sound.play('lantern');
                this.fx.burst(l.x + 3, l.bottom - 11, 16, [C.LANTERN, C.MOTE_HI, C.MOTE], 1);
            }
        }

        // bell flowers throw Josepho high once the flowers are back
        for (const b of this.bells) {
            if (b.squash > 0) {
                b.squash--;
            }
            if (!level.gates.bloom) {
                continue;
            }
            const overX = p.px + p.w > b.x + 2 && p.px < b.x + 14;
            if (overX && p.vy > 0 && p.prevBottom <= b.padTop && p.bottom >= b.padTop) {
                p.y = (b.padTop - p.h) * SUB;
                p.vy = -PHYS.springPower;
                p.spring = true;
                p.jumping = false;
                p.flutterFuel = PHYS.flutterMax;
                b.squash = 10;
                this.sound.play('spring');
                this.fx.burst(b.x + 8, b.padTop, 12, [C.PETAL_A, C.CORE], 1.2);
            }
        }

        // signs: the nearest one opens its text box
        const near = this.signs.find((s) => s.near(p)) ?? null;
        if (near !== this.activeSign) {
            this.activeSign = near;
            this.typed = 0;
        }
        if (near) {
            near.read = true;
            const text = this.signText(near.index);
            if (this.typed < text.length) {
                this.typed++;
                if (this.typed % 3 === 0) {
                    this.sound.play('text');
                }
            }
        }
    }

    collectMote(x, y) {
        this.moteCount++;
        this.moteChain = Math.min(12, this.moteChain + 1);
        this.moteChainTimer = 40;
        this.sound.play('mote', { pitch: 2 ** ((this.moteChain - 1) / 12) });
        this.fx.burst(x, y, 6, [C.MOTE, C.MOTE_HI], 0.8, 0.02, 14);
    }

    /**
     * A leaf block was bumped: its color comes on for its `seconds` (again from full, if it was already on).
     * The last 1.5 seconds its tiles blink and a clock ticks; then the color is gone and so is its volume.
     */
    startTimer(tx, ty) {
        const entry = this.level.legend[this.level.tile(tx, ty)];
        const g = this.groupIndex(entry.gate);
        if (g >= 0) {
            this.satSpeed[g] = TIDE_SPEED;
        }
        this.turnOn([entry.gate]);
        const total = Math.round((entry.seconds ?? 6) * 60);
        this.timers.set(entry.gate, { left: total, total });
        this.level.blinking.delete(entry.gate);
        this.sound.play('spring', { pitch: 1.4 });
        const hint = HINT0 + (this.level.stripeIndex[entry.gate] ?? 0) * HINT_SHADES;
        this.fx.ring(tx * TILE + 4, ty * TILE + 4, 3, hint, 30);
        this.unstick(this.player);
    }

    updateTimers() {
        for (const [gate, t] of this.timers) {
            t.left--;
            if (t.left <= TIMER_WARN) {
                this.level.blinking.add(gate);
                if (t.left % 15 === 0) {
                    this.sound.play('text', { pitch: t.left % 30 === 0 ? 1 : 0.8 });
                }
            }
            if (t.left <= 0) {
                this.turnOff([gate]);
                this.level.blinking.delete(gate);
                this.timers.delete(gate);
                this.sound.play('bump', { pitch: 0.7 });
            }
        }
    }

    /** All timer colors off at once (Josepho died, the level restarts). */
    stopTimers() {
        for (const gate of this.timers.keys()) {
            this.turnOff([gate]);
            this.chroma.sat[this.groupIndex(gate)] = 0;
        }
        this.timers.clear();
        this.level?.blinking.clear();
    }

    /** Falling leaves in the air, for levels whose theme asks for them. */
    updateLeaves() {
        if (!this.def.theme?.leaves || this.tick % 16 !== 0) {
            return;
        }
        const k = Math.floor(Math.random() * 3);
        this.fx.add({
            kind: 'leaf',
            x: this.camX + Math.random() * SCREEN_W,
            y: this.camY - 2,
            vx: -0.1,
            vy: 0.35 + Math.random() * 0.2,
            life: 360,
            phase: Math.random() * 6,
            color: STRIPE0 + k * STRIPE_SHADES + 1,
        });
    }

    /**
     * Lights for aura tiles (and, in a dark level, the holes in the dark): Josepho, lit lanterns and freed
     * greylings.
     */
    updateLights() {
        const lights = [];
        const p = this.player;
        if (p && !p.dead) {
            lights.push({ x: p.cx, y: p.py + 5, r: LIGHT.josepho });
        }
        for (const c of this.companions) {
            if (!c.leaving) {
                lights.push({ x: c.cx, y: c.cy, r: LIGHT.companion });
            }
        }
        for (const l of this.lanterns) {
            if (l.lit) {
                lights.push({ x: l.tx * TILE + 4, y: l.ty * TILE + 2, r: LIGHT.lantern });
            }
        }
        for (const e of this.enemies) {
            if (e.state === 'freed') {
                lights.push({ x: e.px + 4, y: e.py + 3, r: LIGHT.greyling });
            }
        }
        this.level.lights = lights;
    }

    /**
     * A dark level: everything but the circles of light is almost black - only faint outlines show through -
     * with a soft dithered rim around each light.
     */
    renderDarkness(cx, cy) {
        // at the flag the light spreads until the dark is gone; fireflies only light the dark, not the ledges
        const grow = this.finaleTime >= 0 ? this.finaleTime * 3 : 0;
        const glows = this.fireflies.map((f) => ({ x: f.x, y: f.y, r: f.glow }));
        const lights = [...this.level.lights, ...glows].map((l) => ({ x: l.x - cx, y: l.y - cy, r: l.r + grow }));
        for (let y = 0; y < SCREEN_H; y++) {
            // spans on this row: fully lit (inner) and the soft rim (outer)
            const inner = [];
            const outer = [];
            for (const l of lights) {
                const dy = y - l.y;
                const ro = l.r + LIGHT.soft;
                if (Math.abs(dy) < ro) {
                    const wo = Math.sqrt(ro * ro - dy * dy);
                    outer.push([Math.floor(l.x - wo), Math.ceil(l.x + wo)]);
                    if (Math.abs(dy) < l.r) {
                        const wi = Math.sqrt(l.r * l.r - dy * dy);
                        inner.push([Math.floor(l.x - wi), Math.ceil(l.x + wi)]);
                    }
                }
            }
            const merge = (spans) => {
                spans.sort((a, b) => a[0] - b[0]);
                const out = [];
                for (const s of spans) {
                    if (out.length && s[0] <= out[out.length - 1][1]) {
                        out[out.length - 1][1] = Math.max(out[out.length - 1][1], s[1]);
                    } else {
                        out.push([...s]);
                    }
                }
                return out;
            };
            const o = merge(outer);
            const i = merge(inner);
            // almost dark outside the outer spans
            let x = 0;
            for (const [a, b] of o) {
                if (a > x) {
                    gfx.ditherRow('dither88', x, y, Math.min(a, SCREEN_W) - x, C.INK);
                }
                x = Math.max(x, b);
            }
            if (x < SCREEN_W) {
                gfx.ditherRow('dither88', x, y, SCREEN_W - x, C.INK);
            }
            // the rim: dithered, inside the outer spans but outside the inner ones
            for (const [a, b] of o) {
                let from = a;
                for (const [c, d] of i) {
                    if (d <= from || c >= b) {
                        continue;
                    }
                    if (c > from) {
                        gfx.ditherRow('dither50', from, y, c - from, C.INK);
                    }
                    from = Math.max(from, d);
                }
                if (from < b) {
                    gfx.ditherRow('dither50', from, y, b - from, C.INK);
                }
            }
        }
    }

    /**
     * Level 7: the aurora's rhythm (whose color's turn it is, a tone half a second before it passes), the compass
     * stones (both poles of a pair awake: its field line gets volume), the foxes, and the snow.
     */
    updateNorth() {
        const pulse = this.def.pulse;
        if (pulse) {
            this.pulseT++;
            const turn = Math.floor(this.pulseT / pulse.period);
            const order = pulse.order;
            const left = pulse.period - (this.pulseT % pulse.period);
            this.level.pulse = { now: order[turn % order.length], next: order[(turn + 1) % order.length], left };
            if (left === 30) {
                this.sound.play('text', { pitch: 1.6 });
            } else if (left === pulse.period) {
                this.sound.play('lantern', { pitch: 1.2, volume: 0.4 });
            }
        }
        for (const pole of this.poles) {
            if (!pole.awake && pole.touches(this.player)) {
                pole.awake = true;
                this.sound.play('lantern', { pitch: pole.side === 'N' ? 1.0 : 1.3 });
                this.fx.ring(pole.x + 4, pole.bottom - 4, 2.5, C.WHITE, 26);
                this.checkField(pole.pair, true);
            }
        }
        for (const f of this.foxes) {
            f.update(this.player);
        }
        // a freed greyling running into a fence breaks through it
        for (const e of this.enemies) {
            if (e.state === 'freed') {
                const ahead = Math.floor((e.vx > 0 ? e.px + e.w + 2 : e.px - 2) / TILE);
                const row = Math.floor((e.py + e.h - 2) / TILE);
                if (this.level.tile(ahead, row) === 'E' && !this.level.openFences.has(ahead)) {
                    this.breakFence(ahead, e);
                }
            }
        }
        if ((this.def.theme?.snow || this.def.theme?.sand) && this.tick % 6 === 0) {
            // the snow (or the sand of the canyon) blows the way the wind does where Josepho is
            const dir = Math.sign(this.windHere(this.player)) || 1;
            const gust = this.gusting();
            this.fx.add({
                kind: 'leaf',
                x: this.camX + Math.random() * (SCREEN_W + 60) - (gust ? (dir > 0 ? 60 : 0) : 0),
                y: this.camY - 2,
                vx: gust ? 2.6 * dir : -0.1,
                vy: 0.4 + Math.random() * 0.3,
                life: 300,
                phase: Math.random() * 6,
                color: this.def.theme.sand ? STRIPE0 + 2 : C.WHITE,
            });
        }
    }

    /** Both poles of a pair awake: its field line rises (and colors may come back with it). */
    checkField(pair, loud) {
        const both = ['N', 'S'].every((side) => this.poles.some((p) => p.pair === pair && p.side === side && p.awake));
        if (!both || this.level.arcsOn.has(pair)) {
            return;
        }
        this.level.arcsOn.add(pair);
        const pole = this.poles.find((p) => p.pair === pair);
        if (pole?.turnsOn.length) {
            this.turnOn(pole.turnsOn, !loud);
        }
        if (loud) {
            this.sound.arpeggio([62, 69, 74, 78], 5, 'bell', 1);
            this.banner = { text: 'SEVER A JIH SE SPOJILY', t: 0 };
        }
    }

    /** Is a gust of wind blowing right now (levels with `wind`)? And is one about to (the snow says so)? */
    gusting() {
        const w = this.def.wind;
        if (!w) {
            return false;
        }
        const t = this.windT % w.period;
        return t >= w.warn && t < w.warn + w.gust;
    }

    /**
     * The wind of the zone Josepho is in: its strength (pixels per frame; + to the right, - to the left), or 0
     * outside the zones. A zone is [from, to] (columns), with its own strength as a third number if it has one.
     */
    windHere(p) {
        const w = this.def.wind;
        const col = p.cx / TILE;
        const zone = w?.zones.find(([a, b]) => col >= a && col <= b);
        return zone ? (zone[2] ?? w.strength) : 0;
    }

    /** A gust pushes Josepho along (more in the air), inside the wind's zones. */
    blowWind(p) {
        const w = this.def.wind;
        if (!w || p.dead) {
            return;
        }
        this.windT++;
        if (!this.gusting()) {
            return;
        }
        const strength = this.windHere(p);
        if (!strength) {
            return;
        }
        const push = strength * (p.onGround ? 0.5 : 1);
        if (!this.level.collides(p.px + Math.sign(push), p.py, p.w, p.h)) {
            p.x += push * SUB;
        }
    }

    /**
     * A freed greyling runs into a fence and breaks through it: the whole fence (every column of it) comes apart in
     * a shower of planks, with a crash and a shake.
     */
    breakFence(x, by) {
        const isFence = (c) => this.level.def.map.some((row) => row[c] === 'E');
        let a = x;
        let b = x;
        while (isFence(a - 1)) {
            a--;
        }
        while (isFence(b + 1)) {
            b++;
        }
        for (let c = a; c <= b; c++) {
            this.level.openFences.add(c);
            // planks from the whole height of the fence
            for (let y = 0; y < this.level.h; y++) {
                if (this.level.def.map[y][c] === 'E') {
                    this.fx.burst(c * TILE + 4, y * TILE + 4, 5, [C.WOOD, C.WOOD_DK, C.INK], 2.2);
                }
            }
        }
        this.fencesOpened++;
        this.fx.kick(5);
        this.fx.ring(by.px + 4, by.py + 3, 3, C.WHITE, 30);
        this.sound.play('break');
        this.sound.play('stomp', { pitch: 0.6 });
        this.banner = { text: 'PLOT JE PRYČ', t: 0 };
    }

    /**
     * Level 8: Josepho gives color back to grey paint tiles close around them - unless a Discolorer's ray has
     * just turned Josepho grey too. And a Discolorer a box shut down stays off.
     */
    updatePaint() {
        const p = this.player;
        const level = this.level;
        if (p.greyT > 0) {
            p.greyT--;
            // the color drips off Josepho
            if (this.tick % 8 === 0) {
                this.fx.add({ kind: 'px', x: p.px + 1 + (this.tick % 5), y: p.bottom - 3, vx: 0, vy: 0.6, life: 18, color: C.GREY });
            }
            if (p.greyT === 0) {
                // the color comes back
                this.fx.burst(p.cx, p.py + 4, 18, [C.SPEC0, C.SPEC0 + 1, C.SPEC0 + 2, C.SPEC0 + 3, C.SPEC0 + 4, C.SPEC0 + 5], 1.4);
                this.sound.arpeggio([67, 71, 74, 79], 4, 'bell', 0.7);
            }
            // grey paint close by cannot take color from a grey Josepho: it fizzles
            if (this.tick % 10 === 0) {
                let fizzled = false;
                for (const key of level.greyed) {
                    const [tx, ty] = key.split(',').map(Number);
                    if (Math.hypot(tx * TILE + 4 - p.cx, ty * TILE + 4 - (p.bottom - 2)) <= COLOR_REACH) {
                        this.fx.add({ kind: 'px', x: tx * TILE + 2, y: ty * TILE + 2, vx: -0.3, vy: -0.5, life: 16, color: C.GREY_LT });
                        this.fx.add({ kind: 'px', x: tx * TILE + 6, y: ty * TILE + 2, vx: 0.3, vy: -0.5, life: 16, color: C.GREY_LT });
                        this.fizzles.push({ x: tx * TILE + 4, y: ty * TILE + 3, t: 12 });
                        fizzled = true;
                    }
                }
                if (fizzled) {
                    this.sound.play('bump', { pitch: 2, volume: 0.4 });
                    // (not over the first hint about the ray: one thing at a time)
                    if (!this.hinted.has('nocolor') && !this.banner) {
                        this.hinted.add('nocolor');
                        this.banner = { text: 'BEZ BARVY ŘÍMSU NEOBARVÍŠ', t: 0 };
                    }
                }
            }
        }
        if (level.greyed.size && !(p.greyT > 0) && !p.dead) {
            // (within 3 tiles of Josepho's feet: enough to color a stone across a gap before jumping to it)
            const fx = p.cx;
            const fy = p.bottom - 2;
            for (let ty = Math.floor(fy / TILE) - 3; ty <= Math.floor(fy / TILE) + 3; ty++) {
                for (let tx = Math.floor(fx / TILE) - 3; tx <= Math.floor(fx / TILE) + 3; tx++) {
                    const key = `${tx},${ty}`;
                    if (level.greyed.has(key) && Math.hypot(tx * TILE + 4 - fx, ty * TILE + 4 - fy) <= COLOR_REACH) {
                        level.greyed.delete(key);
                        this.fx.burst(tx * TILE + 4, ty * TILE + 3, 3, [C.SPEC0, C.SPEC0 + 2, C.SPEC0 + 4], 0.6);
                    }
                }
            }
        }
        for (const e of this.enemies) {
            if (e instanceof Discolorer && e.state === 'off') {
                this.offDiscolorers.add(`${e.tx},${e.ty}`);
            }
        }
    }

    /**
     * The end of the Tower: Josepho faces the mirror; its crack glows and hums, the black half and the white half
     * slide together, and the reflection is whole - in Josepho's colors, framed by their flag. Then the level ends.
     */
    updateMirrorScene() {
        const sc = this.scene;
        const m = this.mirror;
        const p = this.player;
        sc.t++;
        p.vx = 0;
        p.facing = m.cx < p.cx ? -1 : 1;
        if (sc.t === 1) {
            this.sound.play('text', { pitch: 0.6, volume: 0.6 });
        }
        if (sc.t > 30 && sc.t < 100) {
            m.join = Math.min(1, (sc.t - 30) / 60);
            if (sc.t % 8 === 0) {
                this.sound.play('text', { pitch: 0.8 + m.join, volume: 0.5 });
                this.fx.add({ kind: 'px', x: m.cx, y: m.bottom - 4 - (sc.t % 20), vx: 0, vy: -0.4, life: 20, color: C.WHITE });
            }
        }
        if (sc.t === 100) {
            m.whole = true;
            p.flagWings = true;
            p.happy = true;
            this.fx.sparks(m.cx, m.bottom - 12, 40, 2);
            this.fx.kick(3);
            this.sound.arpeggio([62, 66, 69, 74, 78], 5, 'bell', 1);
            this.banner = { text: 'ODRAZ JE ZASE CELÝ', t: 0 };
        }
        if (sc.t >= 190) {
            this.scene = null;
            this.startFinale();
        }
    }

    /** A Discolorer's ray caught Josepho: their color is gone for a while (the first time, the game says so). */
    loseColor() {
        const p = this.player;
        const fresh = !(p.greyT > 0);
        p.greyT = NO_COLOR;
        if (!fresh) {
            return; // still in the ray: the time starts over, nothing more
        }
        this.fx.burst(p.cx, p.py + 4, 12, [C.GREY, C.GREY_LT, C.GREY_DK], 1.2);
        this.sound.play('bump', { pitch: 0.5 });
        if (!this.hinted.has('ray')) {
            this.hinted.add('ray');
            this.banner = { text: 'PAPRSEK TI VZAL BARVU', t: 0 };
        }
    }

    /**
     * In a level with paint: the reach of Josepho's color, drawn as a ring of dots around their feet - whatever paint
     * is inside it gets its color back. When a ray takes Josepho's color the ring goes grey and breaks; it closes again,
     * dot by dot, as the color comes back (so it shows the time left), and lights up when it is whole.
     */
    renderColorReach(cx, cy) {
        const p = this.player;
        if (!this.paintLevel || p.dead) {
            return;
        }
        // (a long level with only some paint, like the canyon: the ring shows only near grey paint)
        if (this.wave && !this.paintNear(p)) {
            return;
        }
        const ox = p.cx - cx;
        const oy = p.bottom - 2 - cy;
        const dots = 28;
        const grey = p.greyT > 0;
        // without color: only the part of the ring that has come back so far
        const shown = grey ? Math.floor(dots * (1 - p.greyT / NO_COLOR)) : dots;
        const turn = this.tick * 0.01;
        for (let i = 0; i < shown; i++) {
            const a = turn + (i / dots) * Math.PI * 2 - Math.PI / 2;
            const x = Math.round(ox + Math.cos(a) * COLOR_REACH);
            const y = Math.round(oy + Math.sin(a) * COLOR_REACH);
            const color = grey ? C.GREY : (i + Math.floor(this.tick / 4)) % 7 === 0 ? C.WHITE : C.MOTE;
            gfx.pixel(x, y, color);
        }
    }

    /** Is there paint within six tiles of Josepho? */
    paintNear(p) {
        const level = this.level;
        const px = Math.floor(p.cx / TILE);
        const py = Math.floor(p.bottom / TILE);
        for (let ty = py - 6; ty <= py + 6; ty++) {
            for (let tx = px - 6; tx <= px + 6; tx++) {
                if (level.legend[level.tile(tx, ty)]?.kind === 'paint') {
                    return true;
                }
            }
        }
        return false;
    }

    /** The crosses of grey paint that fizzled because Josepho had no color to give it. */
    renderNoColor(cx, cy) {
        for (const f of this.fizzles) {
            const x = f.x - cx;
            const y = f.y - cy;
            gfx.pixel(x - 1, y - 1, C.GREY_LT);
            gfx.pixel(x + 1, y + 1, C.GREY_LT);
            gfx.pixel(x + 1, y - 1, C.GREY_LT);
            gfx.pixel(x - 1, y + 1, C.GREY_LT);
            gfx.pixel(x, y, C.WHITE);
        }
    }

    /**
     * Level 9: the grey wave. It starts when Josepho passes its start column (with a rumble and a shake), rolls on
     * and waits at lit lanterns. The closer it is, the louder it rumbles - and the music thins out, color by color.
     */
    updateWave() {
        const w = this.wave;
        if (!w) {
            return;
        }
        const p = this.player;
        if (!w.on && !p.dead && this.finaleTime < 0 && p.cx >= w.def.start * TILE) {
            w.start();
            this.fx.kick(4);
            this.sound.play('rumble', { volume: 1 });
            this.banner = { text: 'ŠEDÁ VLNA! UTÍKEJ!', t: 0 };
        }
        w.update(p);
        if (this.finaleTime >= 0) {
            return;
        }
        const t = p.dead ? Number.POSITIVE_INFINITY : w.framesTo(p);
        if (t < 300 && this.tick % 24 === 0) {
            this.sound.play('rumble', { volume: Math.min(1, 1.1 - t / 300) });
        }
        // the music: all four voices while the wave is far, fewer as it comes
        const layers = t > 360 ? 4 : t > 220 ? 3 : t > 120 ? 2 : 1;
        if (layers !== this.sound.layers && this.tick % 30 === 0) {
            this.sound.layers = layers;
        }
        if (w.holding && this.tick % 40 === 0) {
            // held back by a lantern: it breathes
            this.sound.play('rumble', { volume: 0.4, pitch: 0.7 });
        }
    }

    /** After a death (or when a saved game continues): the wave starts again behind the lantern Josepho is at. */
    resetWave() {
        if (!this.wave) {
            return;
        }
        const cp = this.checkpoint;
        this.wave.reset(this.lanterns.find((l) => l.tx === cp.tx && l.ty === cp.ty) ?? null);
    }

    /** Is this point (pixels) swallowed by the grey wave? Things there are drawn grey. */
    swallowed(x, y) {
        return !!this.wave?.covers(x, y);
    }

    /** A sorting belt carries Josepho along while they stand on it. */
    rideBelt(p) {
        if (!p.onGround || p.dead) {
            return;
        }
        const speed = this.level.beltAt(p.cx, p.bottom);
        if (speed && !this.level.collides(p.px + Math.sign(speed), p.py, p.w, p.h)) {
            p.x += speed * SUB;
        }
    }

    /** A stamp came down: a ZAMITNUTO mark stays on the floor (the last few). */
    stampMark(x, y) {
        this.marks.push({ x, y });
        if (this.marks.length > 8) {
            this.marks.shift();
        }
    }

    /** Did Josepho walk or jump through an arch? */
    updateArches(p, prevCx) {
        for (const a of this.arches) {
            if (a.crossed(p, prevCx)) {
                this.passArch(a);
            }
        }
    }

    /**
     * An arch sorts Josepho: its turnsOn colors come on at once, its turnsOff colors go grey (and lose their
     * volume). Nothing happens if the colors are already that way.
     */
    passArch(a) {
        const { turnsOn = [], turnsOff = [], shows = null } = a.entry;
        const already = turnsOn.every((g) => this.level.gates[g]) && turnsOff.every((g) => !this.level.gates[g]);
        this.sortedAs = shows;
        this.sortedBy = a.entry;
        this.setTintFor(a.entry);
        if (already) {
            return;
        }
        for (const name of [...turnsOn, ...turnsOff]) {
            const g = this.groupIndex(name);
            if (g >= 0) {
                this.satSpeed[g] = TIDE_SPEED;
            }
        }
        this.turnOff(turnsOff);
        this.turnOn(turnsOn);
        a.flash = 10;
        this.sound.play('lantern', { pitch: turnsOn.length > 1 ? 1.5 : 1.1 });
        const hint = HINT0 + (this.level.stripeIndex[shows] ?? 0) * HINT_SHADES;
        this.fx.ring(a.cx, a.bottom - 12, 2.5, hint, 26);
        this.unstick(this.player);
    }

    /** A conversation starts when Josepho first reaches its column. */
    startTalks(p) {
        for (const t of this.talks) {
            // (with `row`, only up there: in a tall level a column is not enough)
            // (`dir: -1`: when reached going left, at that column or further)
            const reached = t.dir === -1 ? p.cx <= t.at * TILE + 4 : p.cx >= t.at * TILE;
            if (!t.done && reached && (t.row === undefined || p.bottom <= (t.row + 1) * TILE)) {
                t.done = true;
                // (`then`: what happens once it is read - 'mirror': the scene at the end of the Tower)
                this.talk = { lines: t.lines, line: 0, typed: 0, then: t.then };
                p.vx = 0;
                return;
            }
        }
    }

    updateTalk(inp) {
        const t = this.talk;
        const text = t.lines[t.line][1];
        if (t.typed < text.length) {
            t.typed++;
            if (t.typed % 3 === 0) {
                this.sound.play('text', { pitch: t.lines[t.line][0] === 'TŘÍDIČ' ? 0.6 : 1.2 });
            }
        }
        if (inp.jumpPressed || inp.tap || this.ui.confirmPressed) {
            if (t.typed < text.length) {
                t.typed = text.length;
            } else if (t.line < t.lines.length - 1) {
                t.line++;
                t.typed = 0;
            } else {
                const then = this.talk.then;
                this.talk = null;
                if (then === 'mirror' && this.mirror) {
                    this.scene = { t: 0 };
                }
            }
        }
    }

    /** The conversation box: the Sorter speaks in black and white, Josepho in color. */
    renderTalk() {
        const t = this.talk;
        const [who, text] = t.lines[t.line];
        const sorter = who === 'TŘÍDIČ';
        const lines = gfx.wrap(text, SCREEN_W - 20);
        const h = lines.length * gfx.lineHeight + 7;
        const top = 16;
        gfx.rect(4, top, SCREEN_W - 8, h, sorter ? C.INK : C.UI_DARK);
        gfx.frame(4, top, SCREEN_W - 8, h, sorter ? C.WHITE : C.SPEC0 + (Math.floor(this.tick / 6) % 6));
        // the speaker's name on a tab above the box
        const w = gfx.textWidth(who) + 6;
        gfx.rect(8, top - 8, w, 8, sorter ? C.WHITE : C.J_BODY);
        gfx.text(who, 11, top - 6, sorter ? C.INK : C.WHITE, null);
        let left = t.typed;
        lines.forEach((line, i) => {
            gfx.text(line, 10, top + 5 + i * gfx.lineHeight, C.WHITE, C.INK, left);
            left -= line.length + 1;
        });
        if (t.typed >= text.length && Math.floor(this.tick / 20) % 2 === 0) {
            gfx.text('>', SCREEN_W - 12, top + h - 8, sorter ? C.WHITE : C.MOTE);
        }
    }

    /**
     * A tide switch was bumped: the color that is on goes grey (and loses its volume), the other one comes on.
     * If Josepho would now be stuck inside a tile that just got volume, they are nudged out.
     */
    flipTide(tx, ty) {
        const level = this.level;
        const [a, b] = level.switches;
        const now = level.activeSwitch();
        const next = now === a ? b : a;
        for (const name of [a, b]) {
            const g = this.groupIndex(name);
            if (g >= 0) {
                this.satSpeed[g] = TIDE_SPEED;
            }
        }
        this.turnOff([now]);
        this.turnOn([next]);
        this.sound.play('spring', { pitch: next === a ? 1.3 : 0.8 });
        this.fx.ring(tx * TILE + 4, ty * TILE + 4, 3, C.WATER_FOAM, 30);
        this.unstick(this.player);
    }

    /** Moves Josepho out of solid tiles (up first, then down, then sideways), up to one tile. */
    unstick(p) {
        const level = this.level;
        if (!level.collides(p.px, p.py, p.w, p.h)) {
            return;
        }
        for (let d = 1; d <= TILE; d++) {
            for (const [dx, dy] of [
                [0, -d],
                [0, d],
                [-d, 0],
                [d, 0],
            ]) {
                if (!level.collides(p.px + dx, p.py + dy, p.w, p.h)) {
                    p.x += dx * SUB;
                    p.y += dy * SUB;
                    if (dy < 0) {
                        p.vy = 0;
                    }
                    return;
                }
            }
        }
    }

    /** Driftwood moves first and carries Josepho if they stand on it. */
    carryOnDrift(p) {
        for (const d of this.drifts) {
            d.update(this.level);
        }
        const d = p.platform;
        if (!d || p.dead) {
            return;
        }
        if (!this.level.collides(p.px + d.dx, p.py + d.dy, p.w, p.h)) {
            p.x += d.dx * SUB;
            p.y += d.dy * SUB;
        }
    }

    /** After Josepho moved: did they land on (or stay on) a piece of driftwood? */
    landOnDrift(p) {
        p.platform = null;
        if (p.dead || p.vy < 0) {
            return;
        }
        for (const d of this.drifts) {
            const overX = p.px + p.w > d.x + 1 && p.px < d.x + d.w - 1;
            if (overX && p.prevBottom <= d.y + 2 && p.bottom >= d.y) {
                p.y = (d.y - p.h) * SUB;
                p.vy = 0;
                p.onGround = true;
                p.platform = d;
                p.flutterFuel = PHYS.flutterMax;
                p.fluttering = false;
                return;
            }
        }
    }

    /** Josepho's head hit a tile. */
    headBump(p) {
        const level = this.level;
        const ty = Math.floor((p.py - 1) / TILE);
        const cols = [Math.floor(p.cx / TILE), Math.floor(p.px / TILE), Math.floor((p.px + p.w - 1) / TILE)];
        let tx = cols[0];
        for (const c of cols) {
            if (level.isSolidTile(level.tile(c, ty))) {
                tx = c;
                break;
            }
        }
        const result = level.bump(tx, ty, p.glow);
        if (!result) {
            return;
        }
        if (result === 'mote') {
            this.popMotes.push(new PopMote(tx * TILE + 1, ty * TILE - 6));
            this.collectMote(tx * TILE + 4, ty * TILE - 2);
        } else if (result === 'petal') {
            if (p.glow) {
                this.popMotes.push(new PopMote(tx * TILE + 1, ty * TILE - 6));
                this.collectMote(tx * TILE + 4, ty * TILE - 2);
            } else {
                this.petals.push(new Petal(tx, ty));
                this.sound.play('bump');
                this.sound.arpeggio([72, 76, 79, 84], 5);
            }
        } else if (result === 'timer') {
            this.startTimer(tx, ty);
        } else if (result === 'switch') {
            this.flipTide(tx, ty);
        } else if (result === 'break') {
            this.fx.chips(tx * TILE + 2, ty * TILE + 2);
            this.sound.play('break');
        } else {
            this.sound.play('bump', { volume: result === 'thud' ? 0.5 : 1 });
        }
        if (result !== 'thud') {
            // anything standing on the tile gets knocked off
            for (const e of this.enemies) {
                if (e.state === 'walk' && e.active && e.py + e.h === ty * TILE && e.px + e.w > tx * TILE && e.px < tx * TILE + TILE) {
                    e.flip(this, Math.sign(e.px - tx * TILE - 2) || 1);
                    this.sound.play('stomp');
                }
            }
        }
    }

    wakePrism(pr) {
        pr.awake = true;
        const info = this.def.prisms?.[pr.index] ?? { turnsOn: [], banner: '' };
        // volume comes at once, the color after the short freeze
        for (const name of info.turnsOn) {
            this.level.gates[name] = true;
        }
        this.pendingSat = info.turnsOn;
        this.freeze = 36;
        if (!this.fx.reducedMotion) {
            this.chroma.flash = 0.85;
        }
        const cy = pr.bottom - 12;
        this.fx.ring(pr.cx, cy, 3.2, C.WHITE, 90, 2);
        this.fx.ring(pr.cx, cy, 2.4, C.MOTE_HI, 90);
        this.fx.ring(pr.cx, cy, 1.6, C.SPEC0 + 2, 90);
        this.fx.sparks(pr.cx, cy, 48, 2.2);
        this.fx.kick(3);
        this.sound.play('prism');
        this.sound.arpeggio([62, 66, 69, 74, 78, 81, 86], 4, 'bell', 1);
        this.sound.layers = Math.min(4, this.sound.layers + 1);
        if (info.banner) {
            this.banner = { text: info.banner, t: 0 };
        }
    }

    startFinale() {
        if (this.mirror) {
            // the Tower: the reflection comes together, and Josepho's wings take the colors of their flag
            this.mirror.whole = true;
            this.player.flagWings = true;
        }
        this.greatPrism.awake = true;
        // the grey wave breaks on the flag, and the color rolls back over everything it took
        this.wave?.recede();
        this.player.happy = true;
        this.player.vx = 0;
        this.finaleTime = 0;
        this.freeze = 40;
        for (const c of this.companions) {
            c.leaving = true; // home
        }
        // the end of every level: the whole palette on - timer colors too, now for good
        this.timers.clear();
        this.level.blinking.clear();
        this.turnOn(Object.keys(this.spec.groups));
        if (!this.fx.reducedMotion) {
            this.chroma.flash = 1;
        }
        const cy = this.greatPrism.bottom - 18;
        for (let i = 0; i < 4; i++) {
            this.fx.ring(this.greatPrism.cx, cy, 1.5 + i * 0.9, C.SPEC0 + i, 120, 1);
        }
        this.fx.sparks(this.greatPrism.cx, cy, 70, 2.6);
        this.fx.kick(4);
        this.sound.play('prism');
        this.sound.arpeggio([62, 66, 69, 74, 78, 81, 86, 90], 5, 'bell', 1);
        this.sound.layers = 4;
        // each level says in its own words what came back (a scale, a flag...), the spectrum by default
        this.banner = { text: this.def.finale ?? 'SPEKTRUM JE ZPĚT', t: 0 };
    }

    updateFinale() {
        this.finaleTime++;
        const t = this.finaleTime;
        if (t % 24 === 0 && t < 200) {
            const x = this.camX + 30 + Math.random() * 130;
            const y = this.camY + 10 + Math.random() * 40;
            this.fx.sparks(x, y, 24, 1.4);
            this.sound.note('bell', 74 + (t / 24) * 2, 880, 0.7);
        }
        if (t > 260) {
            this.chroma.fade = Math.min(1, this.chroma.fade + 0.03);
            if (this.chroma.fade >= 1) {
                this.completeLevel();
                this.setState('clear');
                this.chroma.fade = 0;
            }
        }
    }

    killPlayer(cause) {
        const p = this.player;
        if (p.dead || p.happy) {
            return;
        }
        p.dead = true;
        p.deadTimer = 0;
        p.deathCause = cause;
        p.glow = false;
        p.vy = cause === 'water' || cause === 'pit' || cause === 'wave' ? 0 : -44;
        this.deaths++;
        this.sound.play('death');
        this.sound.musicOn = false;
        if (cause === 'water') {
            this.sound.play('splash');
            this.fx.splash(p.cx, p.py + p.h - 2);
        } else if (cause === 'wave') {
            // the color runs out of Josepho
            this.fx.burst(p.cx, p.py + 5, 16, [C.GREY, C.GREY_LT, C.GHOST], 0.8);
        } else {
            this.fx.burst(p.cx, p.py + 5, 12, [C.J_BODY, C.J_LIGHT, C.SPEC0], 1.2);
        }
        this.fx.kick(2);
    }

    updateDeath() {
        const p = this.player;
        this.chroma.drain = Math.min(0.85, this.chroma.drain + 0.03);
        const wait = p.deathCause === 'hit' || p.deathCause === 'thorns' ? 90 : 55;
        if (p.deadTimer > wait) {
            this.chroma.fade = Math.min(1, this.chroma.fade + 0.06);
            if (this.chroma.fade >= 1) {
                this.respawn();
            }
        }
    }

    respawn() {
        this.stopTimers();
        const cp = this.checkpoint;
        this.player.reset(cp.tx * TILE + 1, (cp.ty + 1) * TILE - 10);
        this.resetWave();
        this.spawnEnemies();
        this.petals = [];
        this.popMotes = [];
        this.fx.clear();
        this.chroma.drain = 0;
        this.fadeIn = true;
        this.sound.musicOn = true;
        this.snapCamera();
    }

    updateCamera() {
        const p = this.player;
        const level = this.level;
        this.look = (this.look ?? 0) + (p.facing * 18 - (this.look ?? 0)) * 0.03;
        const tx = p.cx - SCREEN_W / 2 + this.look;
        this.camX += (tx - this.camX) * 0.14;
        this.camX = Math.max(0, Math.min(level.pw - SCREEN_W, this.camX));
        const ty = Math.max(0, Math.min(level.ph - SCREEN_H, p.py - this.cameraAbove()));
        this.camY += (ty - this.camY) * 0.1;
    }

    cameraAbove() {
        return this.def?.theme?.cameraAbove ?? (this.level.h > 14 ? CAMERA_ABOVE_TALL : CAMERA_ABOVE);
    }

    snapCamera() {
        const p = this.player;
        this.look = p.facing * 18;
        this.camX = Math.max(0, Math.min(this.level.pw - SCREEN_W, p.cx - SCREEN_W / 2 + this.look));
        this.camY = Math.max(0, Math.min(this.level.ph - SCREEN_H, p.py - this.cameraAbove()));
    }

    updateClear(inp) {
        this.fx.update();
        if (this.stateTime % 30 === 0) {
            this.fx.sparks(20 + Math.random() * 150, 20 + Math.random() * 30, 16, 1.2);
        }
        if (this.stateTime > 60 && (inp.jumpPressed || inp.startPressed || inp.tap)) {
            this.openMap(this.levelNumber);
        }
    }

    // ------------------------------------------------------------------ palette

    /**
     * The light of the level at this much progress (0..1): a sunrise as Josepho goes on - or, in a level with
     * `theme.dusk` (the canyon), the afternoon going down into the evening.
     */
    dawnAt(progress) {
        const t = Math.min(1, Math.max(0, progress));
        return this.def?.theme?.dusk ? 0.96 - t * 0.86 : 0.06 + t * 0.9;
    }

    updateChroma() {
        const ch = this.chroma;
        for (let g = 0; g < ch.sat.length; g++) {
            const d = this.satTarget[g] - ch.sat[g];
            ch.sat[g] += Math.sign(d) * Math.min(Math.abs(d), this.satSpeed[g]);
        }
        ch.flash = Math.max(0, ch.flash - 0.03);
        if (this.state === 'play') {
            const progress = this.maxX / Math.max(1, this.level.pw - SCREEN_W);
            const target = this.finaleTime >= 0 ? 1 : this.dawnAt(progress);
            ch.dawn += (target - ch.dawn) * 0.01;
        } else if (this.state === 'clear') {
            ch.dawn += (1 - ch.dawn) * 0.02;
        }
        this.updateTint();
    }

    /**
     * Levels with `theme.tint`: the world takes on a soft tint of the color an arch sorted Josepho to (both
     * colors for an arch that turns on two - one above in the sky, one below). At the end of the level the
     * tint fades and, with `theme.skyFlag`, the sky shows the flag's stripes for a moment.
     */
    updateTint() {
        const ch = this.chroma;
        const strength = this.def?.theme?.tint ?? 0;
        const playing = this.state === 'play' && this.level;
        const target = playing && this.finaleTime < 0 && this.tintColors ? strength : 0;
        ch.tint.amount += (target - ch.tint.amount) * 0.04;
        if (this.tintColors) {
            const [hi, lo] = this.tintColors;
            for (let k = 0; k < 3; k++) {
                ch.tint.rgb[k] += (hi[k] - ch.tint.rgb[k]) * 0.08;
                ch.tint.rgbLow[k] += (lo[k] - ch.tint.rgbLow[k]) * 0.08;
            }
        }
        // the flag in the sky: comes in with the end of the level, holds, then gives way to the plain colors
        const flag = this.def?.theme?.skyFlag;
        if (flag && (this.state === 'play' || this.state === 'clear') && this.finaleTime >= 0) {
            ch.skyFlag.colors ??= flag.map(hexToRgb);
            const t = this.state === 'clear' ? 400 + this.stateTime : this.finaleTime;
            const shown = t < 40 ? t / 40 : t < 220 ? 1 : Math.max(0, 1 - (t - 220) / 120);
            ch.skyFlag.amount = shown;
        }
    }

    /** The tint an arch gives the world: its color, or two colors if it turns two on. */
    setTintFor(entry) {
        const colorOf = (id) => hexToRgb((this.def.spectrum ?? []).find((s) => s.id === id)?.color ?? '#ffffff');
        const on = entry.turnsOn ?? [];
        this.tintColors = on.length >= 2 ? [colorOf(on[0]), colorOf(on[1])] : [colorOf(entry.shows), colorOf(entry.shows)];
    }

    writePalette(pal, force) {
        if (this.paletteDirty) {
            force = true;
            this.paletteDirty = false;
        }
        computePalette(this.chroma, this.paletteBuf, this.spec);
        const buf = this.paletteBuf;
        for (let slot = 1; slot < PALETTE_SLOTS; slot++) {
            if (slot === WAVE_GREY) {
                continue; // (slot 0 + the offset: never drawn)
            }
            const o = slot * 3;
            if (!force && buf[o] === this.lastBuf[o] && buf[o + 1] === this.lastBuf[o + 1] && buf[o + 2] === this.lastBuf[o + 2]) {
                continue;
            }
            this.scratch.setRGBA(buf[o], buf[o + 1], buf[o + 2], 255);
            pal.set(slot, this.scratch);
        }
        this.lastBuf.set(buf);
    }

    // ------------------------------------------------------------------ render

    render() {
        switch (this.state) {
            case 'title':
                this.renderWorld(false);
                this.renderTitle();
                break;
            case 'story':
                this.renderWorld(false);
                this.renderStory();
                break;
            case 'map':
                this.map.render(gfx, this.touch.active);
                break;
            case 'play':
                this.renderWorld(true);
                this.renderHud();
                break;
            case 'clear':
                this.renderWorld(false);
                this.renderClear();
                break;
        }
        if (this.isPortrait()) {
            this.renderRotateHint();
        }
    }

    renderRotateHint() {
        gfx.rect(0, 0, SCREEN_W, SCREEN_H, C.INK);
        // a little phone turning on its side
        const t = Math.floor(this.tick / 40) % 2;
        if (t) {
            gfx.frame(84, 34, 24, 14, C.WHITE);
            gfx.rect(104, 39, 2, 4, C.WHITE);
        } else {
            gfx.frame(89, 28, 14, 24, C.WHITE);
            gfx.rect(94, 48, 4, 2, C.WHITE);
        }
        gfx.textCentered('OTOČ ZAŘÍZENÍ NA ŠÍŘKU', SCREEN_W / 2, 66, C.WHITE);
    }

    /** The sign text, with a touch version where the keyboard one would not make sense. */
    signText(index) {
        if (this.touch.active && this.def.touchSigns?.[index]) {
            return this.def.touchSigns[index];
        }
        return this.def.signs?.[index] ?? '';
    }

    renderWorld(withActors) {
        BT.clear(C.SKY0);
        const shake = this.fx.shake > 0 ? Math.round((Math.random() - 0.5) * this.fx.shake * 2) : 0;
        const cx = Math.round(this.camX) + shake;
        const cy = Math.round(this.camY);
        // (what the grey wave swallowed is drawn grey: the background left of its front, and every thing in it)
        const greyX = this.wave && this.wave.greyX >= 0 ? this.wave.greyX - cx : -1;
        this.background.render(gfx, cx, this.chroma.dawn, this.tick, cy, greyX);
        const grey = (x, y) => {
            gfx.shift = this.swallowed(x, y) ? WAVE_GREY : 0;
        };

        const bloom = this.level.gates.bloom;
        for (const d of this.decor) {
            // trees, and the clerks behind their counters (level 6), stand behind everything else
            if (d.ch === 'T' || d.ch === 'c') {
                grey(d.x + 4, d.bottom - 4);
                d.render(gfx, cx, cy, bloom, this.tick);
            }
        }
        gfx.shift = 0;
        for (const pe of this.petals) {
            pe.render(gfx, cx, cy);
        }
        if (withActors) {
            // boxes hiding in the ground: the tiles are drawn over them
            for (const e of this.enemies) {
                if (e.behindTiles) {
                    grey(e.px + 4, e.bottom - 4);
                    e.render(gfx, cx, cy);
                }
            }
            gfx.shift = 0;
        }

        BT.cameraSet(new Vector2i(cx, cy));
        this.level.render(gfx, cx, cy);
        BT.cameraReset();
        for (const d of this.drifts) {
            d.render(gfx, cx, cy);
        }
        // the office: stamp marks on the floor, and the lamps with their light
        for (const m of this.marks) {
            gfx.textCentered('ZAMÍTNUTO', m.x - cx, m.y - 4 - cy, C.PETAL_A, null);
        }
        this.lamps.forEach((l) => {
            const k = this.level.stripeIndex[l.gate] ?? 0;
            l.render(gfx, cx, cy, HINT0 + k * HINT_SHADES, k);
        });
        for (const pole of this.poles) {
            pole.render(gfx, cx, cy);
        }
        if (this.mirror) {
            const flag = (this.def.spectrum ?? []).map((_, k) => STRIPE0 + k * STRIPE_SHADES + 1);
            this.mirror.render(gfx, cx, cy, this.player, this.tick, flag);
        }
        for (const f of this.foxes) {
            f.render(gfx, cx, cy);
        }

        for (const d of this.decor) {
            if (d.ch === 'f') {
                grey(d.x + 4, d.bottom - 4);
                d.render(gfx, cx, cy, bloom, this.tick);
            }
        }
        for (const s of this.signs) {
            grey(s.x + 5, s.bottom - 4);
            s.render(gfx, cx, cy, this.tick);
        }
        for (const l of this.lanterns) {
            grey(l.x + 3, l.bottom - 4);
            l.render(gfx, cx, cy);
        }
        gfx.shift = 0;
        for (const a of this.arches) {
            a.render(gfx, cx, cy);
        }
        for (const b of this.bells) {
            b.render(gfx, cx, cy, bloom);
        }
        for (const pr of this.prisms) {
            pr.render(gfx, cx, cy, this.tick);
        }
        this.greatPrism?.render(gfx, cx, cy, this.tick);
        for (const m of this.motes) {
            grey(m.x + 3, m.y + 3);
            m.render(gfx, cx, cy, this.tick);
        }
        for (const sh of this.shades) {
            grey(sh.x + 4, sh.y + 4);
            sh.render(gfx, cx, cy, this.tick);
        }
        gfx.shift = 0;
        if (withActors) {
            for (const m of this.popMotes) {
                m.render(gfx, cx, cy);
            }
            for (const e of this.enemies) {
                grey(e.px + 4, e.py + 4);
                if (e.behindTiles) {
                    e.renderFront(gfx, cx, cy);
                } else if (e.active) {
                    e.render(gfx, cx, cy);
                }
            }
            gfx.shift = 0;
            this.renderColorReach(cx, cy);
            const sortColor = this.sortedAs ? HINT0 + (this.level.stripeIndex[this.sortedAs] ?? 0) * HINT_SHADES : null;
            // (caught by the grey wave: Josepho in its greys)
            gfx.shift = this.player.dead && this.player.deathCause === 'wave' ? WAVE_GREY : 0;
            this.player.render(gfx, cx, cy, this.tick, sortColor);
            gfx.shift = 0;
            for (const c of this.companions) {
                c.render(gfx, cx, cy);
            }
            for (const f of this.fireflies) {
                f.render(gfx, cx, cy);
            }
            this.renderNoColor(cx, cy);
            this.fizzles = this.fizzles.filter((f) => --f.t > 0);
        }

        BT.cameraSet(new Vector2i(cx, cy));
        this.level.renderTufts(gfx, cx);
        BT.cameraReset();

        if (this.wave) {
            this.wave.render(gfx, cx, cy, this.tick);
            if (this.state === 'play') {
                this.renderWaveNear(cx, cy);
            }
        }
        this.fx.render(gfx, cx, cy);
        if (this.def?.theme?.dark && this.state === 'play') {
            this.renderDarkness(cx, cy);
        }
    }

    /**
     * The grey wave close behind but not on screen yet: the edge of the screen it is coming from shimmers grey -
     * the closer it is, the more.
     */
    renderWaveNear(cx, cy) {
        const w = this.wave;
        if (!w.on || w.cut !== Number.POSITIVE_INFINITY || this.player.dead) {
            return;
        }
        const s = w.step;
        if (s.kind === 'right') {
            const off = cx - w.pos; // how far off the left edge (pixels)
            if (off <= 0 || off > 160) {
                return;
            }
            const k = 1 - off / 160;
            for (let y = 0; y < SCREEN_H; y++) {
                const n = (y * 37 + this.tick * 5) % 100;
                if (n < k * 70) {
                    gfx.pixel(0, y, n % 3 ? C.GREY_LT : C.WHITE);
                }
                if (n < k * 35) {
                    gfx.pixel(1 + (n % 3), y, C.GREY);
                }
            }
        } else {
            const off = w.pos - (cy + SCREEN_H);
            if (off <= 0 || off > 120 || this.player.cx < s.x0 || this.player.cx >= s.x1) {
                return;
            }
            const k = 1 - off / 120;
            for (let x = s.x0 - cx; x < s.x1 - cx; x++) {
                const n = (x * 37 + this.tick * 5) % 100;
                if (n < k * 70) {
                    gfx.pixel(x, SCREEN_H - 1, n % 3 ? C.GREY_LT : C.WHITE);
                }
                if (n < k * 35) {
                    gfx.pixel(x, SCREEN_H - 2 - (n % 3), C.GREY);
                }
            }
        }
    }

    renderHud() {
        // motes
        gfx.draw('hudMote', 4, 4);
        gfx.text(`${this.moteCount}`, 10, 4, C.WHITE);
        // prisms
        for (let i = 0; i < this.prisms.length; i++) {
            const on = this.prisms[i].awake;
            gfx.draw(on ? 'hudPrismOn' : 'hudPrismOff', SCREEN_W - 26 + i * 7, 3);
        }
        if (this.player.glow) {
            gfx.draw('petal', 30, 2);
        }
        // timer colors: how much time is left, one bar each, in the color it keeps on
        let bar = 0;
        for (const [gate, t] of this.timers) {
            const hint = HINT0 + (this.level.stripeIndex[gate] ?? 0) * HINT_SHADES;
            const y = 3 + bar * 3;
            gfx.rect(60, y, 28, 2, C.UI_DARK);
            if (!this.level.blinking.has(gate) || Math.floor(this.tick / 5) % 2 === 0) {
                gfx.rect(60, y, Math.ceil((28 * t.left) / t.total), 2, hint);
            }
            bar++;
        }
        // the level's lost shades, found or not yet
        for (let i = 0; i < this.totalShades; i++) {
            gfx.draw(i < this.takenShades.size ? 'hudShadeOn' : 'hudShadeOff', 42 + i * 5, 4);
        }

        if (this.banner) {
            const t = this.banner.t;
            const slide = Math.min(1, t / 20) * (t > 170 ? Math.max(0, 1 - (t - 170) / 30) : 1);
            const y = Math.round(-10 + slide * 32);
            const w = gfx.textWidth(this.banner.text);
            const x = Math.round((SCREEN_W - w) / 2);
            gfx.rect(x - 6, y - 4, w + 12, 13, C.INK);
            gfx.frame(x - 6, y - 4, w + 12, 13, C.SPEC0 + (Math.floor(t / 6) % 6));
            gfx.text(this.banner.text, x, y, C.WHITE);
        }

        if (this.talk) {
            this.renderTalk();
        } else if (this.activeSign) {
            const text = this.signText(this.activeSign.index);
            const lines = gfx.wrap(text, SCREEN_W - 20);
            const h = lines.length * gfx.lineHeight + 7;
            const top = 12;
            gfx.rect(4, top, SCREEN_W - 8, h, C.UI_DARK);
            gfx.frame(4, top, SCREEN_W - 8, h, C.UI_DIM);
            let left = this.typed;
            lines.forEach((line, i) => {
                gfx.text(line, 10, top + 5 + i * gfx.lineHeight, C.WHITE, C.INK, left);
                left -= line.length + 1;
            });
        }

        if (this.touch.active && !this.paused && this.finaleTime < 0) {
            this.touch.render(gfx);
        }

        if (this.paused && this.pauseMenu) {
            this.dim();
            const h = 20 + this.pauseMenu.items.length * 11;
            const top = Math.round((SCREEN_H - h) / 2);
            gfx.rect(28, top, SCREEN_W - 56, h, C.INK);
            gfx.frame(28, top, SCREEN_W - 56, h, C.UI_DIM);
            gfx.textCentered('PAUZA', SCREEN_W / 2, top + 5, C.WHITE);
            this.pauseMenu.render(gfx, SCREEN_W / 2, top + 17, Math.floor(this.tick / 20) % 2 === 0);
        }
    }

    dim() {
        for (let y = 0; y < SCREEN_H; y++) {
            gfx.ditherRow('dither50', 0, y, SCREEN_W, C.INK);
        }
    }

    renderTitle() {
        // Josepho stands in the grey meadow
        const jx = 88;
        const jy = 88 - 12 - Math.round(this.camY);
        const name = this.tick % 200 > 190 ? 'j.blink' : this.tick % 80 < 40 ? 'j.idle0' : 'j.idle1';
        gfx.draw(name, jx, jy);

        const title = 'JOSEPHO';
        const scale = 3;
        const w = title.length * 4 * scale - scale;
        const x = Math.round((SCREEN_W - w) / 2);
        const wave = (i) => Math.round(Math.sin(this.tick * 0.06 + i * 0.7) * 1.5);
        // letters drawn one by one so each can bob
        for (let i = 0; i < title.length; i++) {
            gfx.bigText(title[i], x + i * 4 * scale, 22 + wave(i), scale, () => C.SPEC0 + ((i + Math.floor(this.tick / 10)) % 6));
        }
        gfx.textCentered('SVĚT, KTERÝ ZTRATIL BARVY', SCREEN_W / 2, 44, C.WHITE);
        if (this.titleMenu) {
            gfx.rect(44, 51, SCREEN_W - 88, 24, C.INK);
            this.titleMenu.render(gfx, SCREEN_W / 2, 56, Math.floor(this.tick / 20) % 2 === 0);
        } else if (Math.floor(this.tick / 30) % 2 === 0) {
            gfx.textCentered(this.touch.active ? 'KLEPNI PRO START' : 'STISKNI MEZERNÍK', SCREEN_W / 2, 100, C.MOTE);
        }
        if (fullscreen.isSupported) {
            gfx.tint('tbFull', 180, 4, C.INK);
            gfx.tint('tbFull', 179, 3, fullscreen.isOn ? C.MOTE : C.WHITE);
        }
        const version = `V${VERSION}`;
        gfx.text(version, SCREEN_W - gfx.textWidth(version) - 3, 100, C.UI_DIM);
    }

    renderStory() {
        this.dim();
        const page = STORY[this.storyPage];
        const lines = gfx.wrap(page, SCREEN_W - 32);
        const top = 40 - Math.floor((lines.length * gfx.lineHeight) / 2);
        let left = this.typed;
        lines.forEach((line, i) => {
            gfx.textCentered(line.slice(0, Math.max(0, left)), SCREEN_W / 2, top + i * gfx.lineHeight, C.WHITE);
            left -= line.length + 1;
        });
        const name = this.tick % 80 < 40 ? 'j.idle0' : 'j.idle1';
        gfx.draw(name, 91, 70);
        for (let i = 0; i < STORY.length; i++) {
            gfx.rect(84 + i * 7, 94, 4, 2, i === this.storyPage ? C.MOTE : C.UI_DIM);
        }
        if (this.typed >= page.length && Math.floor(this.tick / 25) % 2 === 0) {
            gfx.text('>', SCREEN_W - 12, 98, C.MOTE);
        }
        if (!this.touch.active) {
            gfx.text('ENTER PŘESKOČÍ', 4, 100, C.UI_DIM);
        }
    }

    renderClear() {
        this.dim();
        gfx.rect(8, 5, SCREEN_W - 16, 98, C.INK);
        gfx.frame(8, 5, SCREEN_W - 16, 98, C.SPEC0 + (Math.floor(this.tick / 8) % 6));
        gfx.textCentered(`${this.def.number}  ${this.def.name}`, SCREEN_W / 2, 13, C.MOTE);
        let y = 29;
        for (const line of this.def.clearText ?? []) {
            for (const l of gfx.wrap(line, SCREEN_W - 32)) {
                gfx.textCentered(l, SCREEN_W / 2, y, C.WHITE);
                y += gfx.lineHeight;
            }
            y += 4;
        }
        const secs = Math.floor(this.frames / 60);
        const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
        const shades = this.totalShades ? `   ODSTÍNY ${this.takenShades.size}/${this.totalShades}` : '';
        gfx.textCentered(`JISKRY ${this.moteCount}/${this.totalMotes}${shades}   ČAS ${time}`, SCREEN_W / 2, 72, C.GHOST);
        gfx.draw(this.tick % 40 < 20 ? 'j.happy' : 'j.idle0', 91, 79);
        if (this.stateTime > 60 && Math.floor(this.tick / 30) % 2 === 0) {
            gfx.textCentered(this.touch.active ? 'KLEPNI - NA MAPU' : 'MEZERNÍK - NA MAPU', SCREEN_W / 2, 95, C.UI_DIM);
        }
    }
}

bootstrap(Game);
