// Runs each customManager regex of the presets on excerpts of real consumer
// files (test/fixtures/<repo>/<path in that repo>: the matched lines only, kept
// verbatim, since this repo is public) and compares the
// extracted dependencies with test/cases.json. For a native manager, checks
// only that its managerFilePatterns reach the path.
// Run: cd test && npm ci && npm test
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSON5 from 'json5';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const cases = JSON.parse(read('test/cases.json'));

// Renovate pattern strings are "/regex/" or a glob; only the regex form is used here.
const toRegExp = (pattern) => {
  const m = pattern.match(/^\/(.*)\/([a-z]*)$/s);
  assert.ok(m, `not a regex pattern: ${pattern}`);
  return new RegExp(m[1], m[2]);
};
const reaches = (patterns, path) => patterns.some((p) => toRegExp(p).test(path));
const render = (tpl, groups) => tpl.replace(/{{\s*(\w+)\s*}}/g, (_, k) => groups[k] ?? '');

const extract = (manager, content) => {
  const matches = [];
  for (const s of manager.matchStrings) {
    for (const m of content.matchAll(new RegExp(s, 'g'))) {
      const dep = Object.fromEntries(Object.entries(m.groups).filter(([, v]) => v !== undefined));
      for (const [key, tpl] of Object.entries(manager)) {
        const field = key.match(/^(\w+)Template$/)?.[1];
        if (field && field !== 'autoReplaceString') dep[field] = render(tpl, dep);
      }
      delete dep.registryDomain;
      delete dep.namespace;
      delete dep.chart;
      matches.push({ text: m[0], dep });
    }
  }
  return matches;
};

// Same rule as doAutoReplace in Renovate: the template if there is one, else the first
// occurrence of the current value, then of the current digest, in the whole match.
const replace = (manager, { text, dep }, update) => {
  const tpl = manager.autoReplaceStringTemplate;
  if (tpl) return tpl.replace(/{{{(\w+)}}}/g, (_, k) => ({ ...dep, ...update })[k]);
  return text
    .replace(dep.currentValue, () => update.newValue)
    .replace(dep.currentDigest, () => update.newDigest);
};

for (const c of cases) {
  test(`${c.preset} ${c.manager}: ${c.why}`, () => {
    const preset = JSON5.parse(read(c.preset));
    if (typeof c.manager === 'string') {
      assert.ok(reaches(preset[c.manager].managerFilePatterns, c.path), `${c.manager} does not reach ${c.path}`);
      return;
    }
    const manager = preset.customManagers[c.manager];
    const path = c.inline ? c.inline.path : c.fixture.split('/').slice(1).join('/');
    const content = c.inline ? c.inline.content : read(`test/fixtures/${c.fixture}`);
    assert.ok(reaches(manager.managerFilePatterns, path), `manager ${c.manager} does not reach ${path}`);

    const matches = extract(manager, content);
    assert.deepEqual(matches.map((m) => m.dep), c.deps);

    if (!c.update) return;
    const updated = matches.reduce((text, m) => text.replace(m.text, () => replace(manager, m, c.update)), content);
    assert.equal(updated, c.updated);
  });
}

// A regex without a case extracting something could match nothing and still pass.
test('every customManager has a case with extracted dependencies', () => {
  const presets = readdirSync(new URL('.', root)).filter((f) => /\.json5?$/.test(f));
  const missing = [];
  for (const p of presets) {
    (JSON5.parse(read(p)).customManagers ?? []).forEach((_, i) => {
      if (!cases.some((c) => c.preset === p && c.manager === i && c.deps?.length)) missing.push(`${p}#${i}`);
    });
  }
  assert.deepEqual(missing, []);
});
