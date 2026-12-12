import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, parseCards, rankOf } from '../js/cards.js';
import { category, compareHands, evaluate, explainHand, ranksOf } from '../js/evaluator.js';
import { TRAINING_TOPICS, generateTrainingDeal } from '../js/training.js';
import { buildTrainingView, renderTrainingPlayers, renderTrainingView } from '../js/training-view.js';

const sorted = (values) => [...values].sort((a, b) => a - b);
const names = ['Анна', 'Борис', 'Вера', 'Глеб', 'Дина', 'Егор'];
const cardHTML = (card, classes = '') => {
  assert.ok(Number.isInteger(card) && card >= 0 && card < 52, 'просмотр показывает реальные открытые карты');
  return `<span role="img" data-card="${card}" class="card ${classes}"></span>`;
};
const decode = (text) => text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ({
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
}[entity]));
const plain = (html) => decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const attr = (html, name) => html.match(new RegExp(`\\b${name}=["']([^"']*)["']`))?.[1];

function elementText(html, className) {
  const match = html.match(new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*class="[^"]*\\b${className}\\b[^"]*"[^>]*>([\\s\\S]*?)<\\/\\1>`));
  assert.ok(match, `есть элемент .${className}`);
  return plain(match[2]);
}

function cardsIn(html) {
  return [...html.matchAll(/<span\b([^>]*\bdata-card="(\d+)"[^>]*)><\/span>/g)]
    .map((match) => ({ card: Number(match[2]), classes: (attr(match[1], 'class') || '').split(/\s+/).filter(Boolean) }));
}

function rowsIn(html) {
  return [...html.matchAll(/<details\b([^>]*)>([\s\S]*?)<\/details>/g)].map((match) => {
    const summary = match[2].match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/);
    assert.ok(summary, 'у каждой строки есть native summary');
    return { attributes: match[1], id: Number(attr(match[1], 'data-player-id')), summary: summary[1], detail: match[2].slice(summary.index + summary[0].length) };
  });
}

function fixture(board, holes, playerNames = names) {
  return { board: parseCards(board), players: holes.map((hole, id) => ({ name: playerNames[id], hole: parseCards(hole) })) };
}

// Ожидания результата считаются заново по исходным картам, без winner/focus
// метаданных генератора и без свойств, уже вычисленных моделью просмотра.
function checkModel(players, board) {
  const original = structuredClone({ players, board });
  const hands = players.map((player) => explainHand(player.hole, board));
  const scores = players.map((player) => evaluate([...board, ...player.hole]));
  const best = Math.max(...scores);
  const winners = scores.flatMap((score, id) => score === best ? [id] : []);
  const lowerScores = scores.filter((score) => score < best);
  const nextScore = lowerScores.length ? Math.max(...lowerScores) : null;
  const runners = scores.flatMap((score, id) => score === nextScore ? [id] : []);
  const model = buildTrainingView(players, board);
  assert.deepEqual({ players, board }, original, 'построение модели не меняет входную раздачу');
  assert.deepEqual(model.board, board);
  assert.deepEqual(model.winners, winners, 'названы все и только реальные победители');
  assert.equal(model.leaderId, winners[0]);
  assert.deepEqual(model.runnerUpIds, runners);
  assert.equal(model.runnerUpId, runners[0] ?? null);
  assert.equal(model.allTie, winners.length === players.length);
  assert.deepEqual(model.players.map((player) => player.id), players.map((_, id) => id));
  assert.deepEqual(model.players.map((player) => player.name), players.map((player) => player.name));

  const topComparison = compareHands(hands[winners[0]], hands[runners[0] ?? winners[1]]);
  assert.deepEqual(model.comparison, topComparison);
  if (runners.length) {
    assert.ok(model.reason.includes(players[runners[0]].name));
    assert.ok(model.reason.includes(topComparison.text));
  } else {
    assert.doesNotMatch(model.reason, /решает.*кикер|банк/i, 'в общей ничьей нет выдуманного преимущества');
  }

  model.players.forEach((player, id) => {
    assert.deepEqual(player.hole, players[id].hole);
    assert.equal(player.score, scores[id]);
    assert.equal(player.hand.score, scores[id]);
    assert.equal(player.won, winners.includes(id));
    assert.equal(player.status, winners.includes(id) ? winners.length > 1 ? 'Ничья' : 'Победа' : '');
    const selected = player.groups.flatMap((group) => group.cards);
    assert.equal(selected.length, 5);
    assert.equal(new Set(selected).size, 5);
    assert.ok(selected.every((card) => [...board, ...players[id].hole].includes(card)));
    assert.equal(evaluate(selected), scores[id], 'показанная пятёрка имеет настоящую максимальную силу');
    assert.deepEqual(sorted(selected), sorted(player.hand.five));
    const usedHole = selected.filter((card) => players[id].hole.includes(card));
    assert.equal(player.holeCount, usedHole.length);
    assert.deepEqual(sorted(player.hand.fromHand), sorted(usedHole));
    assert.match(player.contribution, new RegExp(`\\b${usedHole.length}\\b`));
    assert.match(player.contribution, /рук/);
    if (evaluate(board) === scores[id]) {
      assert.deepEqual(sorted(selected), sorted(board), 'при равенстве с бордом выбираются пять общих карт');
      assert.equal(player.holeCount, 0);
      assert.match(player.contribution, /целиком на столе/);
    }
    if (model.allTie) {
      assert.equal(player.comparedWithId, null);
      assert.deepEqual(player.decisiveCards, []);
      assert.equal(player.comparison.kind, 'tie');
    } else {
      const opponent = player.won ? runners[0] : winners[0];
      const comparison = player.won ? compareHands(hands[id], hands[opponent]) : compareHands(hands[opponent], hands[id]);
      assert.equal(player.comparedWithId, opponent);
      assert.deepEqual(player.comparison, comparison);
      assert.deepEqual(sorted(player.decisiveCards), sorted(player.won ? comparison.winnerCards : comparison.loserCards));
      assert.ok(player.reason.includes(players[opponent].name));
      assert.ok(player.reason.includes(comparison.text));
    }
  });
  return model;
}

function checkHTML(model, players, board) {
  const playerHTML = renderTrainingPlayers(model, cardHTML);
  const html = renderTrainingView(model, cardHTML);
  assert.ok(html.includes(playerHTML), 'оболочка использует тот же разбор всех игроков');
  assert.equal(elementText(html, 'tv-headline'), model.headline);
  assert.equal(elementText(html, 'tv-reason'), model.reason);
  const rows = rowsIn(html);
  assert.deepEqual(rows.map((row) => row.id), players.map((_, id) => id), 'места не переставляются по силе рук');
  assert.equal(cardsIn(html).length, 5 + players.length * 7, 'общие пять и по две + пять карт каждого игрока');
  assert.deepEqual(cardsIn(html.slice(0, html.indexOf('<details'))).map(({ card }) => card), board);

  rows.forEach((row, id) => {
    const player = model.players[id];
    assert.doesNotMatch(row.attributes, /\bopen(?:\s|=|$)/, 'подробности изначально закрыты');
    assert.ok((attr(row.attributes, 'class') || '').split(/\s+/).includes('tv-player'));
    assert.equal(elementText(row.summary, 'tv-name'), players[id].name);
    assert.equal(elementText(row.summary, 'tv-hand'), explainHand(players[id].hole, board).name);
    const summaryCards = cardsIn(row.summary);
    assert.deepEqual(summaryCards.map(({ card }) => card), players[id].hole, 'обе карманные карты открыты в summary');
    assert.ok(summaryCards.every(({ classes }) => !classes.includes('decisive') && !classes.includes('ace-low')));
    if (player.won) assert.equal(elementText(row.summary, 'tv-status'), model.winners.length > 1 ? 'Ничья' : 'Победа');
    else assert.doesNotMatch(row.summary, /class="tv-status"/);

    const bestCards = cardsIn(row.detail);
    assert.equal(bestCards.length, 5, 'скрытый разбор содержит ровно лучшие пять, без шестой карты');
    assert.equal(evaluate(bestCards.map(({ card }) => card)), evaluate([...board, ...players[id].hole]));
    assert.deepEqual(sorted(bestCards.map(({ card }) => card)), sorted(player.hand.five));
    assert.deepEqual(sorted(bestCards.filter(({ classes }) => classes.includes('mine')).map(({ card }) => card)),
      sorted(bestCards.map(({ card }) => card).filter((card) => players[id].hole.includes(card))));
    assert.deepEqual(sorted(bestCards.filter(({ classes }) => classes.includes('decisive')).map(({ card }) => card)), sorted(player.decisiveCards));
    const isWheel = [4, 8].includes(category(player.score)) && ranksOf(player.score)[0] === 3;
    assert.deepEqual(bestCards.filter(({ classes }) => classes.includes('ace-low')).map(({ card }) => card),
      isWheel ? bestCards.filter(({ card }) => rankOf(card) === 12).map(({ card }) => card) : []);
    assert.equal(elementText(row.detail, 'tv-source'), player.contribution);
    assert.equal(elementText(row.detail, 'tv-comparison'), player.reason);
    const guideButton = row.detail.match(/<button\b[^>]*class="tv-guide"[^>]*>/)?.[0];
    assert.ok(guideButton, 'из своей комбинации можно перейти к шпаргалке');
    assert.equal(decode(attr(guideButton, 'data-combo')), explainHand(players[id].hole, board).short);
    if (player.decisiveCards.length) assert.match(elementText(row.detail, 'tv-legend'), /Синяя метка/);
  });
  return { html, rows };
}

test('главная причина сравнивает победителя именно с сильнейшим проигравшим: третий кикер', () => {
  const { board, players } = fixture('Ah Ad Kc 7s 2d', ['9h 3c', 'Qh 4c', 'Qd Js', 'Jh 6c']);
  const model = checkModel(players, board);
  assert.deepEqual(model.winners, [2]);
  assert.equal(model.runnerUpId, 1);
  assert.ok(model.players[1].score > model.players[3].score && model.players[3].score > model.players[0].score);
  assert.deepEqual(ranksOf(model.players[2].score).slice(0, 4), [12, 11, 10, 9]);
  assert.deepEqual(ranksOf(model.players[1].score).slice(0, 4), [12, 11, 10, 5]);
  assert.equal(model.comparison.rankIndex, 3);
  assert.equal(model.comparison.role, 'kicker');
  assert.match(model.reason, /третий кикер.*валет.*семёрка/);
  assert.deepEqual(model.players[2].decisiveCards, parseCards('Js'));
  assert.deepEqual(model.players[1].decisiveCards, parseCards('7s'));
  assert.equal(model.players[0].comparison.rankIndex, 2, 'для более слабой руки решение действительно другое');
  checkHTML(model, players, board);
});

test('при двух одинаковых ближайших проигравших используется первый из них по месту', () => {
  const { board, players } = fixture('Ah Ad Kc 7s 2d', ['Qh 4c', 'Qd 5c', 'Qs Js', 'Jh 6c']);
  const model = checkModel(players, board);
  assert.deepEqual(model.runnerUpIds, [0, 1]);
  assert.equal(model.runnerUpId, 0);
  assert.ok(model.reason.includes('Анна'));
  checkHTML(model, players, board);
});

test('частичная ничья сохраняет обоих победителей и объясняет преимущество над сильнейшим проигравшим', () => {
  const { board, players } = fixture('As Kd Qh 7c 2s', ['9h 9d', 'Jh Tc', 'Ad Ac', 'Jc Td']);
  const model = checkModel(players, board);
  assert.deepEqual(model.winners, [1, 3]);
  assert.equal(model.runnerUpId, 2);
  assert.equal(model.allTie, false);
  assert.equal(category(model.players[2].score), 3);
  assert.equal(category(model.players[1].score), 4);
  assert.match(model.headline, /Ничья.*Борис.*Глеб/);
  assert.match(model.reason, /пятёрки победителей равны/);
  for (const id of [1, 3]) {
    assert.equal(model.players[id].comparedWithId, 2);
    assert.equal(model.players[id].decisiveCards.length, 5);
    assert.ok(model.players[id].decisiveCards.every((card) => [...board, ...players[id].hole].includes(card)));
  }
  checkHTML(model, players, board);
});

test('роял-флеш на столе даёт ничью всем шести, без кикера и синей метки', () => {
  const { board, players } = fixture('Ts Js Qs Ks As', ['2h 3d', '4c 5h', '6d 7c', '8h 9d', 'Th Jc', 'Qh Kd']);
  const model = checkModel(players, board);
  assert.deepEqual(model.winners, [0, 1, 2, 3, 4, 5]);
  assert.equal(model.runnerUpId, null);
  assert.equal(model.allTie, true);
  assert.match(model.headline, /Ничья у всех/);
  assert.match(model.reason, /пятёрка целиком на столе/);
  const { rows } = checkHTML(model, players, board);
  rows.forEach((row) => {
    assert.deepEqual(sorted(cardsIn(row.detail).map(({ card }) => card)), sorted(board));
    assert.ok(cardsIn(row.detail).every(({ classes }) => !classes.includes('mine') && !classes.includes('decisive')));
  });
});

test('равные стриты с разными карманными картами не объявляются общей пятёркой на столе', () => {
  const { board, players } = fixture('As Kd Qh 7c 2s', ['Jh Tc', 'Jc Td']);
  const model = checkModel(players, board);
  assert.equal(model.allTie, true);
  assert.equal(model.runnerUpId, null);
  assert.ok(model.players.every((player) => player.holeCount === 2));
  assert.match(model.reason, /равны по рангам/);
  assert.doesNotMatch(model.reason, /целиком на столе/);
  checkHTML(model, players, board);
});

test('равноценный карманный туз не заменяет общую карту при игре всей доски', () => {
  const { board, players } = fixture('As Kd Qh Jc Ts', ['Ac 2d', '9d 3c']);
  const model = checkModel(players, board);
  assert.deepEqual(model.players[0].hand.fromHand, []);
  assert.equal(model.players[0].holeCount, 0);
  assert.deepEqual(sorted(model.players[0].hand.five), sorted(board));
  checkHTML(model, players, board);
});

test('колесо показывается A–2–3–4–5: туз низкий, проигрыш шестёрке решает пятёрка', () => {
  const { board, players } = fixture('2s 3d 4h 9c Kd', ['As 5c', '5d 6h']);
  const model = checkModel(players, board);
  assert.deepEqual(model.winners, [1]);
  assert.equal(model.comparison.role, 'straight-high');
  assert.deepEqual(model.players[0].decisiveCards, parseCards('5c'));
  const { rows } = checkHTML(model, players, board);
  assert.deepEqual(cardsIn(rows[0].detail).map(({ card }) => rankOf(card)), [12, 0, 1, 2, 3]);
  assert.deepEqual(cardsIn(rows[0].detail).filter(({ classes }) => classes.includes('ace-low')).map(({ card }) => card), parseCards('As'));
  assert.match(elementText(rows[0].detail, 'tv-note'), /колесо.*единицу/);
});

test('у флешей решает третья карта, а не туз или одинаковая вторая', () => {
  const { board, players } = fixture('As Ks 8s 2d 3c', ['Qs 5s', 'Js 9s']);
  const model = checkModel(players, board);
  assert.deepEqual(model.winners, [0]);
  assert.deepEqual(ranksOf(model.players[0].score), [12, 11, 10, 6, 3]);
  assert.deepEqual(ranksOf(model.players[1].score), [12, 11, 9, 7, 6]);
  assert.equal(model.comparison.rankIndex, 2);
  assert.match(model.reason, /третья карта.*дама.*валет/);
  assert.deepEqual(model.players[0].decisiveCards, parseCards('Qs'));
  assert.deepEqual(model.players[1].decisiveCards, parseCards('Js'));
  checkHTML(model, players, board);
});

test('имена сохраняются и экранируются в заголовке, summary и причине сравнения', () => {
  const { board, players } = fixture('Ah Ad Kc 7s 2d', ['Qd Js', 'Qh 4c'], ['Иван <A&K>', 'Люба "Q"']);
  const model = checkModel(players, board);
  const { html } = checkHTML(model, players, board);
  assert.doesNotMatch(html, /Иван <A&K>/);
  assert.match(html, /Иван &lt;A&amp;K&gt;/);
  assert.match(html, /Люба &quot;Q&quot;/);
});

test('некорректная или неполная раздача не превращается в убедительный ложный результат', () => {
  const { board, players } = fixture('Ah Ad Kc 7s 2d', ['Qd Js', 'Qh 4c']);
  assert.throws(() => buildTrainingView(players, board.slice(0, 4)), RangeError);
  assert.throws(() => buildTrainingView(players.slice(0, 1), board), RangeError);
  assert.throws(() => buildTrainingView([{ name: 'A', hole: players[0].hole }, { name: 'B', hole: players[0].hole }], board), RangeError);
  assert.throws(() => buildTrainingView([{ name: 'A', hole: [52, 1] }, players[1]], board), RangeError);
  assert.throws(() => buildTrainingView([{ name: 'A', hole: [board[0], 1] }, players[1]], board), RangeError);
});

test('тема разных категорий сравнивает фулл-хаус с тройкой даже при 4 и 6 игроках', () => {
  for (const n of [2, 4, 6]) {
    const deal = generateTrainingDeal('different-categories', n, makeRng(20261212 + n));
    const players = deal.holes.map((hole, id) => ({ name: names[id], hole }));
    const scores = players.map((player) => evaluate([...deal.board, ...player.hole]));
    const strongest = Math.max(...scores);
    const runnerUp = Math.max(...scores.filter((score) => score < strongest));
    assert.equal(category(strongest), 6, 'победитель имеет фулл-хаус');
    assert.equal(category(runnerUp), 3, 'добавленные игроки не вытесняют учебную тройку более сильной категорией');
    const model = checkModel(players, deal.board);
    assert.equal(model.comparison.kind, 'category');
    assert.equal(model.players[model.runnerUpId].score, runnerUp);
  }
});

for (const [index, topic] of TRAINING_TOPICS.entries()) {
  test(`полный разбор темы «${topic.id}» работает для 2, 4 и 6 игроков`, () => {
    for (const n of [2, 4, 6]) {
      const deal = generateTrainingDeal(topic.id, n, makeRng(20261212 + index * 10 + n));
      const players = deal.holes.map((hole, id) => ({ name: names[id], hole }));
      const model = checkModel(players, deal.board);
      checkHTML(model, players, deal.board);
      if (topic.id === 'royal-flush') {
        assert.match(model.reason, /Роял-флеш сильнее стрит-флеша/);
        assert.doesNotMatch(model.reason, /у обоих роял/i);
      }
      if (['pair-first-kicker', 'pair-second-kicker', 'pair-third-kicker'].includes(topic.id)) {
        assert.equal(model.comparison.rankIndex, ['pair-first-kicker', 'pair-second-kicker', 'pair-third-kicker'].indexOf(topic.id) + 1);
      }
      if (topic.id === 'flush-fifth-card' || topic.id === 'high-card-fifth-card') {
        assert.equal(model.comparison.rankIndex, 4);
        assert.match(model.reason, /пятая карта/);
      }
    }
  });
}
