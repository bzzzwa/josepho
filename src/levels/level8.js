// level8.js - Level 8, "Vez protikladu" (The Tower of opposites). Josepho's own level.
// The Sorter's Tower, all black and white, rises over the tundra: one screen wide, eight floors high, climbed in a
// zigzag - each floor has a hole on one side, left and right in turns, with ledges in it up to the next floor;
// whoever falls through lands one floor down. Paint has volume only in its color: grey paint carries nothing (and
// black and white paint nothing until their prism).
// Josepho gives color back to whatever paint is inside the ring of dots around them. Discolorers fire grey bands:
// paint in a band goes grey, and Josepho in one loses their color - the ring goes grey and breaks, and closes again
// as the color comes back. One floor, one thing to learn:
//   0  grey paint gets its color back as Josepho comes near (no Discolorer)
//   1  a Discolorer greys a bridge - its band runs under Josepho's feet, it never touches them
//   2  the first band at Josepho, over solid floor: without color the grey ledges up stay grey - wait, or jump it
//   3  a box: kick it at the Discolorer, and it falls silent for good
//   4  a band up the shaft, as wide as the shaft: wait beside it, climb quickly after it has fired
//   5  the prism of black and white - which come back as paint: two bands across the climb, time the jumps
//   6  all of it at once
//   7  the top: the mirror - the Sorter shows Josepho split in two; Josepho answers; the halves join
// The plan is in docs/pribeh.md; the shape of a level file is described in src/levels/README.md.
//
// Legend (this level)
//   ,  backdrop    Y  yellow paint block, grey at the start    u  purple paint ledge    v  the same, grey at the start
//   q  black paint ledge    w  white paint ledge     (no volume until the prism gives black and white back)
//   K  Discolorer firing left   M, A, D  firing right   V  firing up the shaft, five tiles wide   Q  firing left
//   p  box   Z  the mirror   z  lost shade
// Everything else as in level1.js.

/** The Tower is tall: its rows are written in runs - 'x*5' is five x, a lone character is one. */
function expand(rows) {
    return rows.map((row) =>
        row
            .split(' ')
            .map((run) => {
                const [ch, n] = run.split('*');
                return ch.repeat(n ? Number(n) : 1);
            })
            .join(''),
    );
}

export const LEVEL8 = {
    number: 8,
    name: 'VĚŽ PROTIKLADŮ',
    // the map, row by row, in runs: 'R .*22 R' is an R, 22 dots and an R (expanded below)
    map: expand([
        'R*24',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*22 R',
        'R .*2 F .*3 Z .*15 R',
        'R #*16 .*5 # R',
        'R #*16 .*5 # R',
        'R .*22 R',
        'R .*16 w*3 .*3 R',
        'R .*22 R',
        'R .*22 R',
        'R .*15 D .*2 q*3 . R',
        'R .*11 z .*10 R',
        'R .*22 R',
        'R .*16 w*3 .*3 R',
        'R .*22 R',
        'R .*6 l .*14 Q R',
        'R # .*5 # Y*8 #*7 R',
        'R # .*5 # ,*8 #*7 R',
        'R .*22 R',
        'R .*3 q*3 .*15 K R',
        'R .*22 R',
        'R .*22 R',
        'R A q*3 .*18 R',
        'R .*7 o . o . o .*10 R',
        'R .*22 R',
        'R .*3 q*3 .*16 R',
        'R .*22 R',
        'R .*8 1 .*2 s .*10 R',
        'R #*16 .*5 # R',
        'R #*16 .*5 # R',
        'R .*22 R',
        'R .*16 u*3 .*3 R',
        'R .*22 R',
        'R .*22 R',
        'R .*18 u*3 . R',
        'R .*22 R',
        'R .*10 o . o . o .*7 R',
        'R .*16 u*3 .*3 R',
        'R .*22 R',
        'R .*7 l . s .*12 R',
        'R # .*5 #*10 V #*5 R',
        'R # .*5 #*16 R',
        'R .*22 R',
        'R .*3 v*3 .*16 R',
        'R .*22 R',
        'R .*22 R',
        'R . v*3 .*18 R',
        'R .*8 z .*13 R',
        'R .*22 R',
        'R .*3 v*3 .*16 R',
        'R .*22 R',
        'R M .*11 p . s .*7 R',
        'R #*16 .*5 # R',
        'R #*16 .*5 # R',
        'R .*22 R',
        'R .*16 v*3 .*3 R',
        'R .*22 R',
        'R .*22 R',
        'R .*18 v*3 . R',
        'R .*22 R',
        'R .*11 o . o . o .*6 R',
        'R .*16 v*3 .*3 R',
        'R .*22 R',
        'R .*7 l . s .*11 K R',
        'R # .*5 #*16 R',
        'R # .*5 #*16 R',
        'R .*22 R',
        'R .*3 u*3 .*16 R',
        'R .*22 R',
        'R .*22 R',
        'R . u*3 .*18 R',
        'R .*22 R',
        'R .*9 z .*12 R',
        'R .*3 u*3 .*16 R',
        'R .*22 R',
        'R .*14 s l .*6 R',
        'R #*6 u*7 K #*2 .*5 # R',
        'R #*6 ,*7 #*3 .*5 # R',
        'R .*22 R',
        'R .*16 v*3 .*3 R',
        'R .*22 R',
        'R .*22 R',
        'R .*18 v*3 . R',
        'R .*22 R',
        'R .*7 o . o . o . o .*8 R',
        'R .*16 v*3 .*3 R',
        'R .*22 R',
        'R . @ . s . s .*16 R',
        'R #*7 Y*7 #*8 R',
        'R #*7 ,*7 #*8 R',
        'R #*22 R',
        'R #*22 R',
    ]),

    // the nonbinary flag (Kye Rowan): yellow, white, purple, black - Josepho's own colors
    spectrum: [
        { id: 'yellow', color: '#fff433' },
        { id: 'white', color: '#ffffff' },
        { id: 'purple', color: '#9b59d0' },
        { id: 'black', color: '#2c2c2c' },
    ],
    legend: {
        Y: { kind: 'paint', gate: 'yellow', look: 'block', grey: true },
        u: { kind: 'paint', gate: 'purple', look: 'ledge' },
        v: { kind: 'paint', gate: 'purple', look: 'ledge', grey: true },
        q: { kind: 'paint', gate: 'black', look: 'ledge' },
        w: { kind: 'paint', gate: 'white', look: 'ledge' },
        // Discolorers: `dir` 1 fires right, -1 left, 'up' or 'down'; `size` the band's thickness in tiles; `rest`
        // frames between shots; `phase` frames into the rest at the start
        K: { kind: 'discolor', dir: -1, rest: 150 },
        M: { kind: 'discolor', dir: 1, rest: 110 },
        V: { kind: 'discolor', dir: 'up', size: 5, rest: 160 },
        A: { kind: 'discolor', dir: 1, rest: 130 },
        Q: { kind: 'discolor', dir: -1, rest: 120, phase: 60 },
        D: { kind: 'discolor', dir: 1, rest: 100, phase: 30 },
    },

    startOn: ['sky', 'earth', 'green', 'bloom', 'yellow', 'purple'],

    theme: {
        background: 'tower',
        // climbing up: a little more of the Tower above Josepho on screen
        cameraAbove: 72,
        // a stone floor, black and white and grey
        colors: {
            DIRT_DK: '#34343e',
            DIRT: '#4a4a56',
            DIRT_LT: '#62626e',
            GRASS_DK: '#8c8c98',
            GRASS: '#c8c8d2',
            GRASS_LT: '#ffffff',
        },
    },

    freeGreylings: true,
    // a level that goes up as well as across: the test bot finds its way, the check makes sure the flag can be
    // reached, and the signs are read bottom to top
    climb: true,

    talks: [
        {
            // at the top, in front of the mirror (reached going left); then the mirror scene ends the level
            at: 10,
            row: 11,
            dir: -1,
            then: 'mirror',
            lines: [
                ['TŘÍDIČ', 'PODÍVEJ SE DO ZRCADLA. TAK TĚ VIDÍM JÁ: DVĚ PŮLKY. ČERNOU A BÍLOU.'],
                ['TŘÍDIČ', 'VYBER SI JEDNU. JINAK JSI ZTRACENÝ. ZTRACENÁ. ZTRACENÉ...'],
                ['JOSEPHO', 'NEVYBERU SI. OBĚ PŮLKY JSOU MOJE. A K NIM ŽLUTÁ A FIALOVÁ.'],
                ['JOSEPHO', 'NIKAM SE NEZTRÁCÍM. JSEM TADY. CELÉ JÁ.'],
            ],
        },
    ],

    // in the order they are met, bottom to top
    signs: [
        'TŘÍDIČOVA VĚŽ. ČERNÁ A BÍLÁ TU PATŘÍ JEMU. ZATÍM.',
        'ŠEDÁ ŘÍMSA NENESE. PŘIJĎ K NÍ BLÍŽ: CO JE V TVÉM KRUHU, TO DOSTANE BARVU.',
        'ODBARVOVAČ BERE ŘÍMSÁM BARVU. TY JIM JI VRACÍŠ.',
        'PAPRSEK BERE BARVU I TOBĚ. BEZ NÍ NIC NEOBARVÍŠ. PŘESKOČ HO.',
        'KOPNI DO KRABICE. A ODBARVOVAČ UMLKNE.',
        'V ŠACHTĚ STŘÍLÍ VZHŮRU. POČKEJ VEDLE, AŽ VYSTŘELÍ, A PAK RYCHLE NAHORU.',
        'ČERNÁ A BÍLÁ JSOU TVOJE BARVY. PAPRSEK JIM JE BERE. TY JE VRACÍŠ.',
    ],

    prisms: [{ turnsOn: ['black', 'white'], banner: 'ČERNÁ A BÍLÁ JSOU ZPĚT VE VLAJCE' }],

    // the banner when the flag is reached
    finale: 'JSEM TADY',

    clearText: ['ODRAZ V ZRCADLE JE ZASE CELÝ. A KŘÍDLA MAJÍ BARVY VLAJKY.', 'TŘÍDIČ UTEKL DOLŮ. ZA NÍM SE VALÍ ŠEDÁ VLNA...'],
};
