import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('brand and footer link to the hub in an announced, isolated tab', () => {
  assert.match(html, /id="new-tab" hidden>Opens in a new tab</);
  for (const [region, name] of [['header', 'devnull.express'], ['footer', 'DevPyTony']]) {
    const content = html.match(new RegExp(`<${region}[^>]*>([\\s\\S]*?)</${region}>`))?.[1];
    const link = content?.match(/<a\s([^>]+)>([\s\S]*?)<\/a>/);
    assert.ok(link, `Missing ${region} link`);
    assert.ok(link[2].includes(name));
    assert.match(link[1], /href="https:\/\/devnull\.express"/);
    assert.match(link[1], /target="_blank"/);
    assert.match(link[1], /rel="noopener noreferrer"/);
    assert.match(link[1], /aria-describedby="new-tab"/);
  }
});
