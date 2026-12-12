import { parseCards } from './cards.js';
import { evaluate, category, ranksOf, explainHand, compareHands } from './evaluator.js';
import { TOPIC_DEFINITIONS } from './training-topics.js?v=20261212-phase3';

const MAX_ATTEMPTS = 4;
const DEFAULT_ATTEMPTS = 3;
const STATE_VERSION = 1;
const DEFINITIONS = new Map(TOPIC_DEFINITIONS.map((topic) => [topic.id, topic]));

/** Публичный каталог без внутренних карточных шаблонов. */
export const TRAINING_TOPICS = TOPIC_DEFINITIONS.map(({ id, title, guideId, description, expectation }) => ({
  id, title, guideId, description, expectation: structuredClone(expectation),
}));
const TOPIC_IDS = TRAINING_TOPICS.map((topic) => topic.id);
const KNOWN_IDS = new Set(TOPIC_IDS);

function assertPlayerCount(n) {
  if (![2, 4, 6].includes(n)) throw new RangeError('Тренировка поддерживает 2, 4 или 6 игроков');
}

class InvalidRandomError extends Error {}

function randomUnit(rng) {
  let value;
  try { value = rng(); } catch { throw new InvalidRandomError('Недоступен источник случайных чисел'); }
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new InvalidRandomError('Ожидалось число от 0 включительно до 1 не включительно');
  return value;
}

function shuffled(values, rng) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(randomUnit(rng) * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const sorted = (values) => values.slice().sort((a, b) => a - b);
const rankCounts = (cards) => cards.reduce((counts, c) => { counts[c >> 2]++; return counts; }, Array(13).fill(0));
const largestSuitCount = (cards) => Math.max(...cards.reduce((counts, c) => { counts[c & 3]++; return counts; }, [0, 0, 0, 0]));

function hasFeature(feature, deal, hands) {
  if (!feature) return true;
  const first = deal.focusPlayers[0], second = deal.focusPlayers[1];
  const hand = hands[first], other = hands[second];
  const all = deal.holes[first].concat(deal.board);
  const counts = rankCounts(all), ranks = ranksOf(hand.score);
  const boardScore = evaluate(deal.board), boardCategory = category(boardScore);
  const hasRanks = (wanted) => wanted.every((rank) => counts[rank] > 0);
  const playsBoard = () => hands.every((entry) => entry.playsBoard);
  switch (feature) {
    case 'royal': return hand.cat === 8 && ranks[0] === 12;
    case 'ordinary-straight-flush': return hand.cat === 8 && ranks[0] !== 12 && ranks[0] !== 3;
    case 'straight-versus-wheel': return hand.cat === 4 && other.cat === 4 && ranks[0] > 3 && ranksOf(other.score)[0] === 3;
    case 'wheel': return hand.cat === 4 && ranks[0] === 3;
    case 'broadway': return hand.cat === 4 && ranks[0] === 12;
    case 'wheel-straight-flush': return hand.cat === 8 && ranks[0] === 3;
    case 'not-straight-ace-ten': return hand.cat === 0 && hasRanks([12, 8, 7, 6, 5]);
    case 'not-straight-king-ten': return hand.cat === 0 && hasRanks([11, 8, 7, 6, 5]);
    case 'not-straight-wrap': return hand.cat === 0 && hasRanks([10, 11, 12, 0, 1]);
    case 'not-straight-short-deck': return hand.cat === 0 && hasRanks([12, 4, 5, 6, 7]);
    case 'flush-not-straight-flush': return hand.cat === 5 && same(ranks, [12, 8, 7, 6, 5]);
    case 'royal-on-board': return boardCategory === 8 && ranksOf(boardScore)[0] === 12 && playsBoard();
    case 'two-trips': return hand.cat === 6 && counts.filter((count) => count === 3).length === 2 && hand.combo.size === 5;
    case 'three-pairs': {
      const pairs = counts.flatMap((count, rank) => count === 2 ? [rank] : []);
      const single = counts.findIndex((count) => count === 1);
      return hand.cat === 2 && pairs.length === 3 && ranks[2] === single && ranks[2] > Math.min(...pairs);
    }
    case 'six-suited-cards': return hand.cat === 5 && largestSuitCount(all) === 6;
    case 'seven-suited-cards': return hand.cat === 5 && largestSuitCount(all) === 7;
    case 'board-straight-improved': return boardCategory === 4 && hand.cat === 4 && hand.score > boardScore && other.playsBoard;
    case 'board-straight-tie': return boardCategory === 4 && playsBoard();
    case 'board-flush-improved': return boardCategory === 5 && hand.cat === 5 && hand.score > boardScore && other.score > boardScore;
    case 'board-quads-kicker': return boardCategory === 7 && hand.cat === 7 && hand.score > boardScore;
    case 'board-quads-tie': return boardCategory === 7 && playsBoard();
    case 'ignored-sixth-seventh': return boardCategory === 1 && playsBoard();
    case 'set': return hand.cat === 3 && rankCounts(deal.holes[first])[ranks[0]] === 2 && rankCounts(deal.board)[ranks[0]] === 1;
    case 'trips': return hand.cat === 3 && rankCounts(deal.holes[first])[ranks[0]] === 1 && rankCounts(deal.board)[ranks[0]] === 2;
    case 'extra-ace-ignored': return hand.cat === 4 && ranks[0] === 8 && hand.playsBoard && hasRanks([12, 8, 7, 6, 5, 4, 0]);
    default: return false;
  }
}

/** Проверяется каждая раздача, включая неизменённый запасной шаблон. */
function validDeal(topic, deal, n) {
  if (deal.topicId !== topic.id || deal.board.length !== 5 || deal.holes.length !== n || deal.holes.some((hole) => hole.length !== 2)) return false;
  const cards = deal.board.concat(...deal.holes);
  if (cards.some((c) => !Number.isInteger(c) || c < 0 || c >= 52) || new Set(cards).size !== cards.length) return false;
  const expected = topic.expectation;
  const focus = deal.focusPlayers;
  if (focus.length !== expected.categories.length || new Set(focus).size !== focus.length || focus.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) return false;
  const hands = deal.holes.map((hole) => explainHand(hole, deal.board));
  const scores = hands.map((hand) => hand.score), top = Math.max(...scores);
  const winners = scores.flatMap((score, i) => score === top ? [i] : []);
  if (!same(scores, deal.scores) || !same(winners, deal.winners)) return false;
  if (!expected.categories.every((cat, i) => hands[focus[i]].cat === cat)) return false;
  const expectedWinners = expected.winnerMode === 'all' ? deal.holes.map((_, i) => i)
    : expected.winnerMode === 'two' ? focus.slice(0, 2) : [focus[0]];
  if (!same(winners, sorted(expectedWinners))) return false;
  if (expected.compare) {
    const winner = hands[focus[0]], loser = hands[focus[1]];
    if (winner.score < loser.score) return false;
    const comparison = compareHands(winner, loser);
    if (['kind', 'role', 'rankIndex'].some((key) => comparison[key] !== expected.compare[key])) return false;
  }
  if (expected.holeCards !== undefined && hands[focus[0]].fromHand.length !== expected.holeCards) return false;
  return hasFeature(expected.feature, deal, hands);
}

function buildDeal(topic, template, n, rng = null) {
  const choose = (items) => items[Math.floor(randomUnit(rng) * items.length)];
  const shift = rng ? choose(template.rankShifts) : 0;
  const suits = rng ? shuffled([0, 1, 2, 3], rng) : [0, 1, 2, 3];
  const transform = (cards) => cards.map((c) => ((c >> 2) + shift) * 4 + suits[c & 3]);
  const arrange = (cards) => rng ? shuffled(cards, rng) : cards;
  const board = arrange(transform(parseCards(template.board)));
  const originalHoles = template.holes.slice(0, n).map((text) => arrange(transform(parseCards(text))));
  const order = rng ? shuffled(originalHoles.map((_, i) => i), rng) : originalHoles.map((_, i) => i);
  const holes = order.map((i) => originalHoles[i]);
  const focusPlayers = topic.expectation.categories.map((_, i) => order.indexOf(i));
  const scores = holes.map((hole) => evaluate(hole.concat(board))), top = Math.max(...scores);
  return {
    board, holes, scores,
    winners: scores.flatMap((score, i) => score === top ? [i] : []),
    topicId: topic.id, title: topic.title, description: topic.description, guideId: topic.guideId,
    focusPlayers,
    variantId: `${template.id}:shift${shift}`,
  };
}

/**
 * Сначала задана тема, затем преобразуется её совместимый шаблон на n мест.
 * maxAttempts=0 сразу возвращает проверенный шаблон той же темы, не вызывая rng.
 */
export function generateTrainingDeal(topicId, n, rng = Math.random, options = {}) {
  assertPlayerCount(n);
  const topic = DEFINITIONS.get(topicId);
  if (!topic) throw new RangeError(`Неизвестная учебная тема: ${topicId}`);
  const requested = options?.maxAttempts;
  const limit = Number.isFinite(requested) ? Math.max(0, Math.min(MAX_ATTEMPTS, Math.floor(requested))) : DEFAULT_ATTEMPTS;
  let attempts = 0, fallbackReason = 'max-attempts';
  for (; attempts < limit;) {
    attempts++;
    try {
      const template = topic.templates[Math.floor(randomUnit(rng) * topic.templates.length)];
      const deal = buildDeal(topic, template, n, rng);
      if (validDeal(topic, deal, n)) return { ...deal, usedFallback: false, fallbackReason: null, attempts };
    } catch (error) {
      if (!(error instanceof InvalidRandomError)) throw error;
      fallbackReason = 'invalid-rng';
      break;
    }
  }
  const deal = buildDeal(topic, topic.templates[0], n);
  if (!validDeal(topic, deal, n)) throw new Error(`Повреждён запасной шаблон темы: ${topic.id}`);
  return { ...deal, usedFallback: true, fallbackReason, attempts };
}

function freshState() {
  return { version: STATE_VERSION, cycle: 1, queue: [], seen: [], totalSeen: 0, lastTopicId: null };
}

function knownUnique(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter((id) => typeof id === 'string' && KNOWN_IDS.has(id)))];
}

/** Восстановление только данных просмотров: никаких оценок правильности ответа. */
export function createTrainingState(saved = null) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.version !== STATE_VERSION) return freshState();
  const seen = knownUnique(saved.seen), seenSet = new Set(seen);
  const queue = knownUnique(saved.queue).filter((id) => !seenSet.has(id));
  // Сохранённая очередь может не знать новые темы каталога или быть неполной.
  if (queue.length) {
    const queued = new Set(queue);
    queue.push(...TOPIC_IDS.filter((id) => !seenSet.has(id) && !queued.has(id)));
  }
  const cycle = Number.isSafeInteger(saved.cycle) && saved.cycle > 0 ? saved.cycle : 1;
  const totalSeen = Math.max(seen.length, Number.isSafeInteger(saved.totalSeen) && saved.totalSeen >= 0 ? saved.totalSeen : 0);
  const lastTopicId = seenSet.has(saved.lastTopicId) ? saved.lastTopicId : seen.at(-1) ?? null;
  return { version: STATE_VERSION, cycle, queue, seen, totalSeen, lastTopicId };
}

/** Возвращает новый снимок прогресса; вызывающая сторона сохраняет его после показа разбора. */
export function nextTrainingDeal(n, state, rng = Math.random) {
  assertPlayerCount(n);
  const next = createTrainingState(state);
  if (!next.queue.length) {
    if (next.seen.length === TOPIC_IDS.length) {
      next.cycle = Math.min(Number.MAX_SAFE_INTEGER, next.cycle + 1);
      next.seen = [];
    }
    const seen = new Set(next.seen), remaining = TOPIC_IDS.filter((id) => !seen.has(id));
    try { next.queue = shuffled(remaining, rng); }
    catch (error) {
      if (!(error instanceof InvalidRandomError)) throw error;
      next.queue = remaining;
    }
  }
  // На границе кругов не показываем одну и ту же тему два раза подряд.
  if (next.queue.length > 1 && next.queue[0] === next.lastTopicId) {
    [next.queue[0], next.queue[1]] = [next.queue[1], next.queue[0]];
  }
  const topicId = next.queue.shift();
  const deal = generateTrainingDeal(topicId, n, rng);
  next.seen.push(topicId);
  next.totalSeen = Math.min(Number.MAX_SAFE_INTEGER, next.totalSeen + 1);
  next.lastTopicId = topicId;
  return { deal, state: next };
}

export function getTrainingProgress(state) {
  const clean = createTrainingState(state);
  return { seen: clean.seen.length, total: TOPIC_IDS.length, cycle: clean.cycle, totalSeen: clean.totalSeen };
}
