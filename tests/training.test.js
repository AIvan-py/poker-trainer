import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, rankOf, RANKS, suitOf } from '../js/cards.js';
import { category, evaluate, explainHand, ranksOf, shortName } from '../js/evaluator.js';
import { COMBINATIONS } from '../js/guide.js';
import {
  TRAINING_TOPICS, createTrainingState, generateTrainingDeal,
  getTrainingProgress, nextTrainingDeal,
} from '../js/training.js';

// Ожидания заданы по учебному смыслу тем, независимо от production validator
// и от expectation в каталоге. Числа — реальные категории оценщика 0..8.
const EXPECTED_CATEGORIES = {
  'royal-flush': [8, 8], 'straight-flush': [8, 5], 'four-of-a-kind': [7, 7],
  'full-house': [6, 6], flush: [5, 5], straight: [4, 4],
  'three-of-a-kind': [3, 3], 'two-pair': [2, 2], 'one-pair': [1, 1], 'high-card': [0, 0],
  wheel: [4, 1], broadway: [4, 1],
  'not-straight-ace-ten': [0], 'not-straight-king-ten': [0],
  'not-straight-wrap': [0], 'not-straight-short-deck': [0],
  'flush-not-straight-flush': [5], 'wheel-straight-flush': [8],
  'royal-on-board': [8, 8], 'two-trips': [6], 'three-pairs': [2],
  'six-suited-cards': [5], 'seven-suited-cards': [5],
  'board-straight-improved': [4, 4], 'board-straight-tie': [4, 4],
  'board-flush-improved': [5, 5], 'board-quads-tie': [7, 7],
  'ignored-sixth-seventh': [1, 1], set: [3], trips: [3],
  'different-categories': [6, 3], 'two-pair-lower-pair': [2, 2],
  'two-pair-kicker': [2, 2], 'pair-first-kicker': [1, 1],
  'pair-second-kicker': [1, 1], 'pair-third-kicker': [1, 1],
  'trips-first-kicker': [3, 3], 'trips-second-kicker': [3, 3],
  'full-house-pair': [6, 6], 'flush-fifth-card': [5, 5],
  'high-card-fifth-card': [0, 0], 'split-two-winners': [2, 2],
  'zero-hole-cards': [4, 4], 'one-hole-card': [4, 0], 'two-hole-cards': [1, 0],
  'flush-third-card': [5, 5], 'high-card-third-card': [0, 0],
};

const RANK_DIFFERENCES = {
  'royal-flush': 0, 'four-of-a-kind': 1, 'full-house': 0, flush: 0, straight: 0,
  'three-of-a-kind': 0, 'two-pair': 0, 'one-pair': 0, 'high-card': 0,
  'board-straight-improved': 0, 'board-flush-improved': 1,
  'two-pair-lower-pair': 1, 'two-pair-kicker': 2,
  'pair-first-kicker': 1, 'pair-second-kicker': 2, 'pair-third-kicker': 3,
  'trips-first-kicker': 1, 'trips-second-kicker': 2, 'full-house-pair': 1,
  'flush-third-card': 2, 'flush-fifth-card': 4,
  'high-card-third-card': 2, 'high-card-fifth-card': 4,
};

const BOARD_CATEGORIES = {
  'royal-on-board': 8, 'board-straight-tie': 4, 'board-quads-tie': 7,
  'ignored-sixth-seventh': 1, 'zero-hole-cards': 4,
};
const ALL_WIN = new Set(Object.keys(BOARD_CATEGORIES));
const IDS = TRAINING_TOPICS.map((topic) => topic.id);
const sorted = (values) => [...values].sort((a, b) => a - b);
const sortedIds = (values) => [...values].sort();
const rankList = (cards) => cards.map(rankOf).sort((a, b) => b - a);
const wantedRanks = (text) => text.split(' ').map((r) => RANKS.indexOf(r)).sort((a, b) => b - a);

function rankGroups(cards) {
  const groups = new Map();
  for (const card of cards) {
    const r = rankOf(card);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(card);
  }
  return groups;
}

function hasStraight(cards) {
  const values = new Set(cards.map((c) => rankOf(c) + 2));
  if (values.has(14)) values.add(1);
  return Array.from({ length: 10 }, (_, i) => i + 1)
    .some((first) => Array.from({ length: 5 }, (_, i) => first + i).every((r) => values.has(r)));
}

function assertFeature(id, deal, focus) {
  const hole = deal.holes[deal.focusPlayers[0]];
  const all = [...hole, ...deal.board];
  const first = focus[0], second = focus[1];
  const boardScore = evaluate(deal.board);
  const end = ranksOf(first.score)[0];

  if (Object.hasOwn(BOARD_CATEGORIES, id)) {
    assert.equal(category(boardScore), BOARD_CATEGORIES[id]);
    assert.ok(deal.scores.every((score) => score === boardScore), 'вся лучшая пятёрка общая для каждого игрока');
    assert.equal(first.playsBoard, true);
    assert.deepEqual(first.fromHand, []);
  }

  if (id === 'royal-flush' || id === 'royal-on-board') assert.equal(end, 12);
  if (id === 'royal-flush') assert.ok(ranksOf(second.score)[0] < 12);
  if (id === 'straight-flush') assert.ok(end > 3 && end < 12, 'обычный стрит-флеш отличается от колеса и рояла');
  if (id === 'wheel' || id === 'wheel-straight-flush') {
    assert.equal(end, 3);
    assert.deepEqual(rankList(first.five), wantedRanks('A 5 4 3 2'));
  }
  if (id === 'broadway') assert.deepEqual(rankList(first.five), wantedRanks('A K Q J T'));
  if (id === 'straight') {
    assert.equal(end, 4, 'первый стрит заканчивается шестёркой');
    assert.equal(ranksOf(second.score)[0], 3, 'второй стрит — колесо');
  }

  const gapExamples = {
    'not-straight-ace-ten': 'A T 9 8 7', 'not-straight-king-ten': 'K T 9 8 7',
    'not-straight-wrap': 'Q K A 2 3', 'not-straight-short-deck': 'A 6 7 8 9',
  };
  if (gapExamples[id]) {
    const available = new Set(all.map(rankOf));
    assert.ok(wantedRanks(gapExamples[id]).every((r) => available.has(r)), 'сохранилась именно заявленная последовательность с пропуском');
    assert.equal(hasStraight(all), false, 'две дополнительные карты не должны случайно завершить стрит');
  }
  if (id === 'flush-not-straight-flush') {
    assert.deepEqual(rankList(first.five), wantedRanks('A T 9 8 7'));
    assert.equal(new Set(first.five.map(suitOf)).size, 1);
    assert.equal(hasStraight(first.five), false);
  }

  if (id === 'two-trips') {
    const triples = [...rankGroups(all)].filter(([, group]) => group.length === 3).map(([r]) => r).sort((a, b) => b - a);
    assert.equal(triples.length, 2);
    assert.deepEqual(rankList(first.five), [triples[0], triples[0], triples[0], triples[1], triples[1]]);
    assert.equal(first.combo.size, 5);
  }
  if (id === 'three-pairs') {
    const pairs = [...rankGroups(all)].filter(([, group]) => group.length === 2).map(([r]) => r).sort((a, b) => b - a);
    assert.equal(pairs.length, 3);
    const kicker = Math.max(...all.map(rankOf).filter((r) => r !== pairs[0] && r !== pairs[1]));
    assert.deepEqual(rankList(first.five), [pairs[0], pairs[0], pairs[1], pairs[1], kicker].sort((a, b) => b - a));
    assert.deepEqual(rankList([...first.combo]), [pairs[0], pairs[0], pairs[1], pairs[1]]);
    assert.ok(kicker > pairs[2], 'одиночная карта здесь сильнее третьей пары как кикер');
  }
  if (id === 'six-suited-cards' || id === 'seven-suited-cards') {
    const suitGroups = [0, 1, 2, 3].map((s) => all.filter((c) => suitOf(c) === s)).sort((a, b) => b.length - a.length);
    assert.equal(suitGroups[0].length, id === 'six-suited-cards' ? 6 : 7);
    const topFive = suitGroups[0].slice().sort((a, b) => rankOf(b) - rankOf(a)).slice(0, 5);
    assert.deepEqual(sorted(first.five), sorted(topFive));
  }

  if (id === 'four-of-a-kind') {
    assert.equal(category(boardScore), 7);
    assert.equal([...rankGroups(deal.board).values()].filter((g) => g.length === 4).length, 1);
    assert.ok(first.score > boardScore);
  }
  if (id === 'board-straight-improved') {
    assert.equal(category(boardScore), 4);
    assert.ok(first.score > boardScore);
    assert.equal(second.score, boardScore);
    assert.equal(first.fromHand.length, 1);
    assert.equal(second.playsBoard, true);
  }
  if (id === 'board-straight-tie') {
    const boardRanks = new Set(deal.board.map(rankOf));
    assert.ok(hole.some((c) => boardRanks.has(rankOf(c))), 'есть равноценная карманная замена общей карты');
  }
  if (id === 'board-flush-improved') {
    assert.equal(category(boardScore), 5);
    assert.ok(first.score > boardScore && second.score > boardScore);
    assert.equal(first.fromHand.length, 1);
    assert.equal(second.fromHand.length, 1);
  }
  if (id === 'ignored-sixth-seventh') {
    const otherHole = deal.holes[deal.focusPlayers[1]];
    assert.ok(Math.max(...hole.map(rankOf)) > Math.max(...otherHole.map(rankOf)), 'лишние карты различаются, но ничью не разрывают');
  }
  if (id === 'set' || id === 'trips') {
    const trip = [...rankGroups(all)].find(([, group]) => group.length === 3)[0];
    const inHole = hole.filter((c) => rankOf(c) === trip).length;
    const onBoard = deal.board.filter((c) => rankOf(c) === trip).length;
    assert.deepEqual([inHole, onBoard], id === 'set' ? [2, 1] : [1, 2]);
  }
  if (id === 'zero-hole-cards') {
    assert.equal(end, 8, 'общий стрит 6–7–8–9–10');
    assert.ok(hole.some((c) => rankOf(c) === 12), 'лишний туз остался в карманной руке');
    assert.ok(!first.five.some((c) => rankOf(c) === 12));
  }
  if (id === 'one-hole-card') assert.equal(first.fromHand.length, 1);
  if (id === 'two-hole-cards') {
    assert.equal(first.fromHand.length, 2);
    assert.equal(rankOf(hole[0]), rankOf(hole[1]));
  }
}

function assertDeal(id, n, deal) {
  assert.equal(deal.topicId, id, 'тема не подменяется при генерации');
  assert.equal(deal.board.length, 5);
  assert.equal(deal.holes.length, n);
  assert.ok(deal.holes.every((hole) => hole.length === 2));
  const cards = [...deal.board, ...deal.holes.flat()];
  assert.ok(cards.every((c) => Number.isInteger(c) && c >= 0 && c < 52));
  assert.equal(new Set(cards).size, 5 + 2 * n, 'никакая физическая карта не повторяется');
  const actualScores = deal.holes.map((hole) => evaluate([...hole, ...deal.board]));
  assert.deepEqual(deal.scores, actualScores);
  const maximum = Math.max(...actualScores);
  const actualWinners = actualScores.flatMap((score, i) => score === maximum ? [i] : []);
  assert.deepEqual(sorted(deal.winners), actualWinners, 'возвращены все победители, а не только первый');
  assert.equal(new Set(deal.winners).size, deal.winners.length);
  assert.equal(deal.focusPlayers.length, EXPECTED_CATEGORIES[id].length);
  assert.equal(new Set(deal.focusPlayers).size, deal.focusPlayers.length);
  assert.ok(deal.focusPlayers.every((i) => Number.isInteger(i) && i >= 0 && i < n));
  const focus = deal.focusPlayers.map((i) => explainHand(deal.holes[i], deal.board));
  assert.deepEqual(focus.map((hand) => hand.cat), EXPECTED_CATEGORIES[id]);

  const wantedWinners = ALL_WIN.has(id) ? Array.from({ length: n }, (_, i) => i)
    : id === 'split-two-winners' ? deal.focusPlayers : [deal.focusPlayers[0]];
  assert.deepEqual(actualWinners, sorted(wantedWinners), 'добавленные игроки не меняют учебный исход');
  if (Object.hasOwn(RANK_DIFFERENCES, id)) {
    const at = RANK_DIFFERENCES[id];
    const a = ranksOf(focus[0].score), b = ranksOf(focus[1].score);
    assert.deepEqual(a.slice(0, at), b.slice(0, at), 'все более важные части сравнения равны');
    assert.ok(a[at] > b[at], 'решает именно указанная часть, а не более младшая карта');
    assert.ok(focus[0].score > focus[1].score);
  }
  if (ALL_WIN.has(id) || id === 'split-two-winners') assert.equal(focus[0].score, focus[1].score);
  if (id === 'different-categories' || id === 'straight-flush') assert.ok(focus[0].cat > focus[1].cat);
  assertFeature(id, deal, focus);
  const topic = TRAINING_TOPICS.find((entry) => entry.id === id);
  assert.equal(deal.guideId, topic.guideId);
  assert.equal(deal.title, topic.title);
  assert.ok(typeof deal.description === 'string' && deal.description.length > 0);
  assert.ok(typeof deal.variantId === 'string' && deal.variantId.length > 0);
  assert.equal(typeof deal.usedFallback, 'boolean');
  assert.ok(Number.isInteger(deal.attempts) && deal.attempts >= 0 && deal.attempts <= 4);
}

test('каталог содержит все согласованные учебные темы и действительные разделы шпаргалки', () => {
  assert.deepEqual(sortedIds(IDS), sortedIds(Object.keys(EXPECTED_CATEGORIES)));
  assert.equal(new Set(IDS).size, IDS.length);
  const guideIds = new Set(COMBINATIONS.map((entry) => entry.id));
  for (const topic of TRAINING_TOPICS) {
    assert.ok(topic.title.length > 0);
    assert.ok(guideIds.has(topic.guideId), topic.id);
  }
});

for (const id of Object.keys(EXPECTED_CATEGORIES)) {
  test(`учебная тема ${id}: реальные карты для 2, 4 и 6 участников`, () => {
    for (const n of [2, 4, 6]) {
      for (const seed of [1, 42, 20261212]) {
        const deal = generateTrainingDeal(id, n, makeRng(seed));
        assertDeal(id, n, deal);
        assert.equal(deal.usedFallback, false, `${id}, ${n} игроков, seed ${seed}: обычная генерация должна работать`);
      }
    }
  });
}

test('для каждой темы и размера стола есть законный запасной сценарий без обращения к RNG', () => {
  let calls = 0;
  const forbidden = () => { calls++; throw new Error('maxAttempts = 0 не должен вызывать RNG'); };
  for (const id of IDS) {
    for (const n of [2, 4, 6]) {
      const deal = generateTrainingDeal(id, n, forbidden, { maxAttempts: 0 });
      assertDeal(id, n, deal);
      assert.equal(deal.usedFallback, true);
      assert.equal(deal.fallbackReason, 'max-attempts');
      assert.equal(deal.attempts, 0);
    }
  }
  assert.equal(calls, 0);
});

test('плохой RNG и завышенный лимит не вызывают бесконечный поиск или подмену темы', () => {
  for (const bad of [() => NaN, () => Infinity, () => -0.1, () => 1, () => { throw new Error('offline'); }]) {
    for (const id of ['royal-flush', 'not-straight-wrap', 'split-two-winners']) {
      let calls = 0;
      const counted = () => { calls++; return bad(); };
      const deal = generateTrainingDeal(id, 6, counted, { maxAttempts: 100 });
      assertDeal(id, 6, deal);
      assert.equal(deal.usedFallback, true);
      assert.equal(deal.fallbackReason, 'invalid-rng');
      assert.ok(calls <= 4 && deal.attempts <= 4);
    }
  }
  const result = nextTrainingDeal(4, createTrainingState(), () => NaN);
  assertDeal(result.deal.topicId, 4, result.deal);
  assert.equal(result.state.totalSeen, 1);
});

test('допустимый постоянный RNG тоже заканчивает генерацию без поиска случайных совпадений', () => {
  for (const id of IDS) {
    let calls = 0;
    const rng = () => {
      if (++calls > 512) throw new Error('превышен разумный предел вызовов RNG');
      return 0;
    };
    const deal = generateTrainingDeal(id, 6, rng);
    assertDeal(id, 6, deal);
    assert.equal(deal.usedFallback, false);
    assert.ok(calls <= 512);
  }
});

test('неизвестную тему и неподдерживаемый размер стола нельзя молча заменить другими', () => {
  assert.throws(() => generateTrainingDeal('missing-topic', 4, makeRng(1)), RangeError);
  for (const n of [0, 1, 3, 5, 7, NaN, '4']) {
    assert.throws(() => generateTrainingDeal('royal-flush', n, makeRng(1)), RangeError);
    assert.throws(() => nextTrainingDeal(n, createTrainingState(), makeRng(1)), RangeError);
  }
});

test('seed воспроизводит раздачу, а разные seeds меняют карты, ранги и место победителя', () => {
  for (const n of [2, 4, 6]) {
    const winners = new Set(), physicalDeals = new Set(), winningRanks = new Set();
    for (let seed = 100; seed < 132; seed++) {
      const deal = generateTrainingDeal('two-trips', n, makeRng(seed));
      assertDeal('two-trips', n, deal);
      assert.deepEqual(deal, generateTrainingDeal('two-trips', n, makeRng(seed)));
      winners.add(deal.winners[0]);
      physicalDeals.add(sorted([...deal.board, ...deal.holes.flat()]).join(','));
      winningRanks.add(ranksOf(deal.scores[deal.winners[0]])[0]);
    }
    assert.deepEqual(sorted(winners), Array.from({ length: n }, (_, i) => i), 'победителем может быть любое место');
    assert.ok(physicalDeals.size > 1, 'разнообразие не ограничивается перестановкой тех же карт');
    assert.ok(winningRanks.size > 1, 'в подходящей теме меняются и ранги, а не только масти');
  }
});

test('два полных учебных круга покрывают весь каталог без повторов внутри круга', () => {
  let state = createTrainingState();
  const rng = makeRng(314159);
  const names = new Set();
  assert.deepEqual(getTrainingProgress(state), { seen: 0, total: IDS.length, cycle: 1, totalSeen: 0 });
  for (let cycle = 1; cycle <= 2; cycle++) {
    const seen = new Set();
    for (let i = 0; i < IDS.length; i++) {
      const before = structuredClone(state);
      const result = nextTrainingDeal(4, state, rng);
      assert.deepEqual(state, before, 'входной снимок прогресса не мутирует');
      state = result.state;
      assertDeal(result.deal.topicId, 4, result.deal);
      assert.ok(!seen.has(result.deal.topicId), 'тема в пределах круга показывается один раз');
      seen.add(result.deal.topicId);
      for (const score of result.deal.scores) names.add(shortName(score));
      assert.deepEqual(getTrainingProgress(state), {
        seen: i + 1, total: IDS.length, cycle, totalSeen: (cycle - 1) * IDS.length + i + 1,
      });
    }
    assert.deepEqual(sortedIds(seen), sortedIds(IDS));
  }
  assert.deepEqual(sortedIds(names), sortedIds(COMBINATIONS.map((entry) => entry.name)), 'в цикле видны все десять привычных названий');
});

test('сохранённая очередь восстанавливается без сброса темы, счётчика или порядка', () => {
  let state = createTrainingState();
  const rng = makeRng(271828);
  for (let i = 0; i < 7; i++) state = nextTrainingDeal(6, state, rng).state;
  const restored = createTrainingState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored, state);
  const before = structuredClone(state);
  const a = nextTrainingDeal(6, state, makeRng(900));
  const b = nextTrainingDeal(6, restored, makeRng(900));
  assert.deepEqual(a, b);
  assert.deepEqual(state, before);
  assert.equal(a.deal.topicId, before.queue[0]);
  assert.equal(a.state.totalSeen, 8);
});

test('повреждённые или устаревшие данные не создают неизвестные темы, дубли или отрицательный прогресс', () => {
  const empty = createTrainingState();
  for (const saved of [null, [], 5, 'broken', {}, { version: 0 }, { version: 2, totalSeen: 999 }]) {
    assert.deepEqual(createTrainingState(saved), empty);
  }
  const damaged = {
    version: 1, cycle: Infinity, totalSeen: -8,
    seen: [IDS[0], IDS[0], IDS[1], 'removed-topic', 5],
    queue: ['removed-topic', IDS[2], IDS[0], IDS[2]], lastTopicId: 'removed-topic',
  };
  const original = structuredClone(damaged);
  let restored = createTrainingState(damaged);
  assert.deepEqual(damaged, original);
  assert.deepEqual(restored.seen, [IDS[0], IDS[1]]);
  assert.equal(restored.queue[0], IDS[2], 'сохраняется порядок известных оставшихся тем');
  assert.deepEqual(sortedIds([...restored.seen, ...restored.queue]), sortedIds(IDS));
  assert.equal(restored.cycle, 1);
  assert.equal(restored.totalSeen, 2);
  assert.ok(restored.seen.includes(restored.lastTopicId));
  const pending = new Set(restored.queue);
  const rng = makeRng(1234);
  while (pending.size) {
    const result = nextTrainingDeal(2, restored, rng);
    assert.ok(pending.delete(result.deal.topicId));
    restored = result.state;
  }
  assert.equal(getTrainingProgress(restored).seen, IDS.length);
  const wrongTypes = createTrainingState({ version: 1, seen: 'all', queue: {}, cycle: -1, totalSeen: NaN });
  const first = nextTrainingDeal(2, wrongTypes, makeRng(1));
  assertDeal(first.deal.topicId, 2, first.deal);
  assert.equal(first.state.totalSeen, 1);
});

test('на границе кругов последняя тема не появляется сразу ещё раз и не исчезает из нового круга', () => {
  const completed = {
    version: 1, cycle: 1, seen: IDS.slice(), queue: [], totalSeen: IDS.length, lastTopicId: IDS[0],
  };
  const preview = nextTrainingDeal(4, completed, () => 0);
  assert.notEqual(preview.deal.topicId, completed.lastTopicId);
  // Тот же RNG с последней темой, равной найденному первому кандидату,
  // заставляет обработать столкновение, если оно не было в первой проверке.
  const collision = { ...completed, lastTopicId: preview.deal.topicId };
  const result = nextTrainingDeal(4, collision, () => 0);
  assert.notEqual(result.deal.topicId, collision.lastTopicId);
  assert.equal(result.state.cycle, 2);
  assert.deepEqual(sortedIds([...result.state.seen, ...result.state.queue]), sortedIds(IDS));
  assert.equal(result.state.totalSeen, IDS.length + 1);
});

test('прогресс считает просмотры, не переносит старые правильные ответы и не растёт при чтении счётчика', () => {
  const legacy = createTrainingState({ tq: 99, tr: 98, good: 50, hands: 100 });
  assert.equal(getTrainingProgress(legacy).totalSeen, 0);
  const result = nextTrainingDeal(4, legacy, makeRng(42));
  const before = structuredClone(result.state);
  assert.deepEqual(getTrainingProgress(result.state), { seen: 1, total: IDS.length, cycle: 1, totalSeen: 1 });
  assert.deepEqual(getTrainingProgress(result.state), getTrainingProgress(result.state));
  assert.deepEqual(result.state, before);
  for (const key of ['correct', 'answers', 'tr', 'tq', 'good', 'bad']) assert.ok(!Object.hasOwn(result.state, key));
});
