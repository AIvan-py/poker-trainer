// Шпаргалка: готовые примеры оцениваются тем же алгоритмом, что и раздачи.
import { parseCards, rankOf, prettyCard } from './cards.js';
import { explainHand, handGroups, compareHands, ranksOf } from './evaluator.js';
import { COMBINATIONS, DRAWS, GUIDE_SOURCES } from './guide.js?v=20261212-phase2';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isWheel = (hand) => (hand.cat === 4 || hand.cat === 8) && ranksOf(hand.score)[0] === 3;
const bestCards = (hole, board) => handGroups(hole, board).flatMap((g) => g.cards);

function markedCard(card, hand, cardHTML, classes = []) {
  if (isWheel(hand) && rankOf(card) === 12) classes.push('ace-low');
  return cardHTML(card, classes.filter(Boolean).join(' '));
}

function exampleHTML(example, cardHTML) {
  const heading = `<h4>${esc(example.title)}</h4>`;
  if (example.cards) {
    const cards = parseCards(example.cards);
    const hand = explainHand([], cards);
    return `<section class="guide-example" id="guide-case-${esc(example.id)}">${heading}
      <div class="guide-cards">${cards.map((c) => markedCard(c, hand, cardHTML)).join('')}</div>
      <p class="guide-result">${esc(hand.name)}</p>
      <p>${esc(example.explanation)}</p></section>`;
  }

  const board = parseCards(example.board);
  const players = example.players.map((p) => {
    const hole = parseCards(p.hole);
    return { ...p, hole, hand: explainHand(hole, board) };
  });
  const ranked = [...players].sort((a, b) => b.hand.score - a.hand.score);
  const best = ranked[0];
  const runnerUp = ranked.find((p) => p.hand.score < best.hand.score);
  const tied = players.filter((p) => p.hand.score === best.hand.score).length > 1;
  const boardHTML = board.map((c) => cardHTML(c, players.length === 1 && !best.hand.five.includes(c) ? 'dim' : '')).join('');
  return `<section class="guide-example" id="guide-case-${esc(example.id)}">${heading}
    <div class="guide-label">На столе · ривер</div><div class="guide-cards">${boardHTML}</div>
    ${players.map((p) => {
      const { hole, hand } = p;
      const isBest = hand.score === best.hand.score;
      const opponent = isBest ? runnerUp : best;
      const comparison = opponent
        ? (isBest ? compareHands(hand, opponent.hand) : compareHands(best.hand, hand))
        : compareHands(best.hand, hand);
      const decisive = new Set(isBest ? comparison.winnerCards : comparison.loserCards);
      const result = players.length > 1 && isBest ? (tied ? ' · ничья' : ' · победа') : '';
      const source = hand.playsBoard
        ? 'Лучшие пять уже на столе. Карманные карты их не улучшают.'
        : `Из руки в пятёрке: ${hand.fromHand.map(prettyCard).join(' ')}.`;
      return `<div class="guide-player ${result ? 'guide-winner' : ''}">
        <div class="guide-player-head"><b>${esc(p.name)}${result}</b>
          <div class="guide-cards">${hole.map((c) => cardHTML(c, `mine${hand.fromHand.includes(c) ? '' : ' dim'}`)).join('')}</div></div>
        <p class="guide-result">${esc(hand.name)}</p>
        <div class="guide-label">Лучшие пять</div>
        <div class="guide-cards">${bestCards(hole, board).map((c) => markedCard(c, hand, cardHTML, [hole.includes(c) ? 'mine' : '', decisive.has(c) ? 'decisive' : ''])).join('')}</div>
        <p class="guide-note">${esc(source)}</p>
        ${players.length > 1 && !isBest ? `<p class="guide-reason">${esc(comparison.text)}.</p>` : ''}
      </div>`;
    }).join('')}
    <p>${esc(example.explanation)}</p></section>`;
}

export function renderComboGuide(cardHTML, currentName = null, fromReview = false) {
  return COMBINATIONS.map((combo, i) => {
    const selected = combo.name === currentName;
    return `<li class="combo-item${selected ? ' current' : ''}" id="guide-${esc(combo.id)}">
      <button type="button" class="combo-summary" data-guide-detail="${esc(combo.id)}" aria-label="${esc(combo.name)} — правило и примеры${selected ? `, ${fromReview ? 'из разбора' : 'у тебя сейчас'}` : ''}">
        <span class="combo-order">${i + 1}</span><span class="combo-name">${esc(combo.name)}</span>
        <span class="combo-cards">${parseCards(combo.cards).map((c) => cardHTML(c)).join('')}</span>
      </button></li>`;
  }).join('');
}

/** Подробности открываются отдельно: основной список всегда остаётся коротким. */
export function renderComboDetail(cardHTML, idOrName) {
  const combo = COMBINATIONS.find((item) => item.id === idOrName || item.name === idOrName);
  if (!combo) return '';
  return `<article class="combo-detail" data-guide-id="${esc(combo.id)}">
    <h3 id="guide-detail-title" tabindex="-1">${esc(combo.name)}</h3>
    <div class="combo-cards">${parseCards(combo.cards).map((c) => cardHTML(c)).join('')}</div>
    <p class="combo-desc">${esc(combo.rule)}</p>
    <p class="combo-compare"><b>Как сравнивать:</b> ${esc(combo.compare)}</p>
    <details class="guide-details"><summary>Примеры и особые случаи · ${combo.examples.length}</summary>
      <p class="guide-note">Золотая рамка — карта из руки. Приглушённые карты не входят в выбранную пятёрку. Синяя метка — решающее отличие.</p>
      ${combo.examples.map((example) => exampleHTML(example, cardHTML)).join('')}
    </details></article>`;
}

export function renderDrawGuide(cardHTML) {
  return DRAWS.map((draw) => {
    const hole = parseCards(draw.hole);
    const board = parseCards(draw.board);
    const now = explainHand(hole, board);
    return `<li class="draw-item" id="guide-${esc(draw.id)}">
      <h3>${esc(draw.name)}</h3><p>${esc(draw.rule)}</p>
      <div class="guide-label">${esc(draw.street)} · на столе</div>
      <div class="guide-cards">${board.map((c) => cardHTML(c)).join('')}</div>
      <div class="guide-player-head"><b>В руке</b><div class="guide-cards">${hole.map((c) => cardHTML(c, 'mine')).join('')}</div></div>
      <p class="guide-note">Сейчас: ${esc(now.name.toLowerCase())}.</p>
      <p class="draw-needed"><b>Чего не хватает:</b> ${esc(draw.completionHint)}</p>
      <details class="guide-details"><summary>Какие карты завершат комбинацию</summary>
        ${draw.continuations.map((next) => {
          const cards = parseCards(next.cards);
          const after = explainHand(hole, board.concat(cards));
          return `<div class="draw-continuation">
            <div class="guide-label">${cards.length === 2 ? 'Например, тёрн → ривер' : board.length === 3 ? 'Например, на тёрне' : 'Например, на ривере'}</div>
            <div class="guide-cards">${cards.map((c) => cardHTML(c, 'future')).join('')}</div>
            <p><b>${esc(after.name)}.</b> ${esc(next.text)}</p></div>`;
        }).join('')}
      </details>
      ${draw.note ? `<p class="guide-note">${esc(draw.note)}</p>` : ''}
    </li>`;
  }).join('');
}

export function renderGuideSources() {
  return `<details class="guide-details guide-sources"><summary>Правила и источники</summary>
    <ul>${GUIDE_SOURCES.map((source) => `<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.label)}</a></li>`).join('')}</ul></details>`;
}
