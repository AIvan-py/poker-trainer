import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBINATIONS } from '../js/guide.js';
import { renderComboGuide, renderComboDetail } from '../js/guide-view.js';

const cardHTML = (card, classes = '') => `<span role="img" data-card="${card}" class="card ${classes}"></span>`;

test('краткая шпаргалка содержит только десять строк и пять карт в каждой', () => {
  const html = renderComboGuide(cardHTML);
  const rows = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((match) => match[1]);
  assert.equal(rows.length, 10);
  rows.forEach((row, i) => {
    assert.ok(row.includes(`data-guide-detail="${COMBINATIONS[i].id}"`));
    assert.equal((row.match(/role="img"/g) || []).length, 5);
    assert.ok(row.includes(COMBINATIONS[i].name));
  });
  assert.doesNotMatch(html, /<details|guide-example|combo-desc|combo-compare|%/);
});

test('из разбора выделяется ровно нужная строка краткой шпаргалки', () => {
  const html = renderComboGuide(cardHTML, 'Фулл-хаус', true);
  assert.equal((html.match(/class="combo-item current"/g) || []).length, 1);
  assert.match(html, /class="combo-item current" id="guide-full-house"/);
  assert.match(html, /Фулл-хаус — правило и примеры, из разбора/);
});

test('отдельный экран сохраняет все примеры выбранной комбинации и не подменяет неизвестную', () => {
  for (const combo of COMBINATIONS) {
    const html = renderComboDetail(cardHTML, combo.id);
    assert.equal(html, renderComboDetail(cardHTML, combo.name));
    assert.ok(html.includes(`data-guide-id="${combo.id}"`));
    assert.match(html, /id="guide-detail-title" tabindex="-1"/);
    const caseIds = [...html.matchAll(/id="guide-case-([^\"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(caseIds, combo.examples.map((example) => example.id));
    assert.ok(html.includes('Как сравнивать:'));
  }
  assert.equal(renderComboDetail(cardHTML, 'unknown'), '');
  assert.equal(renderComboDetail(cardHTML, null), '');
});
