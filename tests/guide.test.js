import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCards, rankOf, RANKS, suitOf } from '../js/cards.js';
import { category, compareHands, evaluate, explainHand, ranksOf, shortName } from '../js/evaluator.js';
import { COMBINATIONS, DRAWS, GUIDE_SOURCES } from '../js/guide.js';

const sorted = (values) => [...values].sort((a, b) => a - b);
const rankList = (cards) => cards.map(rankOf).sort((a, b) => b - a);
const expectedRanks = (text) => text.split(' ').map((r) => RANKS.indexOf(r)).sort((a, b) => b - a);
const examples = COMBINATIONS.flatMap((entry) => entry.examples);

function nonempty(text, label) {
  assert.equal(typeof text, 'string', label);
  assert.ok(text.trim().length > 0, label);
}

function cards(text, count, label) {
  nonempty(text, label);
  for (const token of text.trim().split(/\s+/)) assert.match(token, /^[2-9TJQKA][shdc]$/, label);
  const parsed = parseCards(text);
  if (count !== null) assert.equal(parsed.length, count, label);
  assert.equal(new Set(parsed).size, parsed.length, `${label}: повтор одной физической карты`);
  return parsed;
}

function example(id) {
  const result = examples.find((entry) => entry.id === id);
  assert.ok(result, `нет учебного примера ${id}`);
  return result;
}

function deal(id) {
  const item = example(id);
  const board = cards(item.board, 5, `${id}: борд`);
  const holes = item.players.map((player) => cards(player.hole, 2, `${id}: ${player.name}`));
  const all = [...board, ...holes.flat()];
  assert.equal(new Set(all).size, all.length, `${id}: разные игроки не могут держать одну карту`);
  return { item, board, holes, hands: holes.map((hole) => explainHand(hole, board)) };
}

function draw(id) {
  const item = DRAWS.find((entry) => entry.id === id);
  assert.ok(item, `нет примера дро ${id}`);
  return { item, hole: parseCards(item.hole), board: parseCards(item.board), all: parseCards(`${item.hole} ${item.board}`) };
}

test('шпаргалка содержит десять комбинаций в порядке силы и настоящие примеры холдема', () => {
  const expected = [
    ['royal-flush', 'Роял-флеш', 8], ['straight-flush', 'Стрит-флеш', 8],
    ['four-of-a-kind', 'Каре', 7], ['full-house', 'Фулл-хаус', 6],
    ['flush', 'Флеш', 5], ['straight', 'Стрит', 4], ['three-of-a-kind', 'Тройка', 3],
    ['two-pair', 'Две пары', 2], ['one-pair', 'Пара', 1], ['high-card', 'Старшая карта', 0],
  ];
  assert.deepEqual(COMBINATIONS.map((entry) => [entry.id, entry.name]), expected.map(([id, name]) => [id, name]));
  for (let i = 0; i < expected.length; i++) {
    const entry = COMBINATIONS[i];
    const main = cards(entry.cards, 5, entry.id);
    assert.equal(category(evaluate(main)), expected[i][2], entry.id);
    nonempty(entry.rule, `${entry.id}: правило`);
    nonempty(entry.compare, `${entry.id}: сравнение`);
    assert.ok(entry.examples.some((ex) => ex.board && ex.players?.some((p) =>
      category(evaluate(parseCards(`${p.hole} ${ex.board}`))) === expected[i][2])), `${entry.id}: нужен пример с бордом и карманными картами`);
  }
  assert.equal(ranksOf(evaluate(parseCards(COMBINATIONS[0].cards)))[0], 12);
  assert.ok(ranksOf(evaluate(parseCards(COMBINATIONS[1].cards)))[0] < 12);
});

test('все учебные руки законны, а заявленные категории и победители совпадают с картами', () => {
  assert.equal(new Set(examples.map((ex) => ex.id)).size, examples.length, 'ID примеров уникальны');
  for (const ex of examples) {
    nonempty(ex.title, ex.id);
    nonempty(ex.explanation, ex.id);
    if (ex.cards) {
      assert.equal(category(evaluate(cards(ex.cards, 5, ex.id))), ex.expectedCategory, ex.id);
      continue;
    }
    const d = deal(ex.id);
    assert.ok(d.holes.length >= 1 && d.holes.length <= 6, ex.id);
    for (const player of ex.players) nonempty(player.name, ex.id);
    assert.deepEqual(d.hands.map((h) => h.cat), ex.expectedCategories, ex.id);
    for (const h of d.hands) {
      assert.equal(h.five.length, 5, ex.id);
      assert.equal(evaluate(h.five), h.score, ex.id);
      assert.ok([...h.combo].every((c) => h.five.includes(c)), ex.id);
    }
    if (ex.expectedWinners !== undefined) {
      const best = Math.max(...d.hands.map((h) => h.score));
      const winners = d.hands.flatMap((h, i) => h.score === best ? [i] : []);
      assert.deepEqual(winners, ex.expectedWinners, ex.id);
    }
  }
});

test('две тройки и три пары в справочнике действительно выбирают правильные пять карт', () => {
  const full = deal('two-trips').hands[0];
  assert.deepEqual(rankList(full.five), expectedRanks('9 9 9 5 5'));
  assert.equal(full.combo.size, 5);
  const twoPair = deal('three-pairs').hands[0];
  assert.deepEqual(rankList(twoPair.five), expectedRanks('A A K K Q'));
  assert.deepEqual(rankList([...twoPair.combo]), expectedRanks('A A K K'));
});

test('из шести или семи карт одной масти в примерах берутся только пять старших', () => {
  for (const [id, count] of [['six-suited-cards', 6], ['seven-suited-cards', 7]]) {
    const d = deal(id);
    assert.equal([...d.holes[0], ...d.board].filter((c) => suitOf(c) === 1).length, count);
    assert.deepEqual(rankList(d.hands[0].five), expectedRanks('A K J 8 5'));
    assert.equal(d.hands[0].combo.size, 5);
    assert.ok(!d.hands[0].five.includes(parseCards('3h')[0]));
    assert.ok(!d.hands[0].five.includes(parseCards('2h')[0]));
  }
});

test('каре на борде: кикер может решить исход, а общий туз даёт ничью', () => {
  const contested = deal('board-quads-kicker');
  const result = compareHands(contested.hands[0], contested.hands[1]);
  assert.equal(result.role, 'kicker');
  assert.deepEqual(rankList(result.winnerCards), expectedRanks('A'));
  assert.deepEqual(rankList(result.loserCards), expectedRanks('K'));
  for (const h of deal('board-quads-tie').hands) assert.equal(h.playsBoard, true);
});

test('примеры общего стрита и флеша различают улучшение и игру только общими картами', () => {
  const straight = deal('board-straight-improved');
  assert.equal(straight.hands[0].playsBoard, false);
  assert.equal(straight.hands[1].playsBoard, true);
  assert.deepEqual(straight.hands[0].fromHand, parseCards('Ts'));
  assert.equal(compareHands(...straight.hands).role, 'straight-high');
  const flush = deal('board-flush-improved');
  assert.ok(flush.hands.every((h) => !h.playsBoard));
  assert.deepEqual(flush.hands[0].fromHand, parseCards('Kh'));
  assert.deepEqual(flush.hands[1].fromHand, parseCards('Qh'));
  assert.equal(compareHands(...flush.hands).rankIndex, 1);
  for (const h of deal('board-straight-tie').hands) {
    assert.equal(h.playsBoard, true);
    assert.deepEqual(h.fromHand, []);
  }
});

test('общий роял-флеш и лишние шестая/седьмая карты в примерах действительно дают ничью', () => {
  for (const id of ['royal-on-board', 'ignored-sixth-seventh']) {
    const d = deal(id);
    assert.equal(compareHands(...d.hands).kind, 'tie');
    for (const h of d.hands) {
      assert.equal(h.playsBoard, true);
      assert.deepEqual(sorted(h.five), sorted(d.board));
      assert.deepEqual(h.fromHand, []);
    }
  }
  const extraAce = deal('extra-ace-ignored');
  assert.deepEqual(extraAce.hands[0].fromHand, []);
  assert.deepEqual(rankList(extraAce.hands[0].five), expectedRanks('T 9 8 7 6'));
});

test('сет и трипс в справочнике собираются разными способами и равны по силе', () => {
  const set = deal('set');
  const trips = deal('trips');
  assert.deepEqual(set.holes[0].map(rankOf), [6, 6]);
  assert.equal(set.board.filter((c) => rankOf(c) === 6).length, 1);
  assert.equal(trips.holes[0].filter((c) => rankOf(c) === 6).length, 1);
  assert.equal(trips.board.filter((c) => rankOf(c) === 6).length, 2);
  assert.equal(set.hands[0].score, trips.hands[0].score);
  assert.deepEqual(rankList(set.hands[0].five), expectedRanks('8 8 8 K J'));
});

test('контрастные примеры стрита не принимают пропуски или обычный флеш за стрит-флеш', () => {
  for (const id of ['not-straight-ace-ten', 'not-straight-king-ten', 'not-straight-wrap', 'not-straight-short-deck']) {
    assert.equal(category(evaluate(parseCards(example(id).cards))), 0, id);
  }
  assert.equal(category(evaluate(parseCards(example('flush-not-straight-flush').cards))), 5);
  const wheel = evaluate(parseCards(example('wheel').cards));
  const broadway = evaluate(parseCards(example('broadway').cards));
  assert.equal(ranksOf(wheel)[0], 3);
  assert.equal(ranksOf(broadway)[0], 12);
  assert.ok(broadway > wheel);
  const wheelFlush = evaluate(parseCards(example('wheel-straight-flush').cards));
  assert.equal(shortName(wheelFlush), 'Стрит-флеш');
  assert.equal(ranksOf(wheelFlush)[0], 3);
});

test('учебные сравнения действительно доходят до указанной части одинаковых комбинаций', () => {
  for (const [id, role, rankIndex] of [
    ['full-house-trips', 'trips', 0], ['full-house-pair', 'pair', 1],
    ['two-pair-lower-pair', 'lower-pair', 1], ['two-pair-kicker', 'kicker', 2],
    ['pair-third-kicker', 'kicker', 3], ['flush-third-card', 'flush-card', 2],
    ['high-card-third-card', 'high-card', 2],
  ]) {
    const comparison = compareHands(...deal(id).hands);
    assert.equal(comparison.role, role, id);
    assert.equal(comparison.rankIndex, rankIndex, id);
  }
  const royal = deal('royal-vs-straight-flush');
  assert.equal(royal.hands[0].short, 'Роял-флеш');
  assert.equal(royal.hands[1].short, 'Стрит-флеш');
  assert.ok(royal.hands[0].score > royal.hands[1].score);
});

// Независимые проверки дро: перечисляем все ещё не виденные физические карты.
// Здесь определяем наличие последовательности/масти прямо по картам,
// а не выводим ауты из категории лучшей руки (флеш может скрывать готовый стрит).
function hasStraight(all) {
  const values = new Set(all.map((c) => rankOf(c) + 2));
  if (values.has(14)) values.add(1);
  for (let first = 1; first <= 10; first++) {
    if (Array.from({ length: 5 }, (_, i) => first + i).every((r) => values.has(r))) return true;
  }
  return false;
}

function hasFlush(all) {
  return [0, 1, 2, 3].some((s) => all.filter((c) => suitOf(c) === s).length >= 5);
}

const remaining = (all) => Array.from({ length: 52 }, (_, i) => i).filter((c) => !all.includes(c));
const completions = (all, predicate) => remaining(all).filter((c) => predicate([...all, c]));
const completionRanks = (outs) => sorted(new Set(outs.map((c) => rankOf(c) + 2)));

test('шесть видов дро показаны на правильных улицах, все продолжения легальны и завершаются как заявлено', () => {
  assert.deepEqual(DRAWS.map((entry) => entry.id), ['flush-draw', 'open-ended', 'gutshot', 'double-gutshot', 'backdoor', 'combo-draw']);
  for (const item of DRAWS) {
    nonempty(item.name, item.id);
    nonempty(item.rule, item.id);
    nonempty(item.completionHint, item.id);
    assert.ok(['Флоп', 'Тёрн'].includes(item.street), item.id);
    const hole = cards(item.hole, 2, item.id);
    const board = cards(item.board, item.street === 'Флоп' ? 3 : 4, item.id);
    const all = [...hole, ...board];
    assert.equal(new Set(all).size, all.length, item.id);
    assert.ok(item.continuations.length > 0, item.id);
    for (const continuation of item.continuations) {
      const added = cards(continuation.cards, null, item.id);
      assert.ok(added.length >= 1 && added.length <= 5 - board.length, item.id);
      const final = [...all, ...added];
      assert.ok(final.length <= 7, item.id);
      assert.equal(new Set(final).size, final.length, item.id);
      nonempty(continuation.text, item.id);
      assert.equal(category(evaluate(final)), continuation.expectedCategory, `${item.id}: ${continuation.cards}`);
    }
  }
});

test('флеш-дро ещё не является флешем: подходят ровно девять оставшихся червей', () => {
  const { all } = draw('flush-draw');
  assert.equal(hasFlush(all), false);
  const outs = completions(all, hasFlush);
  assert.equal(outs.length, 9);
  assert.ok(outs.every((c) => suitOf(c) === 1));
});

for (const [id, wantedRanks, count] of [
  ['open-ended', [5, 10], 8], ['gutshot', [6], 4], ['double-gutshot', [8, 12], 8],
]) {
  test(`${id}: полный перебор оставшихся карт подтверждает обещанные ранги завершения`, () => {
    const { all } = draw(id);
    assert.equal(hasStraight(all), false);
    const outs = completions(all, hasStraight);
    assert.deepEqual(completionRanks(outs), wantedRanks);
    assert.equal(outs.length, count);
  });
}

test('бэкдорный флеш требует двух будущих карт: ни одна одиночная карта его не закрывает', () => {
  const { all, item } = draw('backdoor');
  assert.equal(item.street, 'Флоп');
  assert.equal(hasFlush(all), false);
  assert.deepEqual(completions(all, hasFlush), []);
  const available = remaining(all);
  let completedPairs = 0;
  for (let i = 0; i < available.length; i++) {
    for (let j = i + 1; j < available.length; j++) {
      if (hasFlush([...all, available[i], available[j]])) {
        completedPairs++;
        assert.equal(suitOf(available[i]), 1);
        assert.equal(suitOf(available[j]), 1);
      }
    }
  }
  assert.equal(completedPairs, 45, 'из десяти оставшихся червей можно выбрать 45 разных пар');
  for (const continuation of item.continuations) {
    const added = parseCards(continuation.cards);
    assert.equal(added.length, 2);
    assert.equal(hasFlush([...all, added[0]]), false);
    assert.equal(hasFlush([...all, ...added]), true);
  }
});

test('комбинированное дро не считает совпадающие ауты дважды и не обещает стрит-флеш', () => {
  const { all } = draw('combo-draw');
  assert.equal(hasStraight(all), false);
  assert.equal(hasFlush(all), false);
  const straightOuts = completions(all, hasStraight);
  const flushOuts = completions(all, hasFlush);
  assert.deepEqual(completionRanks(straightOuts), [5, 10]);
  assert.equal(straightOuts.length, 8);
  assert.equal(flushOuts.length, 9);
  const shared = straightOuts.filter((c) => flushOuts.includes(c));
  assert.deepEqual(sorted(shared), sorted(parseCards('5h Th')));
  assert.equal(new Set([...straightOuts, ...flushOuts]).size, 15);
  for (const c of shared) {
    assert.equal(hasStraight([...all, c]), true);
    assert.equal(hasFlush([...all, c]), true);
    assert.equal(category(evaluate([...all, c])), 5, 'стрит и флеш собраны разными пятёрками, стрит-флеша нет');
  }
});

test('источники справочника имеют подписи и рабочий формат HTTPS-ссылок', () => {
  assert.ok(GUIDE_SOURCES.length > 0);
  for (const source of GUIDE_SOURCES) {
    nonempty(source.label, 'подпись источника');
    assert.equal(new URL(source.url).protocol, 'https:');
  }
});
