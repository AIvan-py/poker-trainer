import { rankOf, prettyCard } from './cards.js';
import { explainHand, handGroups, compareHands, ranksOf } from './evaluator.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const cardList = (cards) => cards.map(prettyCard).join(' ');
const safeColor = (color) => typeof color === 'string' && /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(color) ? color : '#ebe7db';

function contribution(hand) {
  if (hand.playsBoard) return 'Из руки — 0 карт: лучшая пятёрка целиком на столе. Карманные карты её не улучшают.';
  const count = hand.fromHand.length;
  const parts = [];
  if (hand.cat === 0) {
    const high = hand.fromHand.filter((c) => rankOf(c) === rankOf(hand.five[0]));
    const rest = hand.fromHand.filter((c) => !high.includes(c));
    if (high.length) parts.push(`старшая карта ${cardList(high)}`);
    if (rest.length) parts.push(`${rest.length === 1 ? 'дополнительная карта' : 'дополнительные карты'} ${cardList(rest)}`);
  } else {
    const combo = hand.fromHand.filter((c) => hand.combo.has(c));
    const kickers = hand.fromHand.filter((c) => !hand.combo.has(c));
    if (combo.length) parts.push(`${combo.length === 1 ? 'карта комбинации' : 'карты комбинации'} ${cardList(combo)}`);
    if (kickers.length) parts.push(`${kickers.length === 1 ? 'кикер' : 'кикеры'} ${cardList(kickers)}`);
  }
  return `Из руки в показанной пятёрке ${count} ${count === 1 ? 'карта' : 'карты'}: ${parts.join('; ')}.`;
}

function assertDeal(players, board) {
  if (!Array.isArray(players) || players.length < 2 || !Array.isArray(board) || board.length !== 5) {
    throw new RangeError('Для просмотра нужны не менее двух игроков и пять общих карт');
  }
  if (players.some((player) => !player || !Array.isArray(player.hole) || player.hole.length !== 2)) {
    throw new RangeError('У каждого игрока должны быть две карманные карты');
  }
  const all = board.concat(...players.map((player) => player.hole));
  if (all.some((c) => !Number.isInteger(c) || c < 0 || c >= 52) || new Set(all).size !== all.length) {
    throw new RangeError('Карты раздачи должны быть допустимыми и не повторяться');
  }
}

/** Чистая модель готовой раздачи. Порядок игроков совпадает с входным массивом. */
export function buildTrainingView(players, board) {
  assertDeal(players, board);
  const shownBoard = board.slice();
  const rows = players.map((player, id) => {
    const hole = player.hole.slice();
    const hand = explainHand(hole, shownBoard);
    const groups = handGroups(hole, shownBoard);
    return {
      id,
      name: typeof player.name === 'string' && player.name.trim() ? player.name : `Игрок ${id + 1}`,
      hole, color: safeColor(player.color), f: player.f === true,
      score: hand.score, hand, groups,
      contribution: contribution(hand), holeCount: hand.fromHand.length,
      note: [...new Set(groups.map((group) => group.note).filter(Boolean))].join('. '),
    };
  });
  const best = Math.max(...rows.map((player) => player.score));
  const winners = rows.filter((player) => player.score === best).map((player) => player.id);
  const leaderId = winners[0];
  const losers = rows.filter((player) => player.score < best);
  const runnerUpScore = losers.length ? Math.max(...losers.map((player) => player.score)) : null;
  const runnerUpIds = losers.filter((player) => player.score === runnerUpScore).map((player) => player.id);
  const runnerUpId = runnerUpIds[0] ?? null;
  const allTie = winners.length === rows.length;
  const tiedWinners = winners.length > 1;
  const allPlayBoard = rows.every((player) => player.hand.playsBoard);
  const equalReason = allPlayBoard
    ? 'Лучшая пятёрка целиком на столе; карманные карты её не улучшают.'
    : 'Лучшие пять карт у всех равны по рангам. Масти не дают преимущества.';
  const comparison = runnerUpId === null
    ? compareHands(rows[leaderId].hand, rows[winners[1]].hand)
    : compareHands(rows[leaderId].hand, rows[runnerUpId].hand);
  const headline = allTie ? 'Ничья у всех'
    : tiedWinners ? `Ничья: ${winners.map((id) => rows[id].name).join(', ')}`
      : `Победа: ${rows[leaderId].name}`;
  const reason = allTie ? equalReason
    : `${tiedWinners ? 'Лучшие пятёрки победителей равны по рангам. ' : ''}Ближайшая по силе проигравшая рука: ${rows[runnerUpId].name}. ${comparison.text}.`;

  for (const player of rows) {
    player.won = winners.includes(player.id);
    player.status = player.won ? tiedWinners ? 'Ничья' : 'Победа' : '';
    player.comparedWithId = allTie ? null : player.won ? runnerUpId : leaderId;
    player.comparison = allTie ? compareHands(rows[leaderId].hand, player.hand)
      : player.won ? compareHands(player.hand, rows[runnerUpId].hand)
        : compareHands(rows[leaderId].hand, player.hand);
    player.decisiveCards = allTie ? [] : (player.won ? player.comparison.winnerCards : player.comparison.loserCards).slice();
    const comparedWinner = player.won ? player : rows[leaderId];
    const comparedLoser = player.won ? rows[runnerUpId] : player;
    player.reason = allTie ? equalReason
      : `${player.won && tiedWinners ? 'Эта рука равна другим победителям. ' : ''}Сравнение: ${comparedWinner.name} и ${comparedLoser.name}. ${player.comparison.text}.`;
  }
  return { board: shownBoard, players: rows, winners, leaderId, runnerUpId, runnerUpIds, allTie, allPlayBoard, headline, reason, comparison };
}

/** Только карточки игроков: native details открываются независимо и без обработчиков. */
export function renderTrainingPlayers(model, cardHTML) {
  if (typeof cardHTML !== 'function') throw new TypeError('Нужна функция отображения карты');
  return `<div class="tv-players">${model.players.map((player) => {
    const mine = new Set(player.hole), decisive = new Set(player.decisiveCards);
    const wheel = (player.hand.cat === 4 || player.hand.cat === 8) && ranksOf(player.score)[0] === 3;
    const classes = (card) => [mine.has(card) ? 'mine' : '', decisive.has(card) ? 'decisive' : '', wheel && rankOf(card) === 12 ? 'ace-low' : ''].filter(Boolean).join(' ');
    const legend = [player.holeCount ? 'Золотая рамка — карта из руки.' : '', decisive.size ? 'Синяя метка — решающее отличие в этом сравнении.' : ''].filter(Boolean).join(' ');
    return `<details class="tv-player${player.won ? ' is-winner' : ''}${player.status === 'Ничья' ? ' is-tie' : ''}" data-player-id="${player.id}" style="--player-color:${player.color}">
      <summary class="tv-summary">
        <span class="tv-identity"><b class="tv-name">${esc(player.name)}</b>${player.status ? `<span class="tv-status">${player.status}</span>` : ''}</span>
        <span class="tv-hole">${player.hole.map((card) => cardHTML(card, 'mine')).join('')}</span>
        <span class="tv-hand">${esc(player.hand.name)}</span>
        <span class="tv-expand" aria-hidden="true">Разбор</span>
      </summary>
      <div class="tv-detail">
        <p class="tv-detail-label">Лучшие пять карт</p>
        <div class="tv-groups">${player.groups.map((group) => `<div class="tv-group${group.main ? ' is-main' : ''}">
          <div class="tv-group-cards">${group.cards.map((card) => cardHTML(card, classes(card))).join('')}</div>
          <span class="tv-group-label">${esc(group.label)}</span>
        </div>`).join('')}</div>
        <p class="tv-source">${esc(player.contribution)}</p>
        ${player.note ? `<p class="tv-note">${esc(player.note)}.</p>` : ''}
        <p class="tv-comparison">${esc(player.reason)}</p>
        ${legend ? `<p class="tv-legend">${esc(legend)}</p>` : ''}
        <button type="button" class="tv-guide" data-combo="${esc(player.hand.short)}">В шпаргалке: ${esc(player.hand.short.toLowerCase())} →</button>
      </div>
    </details>`;
  }).join('')}</div>`;
}

/** Краткий итог, общие карты и игроки; тема и навигация принадлежат оболочке приложения. */
export function renderTrainingView(model, cardHTML) {
  if (typeof cardHTML !== 'function') throw new TypeError('Нужна функция отображения карты');
  return `<div class="tv-view">
    <section class="tv-outcome" aria-label="Результат раздачи">
      <h2 class="tv-headline">${esc(model.headline)}</h2>
      <p class="tv-reason">${esc(model.reason)}</p>
    </section>
    <section class="tv-board" aria-label="Общие карты">
      <h3 class="tv-detail-label">На столе</h3>
      <div class="tv-board-cards">${model.board.map((card) => cardHTML(card)).join('')}</div>
    </section>
    ${renderTrainingPlayers(model, cardHTML)}
  </div>`;
}
