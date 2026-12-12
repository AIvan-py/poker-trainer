import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, parseCards, rankOf, RANKS, shuffledDeck } from '../js/cards.js';
import {
  category, comboCards, compareHands, evaluate, explainHand,
  handGroups, shortName, whyBeats,
} from '../js/evaluator.js';

const sorted = (cards) => [...cards].sort((a, b) => a - b);
const ranks = (cards) => cards.map(rankOf).sort((a, b) => b - a);
const rank = (name) => RANKS.indexOf(name);

// Отдельные пятёрки проверяют правила сравнения. Ниже есть и целые раздачи
// с одним общим бордом и неповторяющимися картами всех участников.
function hand(text) {
  const cards = parseCards(text);
  assert.equal(new Set(cards).size, cards.length, 'в примере не должно быть повторов карт');
  return explainHand(cards.slice(0, 2), cards.slice(2));
}

function assertRankDecision(example) {
  const w = hand(example.winner);
  const l = hand(example.loser);
  assert.equal(w.cat, example.cat);
  assert.equal(l.cat, example.cat);
  assert.ok(w.score > l.score, 'ожидаемый победитель действительно сильнее');
  const result = compareHands(w, l);
  assert.equal(result.kind, 'rank');
  assert.equal(result.role, example.role);
  assert.equal(result.rankIndex, example.index);
  assert.deepEqual(ranks(result.winnerCards), Array(example.count ?? 1).fill(rank(example.winRank)));
  assert.deepEqual(ranks(result.loserCards), Array(example.count ?? 1).fill(rank(example.loseRank)));
  for (const [cards, five] of [[result.winnerCards, w.five], [result.loserCards, l.five]]) {
    assert.equal(new Set(cards).size, cards.length);
    assert.ok(cards.every((c) => five.includes(c)), 'решающие карты входят в выбранную лучшую пятёрку');
  }
  assert.ok(result.text.length > 0);
  assert.doesNotMatch(result.text, /undefined|NaN/);
  assert.equal(whyBeats(w, l), result.text);
  return result;
}

test('стрит требует пяти последовательных рангов: без пропусков и перехода через туза', () => {
  for (const text of [
    'As Td 9c 8h 7s', // A-10-9-8-7: между тузом и десяткой нет K, Q и J.
    'Ks Td 9c 8h 7s', // K-10-9-8-7: нет Q и J.
    'Qs Kh Ad 2c 3s', // Q-K-A-2-3: туз не соединяет верх и низ.
    'As 6d 7c 8h 9s', // A-6-7-8-9: туз не заменяет 5 или 10.
    'As 2d 3c 4h 6s',
  ]) assert.equal(category(evaluate(parseCards(text))), 0, text);

  for (const run of ['A2345', '23456', '34567', '45678', '56789', '6789T', '789TJ', '89TJQ', '9TJQK', 'TJQKA']) {
    const text = [...run].map((r, i) => r + 'shdcs'[i]).join(' ');
    assert.equal(category(evaluate(parseCards(text))), 4, text);
  }
  assert.equal(shortName(evaluate(parseCards('Ts Js Qs Ks As'))), 'Роял-флеш');
  assert.equal(hand('As 2s 3s 4s 5s').name, 'Стрит-флеш до пятёрки');
  assert.equal(category(evaluate(parseCards('As Ts 9s 8s 7s'))), 5, 'одна масть не устраняет пропуски в последовательности');
  const extraAce = hand('As Td 9h 8c 7s 6d 2h');
  assert.equal(extraAce.name, 'Стрит до десятки');
  assert.deepEqual(ranks(extraAce.five), [8, 7, 6, 5, 4], 'лишний туз не участвует в готовом стрите');
});

test('стрит до шестёрки побеждает колесо; у колеса решающая верхняя карта — пятёрка', () => {
  assertRankDecision({
    winner: '2s 3h 4d 5c 6s', loser: 'As 2h 3d 4c 5s',
    cat: 4, role: 'straight-high', index: 0, winRank: '6', loseRank: '5',
  });
  const groups = handGroups(parseCards('As 2h'), parseCards('3d 4c 5s'));
  assert.deepEqual(groups[0].cards.map(rankOf), [12, 0, 1, 2, 3]);
  assert.match(groups[0].note, /туз/iu);
});

const rankExamples = [
  { title: 'пара: сначала сравнивается ранг пары', winner: 'As Ad 9c 7h 4s', loser: 'Ks Kd Qc 7s 4h', cat: 1, role: 'pair', index: 0, winRank: 'A', loseRank: 'K', count: 2 },
  { title: 'пара: первый кикер', winner: 'As Ad Kc 8h 4s', loser: 'Ah Ac Qd 8s 4h', cat: 1, role: 'kicker', index: 1, winRank: 'K', loseRank: 'Q' },
  { title: 'пара: второй кикер при равном первом', winner: 'As Ad Kc Qh 4s', loser: 'Ah Ac Kd Js 4h', cat: 1, role: 'kicker', index: 2, winRank: 'Q', loseRank: 'J' },
  { title: 'пара: третий кикер при двух равных старших', winner: 'As Ad Kc Qh 9s', loser: 'Ah Ac Kd Qs 8h', cat: 1, role: 'kicker', index: 3, winRank: '9', loseRank: '8' },
  { title: 'тройка: сначала сравнивается ранг тройки', winner: 'As Ad Ac 9h 7s', loser: 'Ks Kd Kc Qh Js', cat: 3, role: 'trips', index: 0, winRank: 'A', loseRank: 'K', count: 3 },
  { title: 'тройка: первый кикер', winner: 'Qs Qd Qc Ah 7s', loser: 'Qh Qc Qd Ks 7h', cat: 3, role: 'kicker', index: 1, winRank: 'A', loseRank: 'K' },
  { title: 'тройка: второй кикер при равном первом', winner: 'Qs Qd Qc Ah Js', loser: 'Qh Qc Qd As Th', cat: 3, role: 'kicker', index: 2, winRank: 'J', loseRank: 'T' },
  { title: 'две пары: старшая пара важнее младшей', winner: 'As Ad 3c 3h Ks', loser: 'Kh Kc Qs Qd Ah', cat: 2, role: 'higher-pair', index: 0, winRank: 'A', loseRank: 'K', count: 2 },
  { title: 'две пары: младшая пара при равной старшей', winner: 'As Ad Qc Qh 3s', loser: 'Ah Ac Js Jd Kh', cat: 2, role: 'lower-pair', index: 1, winRank: 'Q', loseRank: 'J', count: 2 },
  { title: 'две пары: кикер при равных обеих парах', winner: 'As Ad Qc Qh Ks', loser: 'Ah Ac Qs Qd Jh', cat: 2, role: 'kicker', index: 2, winRank: 'K', loseRank: 'J' },
  { title: 'каре: ранг каре важнее кикера', winner: 'As Ad Ac Ah 2s', loser: 'Ks Kd Kc Kh As', cat: 7, role: 'quads', index: 0, winRank: 'A', loseRank: 'K', count: 4 },
  { title: 'каре: кикер при равном каре', winner: 'Qs Qd Qc Qh Ks', loser: 'Qs Qd Qc Qh Js', cat: 7, role: 'kicker', index: 1, winRank: 'K', loseRank: 'J' },
  { title: 'фулл-хаус: тройка важнее пары', winner: 'As Ad Ac 2h 2s', loser: 'Ks Kd Kc Qh Qs', cat: 6, role: 'trips', index: 0, winRank: 'A', loseRank: 'K', count: 3 },
  { title: 'фулл-хаус: пара при одинаковой тройке', winner: 'As Ad Ac Kh Ks', loser: 'Ah Ac Ad Qh Qs', cat: 6, role: 'pair', index: 1, winRank: 'K', loseRank: 'Q', count: 2 },
];

for (const example of rankExamples) {
  test(example.title, () => assertRankDecision(example));
}

const highWinner = ['A', 'K', 'Q', '9', '7'];
const highLosers = [
  ['K', 'Q', 'J', '9', '7'],
  ['A', 'Q', 'J', '9', '7'],
  ['A', 'K', 'J', '9', '7'],
  ['A', 'K', 'Q', '8', '7'],
  ['A', 'K', 'Q', '9', '6'],
];
const ordinals = [/первая/iu, /вторая/iu, /третья/iu, /четв[её]ртая/iu, /пятая/iu];
const cardsWithSuits = (rs, suits) => rs.map((r, i) => r + suits[i]).join(' ');

for (const [name, cat, role, winSuits, loseSuits] of [
  ['флеш', 5, 'flush-card', 'sssss', 'hhhhh'],
  ['старшая карта', 0, 'high-card', 'shdcs', 'hdcsh'],
]) {
  for (let i = 0; i < 5; i++) {
    test(`${name}: решает карта №${i + 1}, предыдущие ранги одинаковы`, () => {
      const result = assertRankDecision({
        winner: cardsWithSuits(highWinner, winSuits),
        loser: cardsWithSuits(highLosers[i], loseSuits),
        cat, role, index: i, winRank: highWinner[i], loseRank: highLosers[i][i],
      });
      assert.match(result.text, ordinals[i], 'пояснение называет позицию отличающейся карты');
    });
  }
}

test('разные категории: решает сама комбинация, а не случайный кикер', () => {
  const w = hand('2s 2h As Kd Qc');
  const l = hand('Ah Ks Qd Jc 9s');
  const result = compareHands(w, l);
  assert.ok(w.score > l.score);
  assert.equal(result.kind, 'category');
  assert.equal(result.role, 'category');
  assert.equal(result.rankIndex, null);
  assert.deepEqual(sorted(result.winnerCards), sorted(parseCards('2s 2h')));
  assert.deepEqual(result.loserCards, parseCards('Ah'));
  assert.match(result.text, /пара/iu);
  assert.equal(whyBeats(w, l), result.text);
});

test('роял-флеш против обычного стрит-флеша: текст не приписывает обоим роял', () => {
  const result = assertRankDecision({
    winner: 'Ts Js Qs Ks As', loser: '9h Th Jh Qh Kh',
    cat: 8, role: 'straight-high', index: 0, winRank: 'A', loseRank: 'K',
  });
  assert.match(result.text, /роял/iu);
  assert.match(result.text, /стрит/iu);
  assert.doesNotMatch(result.text, /у обоих роял/iu);
});

test('две тройки дают ровно 3 + 2 карты фулл-хауса, без шестой подсвеченной карты', () => {
  const hole = parseCards('As Ah');
  const board = parseCards('Ad Ks Kh Kd 2c');
  const ex = explainHand(hole, board);
  const combo = comboCards(hole.concat(board));
  const groups = handGroups(hole, board);
  assert.equal(ex.cat, 6);
  assert.equal(combo.length, 5);
  assert.deepEqual(ranks(combo), [12, 12, 12, 11, 11]);
  assert.equal(ex.combo.size, 5);
  assert.deepEqual(sorted(ex.combo), sorted(ex.five));
  assert.deepEqual(groups.map((g) => g.cards.length), [3, 2]);
  assert.deepEqual(groups[0].cards.map(rankOf), [12, 12, 12]);
  assert.deepEqual(groups[1].cards.map(rankOf), [11, 11]);
  assert.deepEqual(sorted(groups.flatMap((g) => g.cards)), sorted(ex.five));
});

test('три пары: играют две старшие пары и одна карта третьей пары как кикер', () => {
  const hole = parseCards('As Ah');
  const board = parseCards('Ks Kh Qs Qh 2c');
  const ex = explainHand(hole, board);
  const groups = handGroups(hole, board);
  assert.equal(ex.cat, 2);
  assert.deepEqual(ranks(ex.five), [12, 12, 11, 11, 10]);
  assert.deepEqual(ranks([...ex.combo]), [12, 12, 11, 11]);
  assert.deepEqual(groups.map((g) => g.cards.length), [2, 2, 1]);
  assert.equal(rankOf(groups[2].cards[0]), 10);
  assert.deepEqual(sorted(groups.flatMap((g) => g.cards)), sorted(ex.five));
});

test('если лучшие пять уже на столе, равноценная карманная карта не считается необходимой', () => {
  for (const [boardText, holeText] of [
    ['As Kd Qh Jc 9s', '8c 2d'],
    ['As Ad Kc Kh Qs', 'Qh 2d'],
    ['As Ad Ac Kh Ks', 'Kd 2c'],
    ['Ts Jd Qc Kh As', 'Ah 2d'],
    ['9s 9h 9d 9c As', 'Ah 2d'],
  ]) {
    const board = parseCards(boardText);
    const hole = parseCards(holeText);
    const ex = explainHand(hole, board);
    assert.equal(ex.playsBoard, true, `${boardText} / ${holeText}`);
    assert.deepEqual(sorted(ex.five), sorted(board));
    assert.deepEqual(ex.fromHand, []);
    assert.ok([...ex.combo].every((c) => board.includes(c)));
    assert.deepEqual(sorted(handGroups(hole, board).flatMap((g) => g.cards)), sorted(board));
  }
});

test('карманная карта, реально усиливающая общий флеш, остаётся в лучшей пятёрке', () => {
  const ex = explainHand(parseCards('As Kd'), parseCards('2s 4s 6s 8s Ts'));
  assert.equal(ex.playsBoard, false);
  assert.deepEqual(ex.fromHand, parseCards('As'));
  assert.deepEqual(sorted(ex.five), sorted(parseCards('As Ts 8s 6s 4s')));
});

test('одинаковые ранги при разных мастях дают ничью без решающих карт', () => {
  const w = hand('As Jd 9c 7h 4s');
  const l = hand('Ah Jc 9d 7s 4h');
  const result = compareHands(w, l);
  assert.equal(w.score, l.score);
  assert.equal(result.kind, 'tie');
  assert.equal(result.role, null);
  assert.equal(result.rankIndex, null);
  assert.deepEqual(result.winnerCards, []);
  assert.deepEqual(result.loserCards, []);
  assert.match(result.text, /равн|делит|ничья/iu);
});

function table(boardText, holeTexts) {
  const board = parseCards(boardText);
  const holes = holeTexts.map(parseCards);
  const cards = [...board, ...holes.flat()];
  assert.equal(new Set(cards).size, cards.length, 'вся раздача использует разные физические карты');
  const scores = holes.map((hole) => evaluate(hole.concat(board)));
  const best = Math.max(...scores);
  const winners = scores.flatMap((score, i) => score === best ? [i] : []);
  return { board, holes, winners, explanations: holes.map((hole) => explainHand(hole, board)) };
}

test('в одной раздаче оба обладателя одинакового стрита побеждают третьего игрока', () => {
  const deal = table('As Kd Qh 7c 2s', ['Jc Td', 'Jh Tc', '9h 9d']);
  assert.deepEqual(deal.winners, [0, 1]);
  assert.equal(compareHands(deal.explanations[0], deal.explanations[1]).kind, 'tie');
  assert.equal(compareHands(deal.explanations[0], deal.explanations[2]).kind, 'category');
});

test('роял-флеш на общем борде: победители — все шесть участников', () => {
  const deal = table('Ts Js Qs Ks As', ['2h 3d', '4c 5h', '6d 7c', '8h 9d', 'Th Jc', 'Qh Kd']);
  assert.deepEqual(deal.winners, [0, 1, 2, 3, 4, 5]);
  for (const ex of deal.explanations) {
    assert.equal(ex.playsBoard, true);
    assert.deepEqual(ex.fromHand, []);
    assert.deepEqual(sorted(ex.five), sorted(deal.board));
    assert.equal(compareHands(deal.explanations[0], ex).kind, 'tie');
  }
});

test('шестая и седьмая карты не разрывают равенство общей лучшей пятёрки', () => {
  const deal = table('As Ad Kc Qh Js', ['2c 3d', '4c 5d', '6c 7d']);
  assert.deepEqual(deal.winners, [0, 1, 2]);
  for (const ex of deal.explanations) assert.equal(ex.playsBoard, true);
});

test('объяснение, подсветка и группы согласованы на 200 воспроизводимых раздачах', () => {
  const rng = makeRng(20261212);
  for (let i = 0; i < 200; i++) {
    const cards = shuffledDeck(rng).slice(0, 7);
    const hole = cards.slice(0, 2);
    const board = cards.slice(2);
    const ex = explainHand(hole, board);
    const grouped = handGroups(hole, board).flatMap((g) => g.cards);
    assert.equal(ex.five.length, 5);
    assert.equal(new Set(ex.five).size, 5);
    assert.ok(ex.five.every((c) => cards.includes(c)));
    assert.equal(evaluate(ex.five), evaluate(cards));
    assert.ok([...ex.combo].every((c) => ex.five.includes(c)));
    assert.deepEqual(sorted(grouped), sorted(ex.five));
    assert.deepEqual(sorted(ex.fromHand), sorted(ex.five.filter((c) => hole.includes(c))));
    assert.equal(ex.playsBoard, evaluate(board) === ex.score);
    if (ex.playsBoard) assert.deepEqual(sorted(ex.five), sorted(board));
  }
});
