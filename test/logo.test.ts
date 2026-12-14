import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { generateLogo } from '../dist/index.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

describe('generator', () => {
  // Sample filled polygons in SVG paint order, away from stroked boundaries.
  const fillAt = (svg: string, x: number, y: number): string | undefined => {
    let offsetX = 0,
      offsetY = 0;
    let fill: string | undefined;
    const elements =
      /<g transform="translate\(([-\d.]+) ([-\d.]+)\)"[^>]*>|<\/g>|<path fill="(#[A-F\d]+)" d="([^"]+)"/g;
    for (const match of svg.matchAll(elements)) {
      if (match[1] !== undefined) {
        offsetX = Number(match[1]);
        offsetY = Number(match[2]);
      } else if (match[0] === '</g>') {
        offsetX = offsetY = 0;
      } else {
        const path = match[4];
        assert.ok(path);
        const values = path.match(/-?\d+(?:\.\d+)?/g);
        assert.ok(values);
        const coordinates = values.map(Number);
        const points: [number, number][] = [];
        for (let i = 0; i < coordinates.length; i += 2) {
          points.push([
            coordinates[i]! + offsetX,
            coordinates[i + 1]! + offsetY,
          ]);
        }
        let inside = false;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
          const [ax, ay] = points[i]!,
            [bx, by] = points[j]!;
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
            inside = !inside;
        }
        if (inside) fill = match[3];
      }
    }
    return fill;
  };
  it('keeps lower-row caps visible beyond the row above and hides covered portions', () => {
    const svg = (text: string) =>
      generateLogo({ text, colors: ['#FF0000', '#00FF00', '#0000FF'] }).svg;
    assert.equal(fillAt(svg('A\nAB'), 150, 180), '#0000FF');
    assert.equal(fillAt(svg('1\nA'), 110, 180), '#00FF00');
    assert.equal(fillAt(svg('A\nA'), 70, 180), '#FF0000');
    assert.equal(fillAt(svg('A\nA'), 118, 180), '#FF0000');
    assert.equal(fillAt(svg('A\nA'), 140, 180), '#00FF00');
    assert.equal(fillAt(svg('AAA\n1\nA'), 110, 320), '#00FF00');
    assert.equal(fillAt(svg('1\nW'), 110, 180), '#00FF00');
    assert.equal(fillAt(svg('1\nL'), 90, 280), '#00FF00');
  });
  it('fills exposed sides and notch tops in ST / LO with the owning letter color', () => {
    const { svg } = generateLogo({
      text: 'ST\nLO',
      colors: ['#FF0000', '#00FF00', '#0000FF', '#FFFF00'],
    });
    assert.equal(fillAt(svg, 125, 120), '#FF0000'); // S side beside T
    assert.equal(fillAt(svg, 195, 120), '#00FF00'); // T stem side
    assert.equal(fillAt(svg, 90, 280), '#0000FF'); // L notch top
    assert.equal(fillAt(svg, 128, 182), '#FFFF00'); // O cap beneath T's left gap
    assert.equal(fillAt(svg, 210, 182), '#FFFF00'); // O cap beneath T's right gap
    assert.equal(fillAt(svg, 160, 182), '#00FF00'); // cap hidden by T
    assert.equal(fillAt(svg, 230, 120), undefined); // outside T's actual shape
    const adjacent = generateLogo({
      text: 'TL',
      colors: ['#00FF00', '#0000FF'],
    }).svg;
    assert.equal(fillAt(adjacent, 95, 120), '#00FF00');
    assert.equal(fillAt(adjacent, 190, 140), '#0000FF');
  });
  it('wraps at cumulative offsets and cycles normalized RGB colors across rows', () => {
    const options = { colors: ['#2d00f7', 'rgb(229,0,164)', '#fb0'] };
    const result = generateLogo({ ...options, text: 'decopin', breakAt: [4] });
    assert.deepEqual(result, generateLogo({ ...options, text: 'DECO\nPIN' }));
    assert.deepEqual(result.lines, ['DECO', 'PIN']);
    assert.deepEqual(result.colors, [
      '#2D00F7',
      '#E500A4',
      '#FFBB00',
      '#2D00F7',
      '#E500A4',
      '#FFBB00',
      '#2D00F7',
    ]);
    assert.deepEqual(
      generateLogo({ text: 'ABCDEFGHI', breakAt: [3, 6] }).lines,
      ['ABC', 'DEF', 'GHI']
    );
  });
  it('reverses the input before wrapping and assigning colors', () => {
    const colors = ['#f00', '#0f0', '#00f'];
    for (const [text, breakAt, expected] of [
      ['hello12', undefined, '21OLLEH'],
      ['decopin', [4], 'NIPO\nCED'],
      ['ab\nc12', undefined, '21C\nBA'],
      ['ab cd', [3], 'DC \nBA'],
      ['a', undefined, 'A'],
    ] as const) {
      assert.deepEqual(
        generateLogo({
          text,
          reverse: true,
          breakAt: breakAt === undefined ? undefined : [...breakAt],
          colors,
        }),
        generateLogo({ text: expected, colors })
      );
    }
    assert.deepEqual(
      generateLogo({ text: 'hello12', reverse: false, colors }),
      generateLogo({ text: 'hello12', colors })
    );
    assert.throws(() =>
      generateLogo({ text: 'A\nB', reverse: true, breakAt: [1] })
    );
    assert.throws(() => generateLogo({ text: 'ß', reverse: true }));
  });
  it('reproduces random output when the returned colors are reused', () => {
    const first = generateLogo({ text: 'DECOPIN' });
    assert.equal(first.colors.length, 7);
    for (const color of first.colors) assert.match(color, /^#[0-9A-F]{6}$/);
    assert.equal(
      generateLogo({ text: 'DECOPIN', colors: first.colors }).svg,
      first.svg
    );
  });
  it('gives M, W and I the same 100-unit width as A', () => {
    const { svg } = generateLogo({ text: 'MWIA' });
    assert.match(svg, /translate\(112 52\)" data-letter="W"/);
    assert.match(svg, /translate\(212 52\)" data-letter="I"/);
    assert.match(svg, /translate\(312 52\)" data-letter="A"/);
    assert.match(svg, /viewBox="0 0 464 204"/);
  });
  it('preserves spaces as blank blocks without drawing faces or sides', () => {
    const colors = ['#f00', '#0f0', '#00f'];
    const { svg, lines } = generateLogo({ text: 'd  a ', colors });
    assert.deepEqual(lines, ['D  A ']);
    assert.match(svg, /viewBox="0 0 564 204"/);
    assert.equal(svg.match(/data-letter=/g)?.length, 2);
    assert.match(svg, /translate\(312 52\)" data-letter="A"/);
    assert.equal(fillAt(svg, 200, 120), undefined);
    assert.equal(fillAt(svg, 310, 120), undefined); // no D notch across a space
    assert.equal(fillAt(svg, 330, 120), '#FF0000');
    assert.equal(fillAt(svg, 500, 120), undefined);
    const leading = generateLogo({ text: ' A', colors }).svg;
    assert.match(leading, /translate\(112 52\)" data-letter="A"/);
    assert.equal(fillAt(leading, 30, 120), undefined);
    assert.equal(fillAt(leading, 130, 120), '#00FF00');
    const first = generateLogo({ text: 'HELLO WORLD' });
    assert.equal(
      generateLogo({ text: 'HELLO WORLD', colors: first.colors }).svg,
      first.svg
    );
  });
  it('rejects invalid text, wraps, and colors', () => {
    for (const text of [
      '',
      '日本語',
      '<svg>',
      'A\tB',
      'A\u00a0B',
      'A\u3000B',
      'ß',
      '\nA',
      'A\n',
      'A\n\nB',
      'A'.repeat(257),
    ]) {
      assert.throws(() => generateLogo({ text }));
    }
    for (const breakAt of [[0], [7], [-1], [1.5], [4, 3], [3, 3], [NaN]]) {
      assert.throws(() => generateLogo({ text: 'DECOPIN', breakAt }));
    }
    assert.throws(() => generateLogo({ text: 'A\nB', breakAt: [1] }));
    for (const colors of [
      [],
      ['red'],
      ['#ffff'],
      ['rgb(256,0,0)'],
      ['rgb(-1,0,0)'],
    ]) {
      assert.throws(() => generateLogo({ text: 'A', colors }));
    }
  });
  it('draws all glyphs and gives I a 70-unit stem with no center line', () => {
    const { svg } = generateLogo({
      text: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    });
    assert.equal(svg.match(/data-letter=/g)?.length, 36);
    assert.ok(!svg.includes('undefined'));
    const i = /data-letter="I">(.*?)<\/g>/.exec(svg)?.[1];
    assert.ok(i);
    assert.equal(i.match(/<path/g)?.length, 1);
    assert.match(i, /L85 45L85 95/);
    assert.match(i, /L15 95L15 45/);
  });
});

describe('CLI', () => {
  it('shows help without requiring text or creating files', () => {
    const result = run('--help');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /isocube --text/);
    assert.match(result.stdout, /--reverse/);
  });
  it('writes reversed text with --reverse and applies break positions afterward', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'isocube-test-'));
    try {
      const output = join(dir, 'logo.svg');
      const result = run(
        '--text',
        'decopin',
        '--reverse',
        '--break-at',
        '4',
        '--colors',
        '#f00,#0f0',
        '--out',
        output
      );
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /NIPO \/ CED/);
      assert.equal(
        await readFile(output, 'utf8'),
        generateLogo({ text: 'NIPO\nCED', colors: ['#f00', '#0f0'] }).svg
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('writes an SVG, overwrites by default, and accepts --force for compatibility', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'isocube-test-'));
    try {
      const output = join(dir, 'nested', 'logo.svg');
      const args = [
        '--text',
        'DECOPIN',
        '--break-at',
        '4',
        '--colors',
        'rgb(45,0,247),#fb0',
        '--out',
        output,
      ];
      const result = run(...args);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /DECO \/ PIN/);
      const before = await readFile(output, 'utf8');
      assert.match(before, /#2D00F7/);
      assert.match(before, /#FFBB00/);
      const replacement = run(
        '--text',
        'A',
        '--colors',
        '#123456',
        '--out',
        output
      );
      assert.equal(replacement.status, 0, replacement.stderr);
      assert.equal(
        await readFile(output, 'utf8'),
        generateLogo({ text: 'A', colors: ['#123456'] }).svg
      );
      assert.equal(run(...args, '--force').status, 0);
      assert.equal(await readFile(output, 'utf8'), before);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('fails invalid CLI arguments without succeeding silently', () => {
    for (const args of [
      [],
      ['--unknown'],
      ['--text', 'A', '--out', 'a.png'],
      ['--text', 'ABC', '--break-at', '1,'],
      ['--text', 'ABC', '--colors', ''],
    ]) {
      assert.equal(run(...args).status, 1);
    }
  });
});
