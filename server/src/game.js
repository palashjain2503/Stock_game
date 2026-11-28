import { randomInt, randomUUID } from 'node:crypto'

export const ROUND_START_CASH = 800000
export const MAX_ROUNDS = 10
export const ACTIONS_PER_PLAYER = 3
export const HUMAN_MINIMUM = 2
export const HUMAN_CAPACITY = 3

export const STOCKS = [
  { id: 'tata', name: 'Tata', opening: 35, cards: 12, maxMove: 15, color: '#f3a55d' },
  { id: 'ongc', name: 'ONGC', opening: 40, cards: 12, maxMove: 15, color: '#79d6c3' },
  { id: 'adani', name: 'Adani', opening: 50, cards: 12, maxMove: 15, color: '#78a8f4' },
  { id: 'infosys', name: 'Infosys', opening: 55, cards: 16, maxMove: 20, color: '#b3d27a' },
  { id: 'sbi', name: 'SBI', opening: 60, cards: 20, maxMove: 25, color: '#cc9af2' },
  { id: 'ril', name: 'RIL', opening: 80, cards: 20, maxMove: 25, color: '#eb8d9f' },
  { id: 'nifty', name: 'Nifty', opening: 120, cards: 40, maxMove: 30, color: '#e4cb72' },
]

export function generateMovementDeck() {
  const deck = []
  for (const stock of STOCKS) {
    const moves = stock.id === 'nifty'
      ? [30, 25, 20, 15, 10, 5, -5, -10, -15, -20]
      : Array.from({ length: stock.maxMove / 5 }, (_, i) => stock.maxMove - i * 5).flatMap((move) => [move, -move])
    const count = stock.id === 'nifty' ? 4 : 2
    for (const movement of moves) {
      for (let copy = 0; copy < count; copy += 1) {
        deck.push({ id: `${stock.id}-${movement}-${copy}`, stockId: stock.id, company: stock.name, movement })
      }
    }
  }
  return deck
}

export function shuffleDeck(cards) {
  const deck = [...cards]
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1)
    ;[deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]]
  }
  return deck
}

export function dealHands(round) {
  const deck = shuffleDeck(generateMovementDeck()).map((card) => ({ ...card, id: `${round}-${randomUUID()}` }))
  return { hands: [deck.slice(0, 10), deck.slice(10, 20), deck.slice(20, 30)], resolutionDeckCount: deck.length - 30 }
}

export function clockwisePlayerOrder(round, players) {
  const start = (round - 1) % players.length
  return [...players.slice(start), ...players.slice(0, start)].map((player) => player.id)
}

export function calculateGovernance(players, order, chairmanReachedAt = {}) {
  const priority = new Map(order.map((id, index) => [id, index]))
  const rank = (entries) => [...entries].sort((a, b) => b.shares - a.shares || priority.get(a.id) - priority.get(b.id))
  return Object.fromEntries(STOCKS.map((stock) => {
    const holdings = players.map((player) => ({ id: player.id, shares: player.holdings[stock.id] || 0 }))
    const chairmanCandidates = holdings.filter((entry) => entry.shares >= 100000)
    chairmanCandidates.sort((a, b) => (chairmanReachedAt[stock.id]?.[a.id] ?? Number.MAX_SAFE_INTEGER) - (chairmanReachedAt[stock.id]?.[b.id] ?? Number.MAX_SAFE_INTEGER) || b.shares - a.shares || priority.get(a.id) - priority.get(b.id))
    const chairmanId = chairmanCandidates[0]?.id || null
    const directorId = rank(holdings.filter((entry) => entry.id !== chairmanId && entry.shares >= 50000))[0]?.id || null
    return [stock.id, { chairmanId, directorId }]
  }))
}

export function aggregateMovements(hands, removedIds = new Set()) {
  return hands.flat().filter((card) => !removedIds.has(card.id)).reduce((totals, card) => {
    totals[card.stockId] = (totals[card.stockId] || 0) + card.movement
    return totals
  }, Object.fromEntries(STOCKS.map(({ id }) => [id, 0])))
}

function seatPlayer(player) {
  return { ...player, holdings: { ...player.holdings }, connected: Boolean(player.connected), submitted: false }
}

export function createGame(humans) {
  const players = humans.map(seatPlayer)
  const botHoldings = [
    { tata: 1000, infosys: 2000, nifty: 1000 },
    { ongc: 2000, sbi: 1000, ril: 1000 },
    { adani: 1000, infosys: 1000, nifty: 1000 },
  ]
  while (players.length < 3) {
    const index = players.length - humans.length
    players.push({ id: `bot-${randomUUID()}`, name: `Market Bot ${index + 1}`, role: 'Bot', avatar: `B${index + 1}`, tone: ['coral', 'violet'][index % 2], cash: ROUND_START_CASH, holdings: botHoldings[index] || {}, connected: true, isBot: true, submitted: true })
  }
  const dealt = dealHands(1)
  const order = clockwisePlayerOrder(1, players)
  const game = {
    status: 'playing', phase: 'playing', round: 1, turnsTaken: 0,
    players, companies: STOCKS.map((stock) => ({ ...stock, price: stock.opening, previous: stock.opening, supply: 200000 })),
    hands: dealt.hands, resolutionDeckCount: dealt.resolutionDeckCount,
    turnOrder: order, currentPlayerId: order[0], governance: {},
    chairmanReachedAt: {}, tradeSequence: 0, history: [], resolution: null,
    choiceQueue: [], choiceIndex: 0, selectedDirectorRemovals: [], selectedChairmanRemovals: [],
    createdAt: Date.now(), updatedAt: Date.now(), finishedAt: null,
  }
  game.governance = calculateGovernance(game.players, order)
  return game
}

function visiblePlayer(player) {
  return { id: player.id, name: player.name, role: player.role, avatar: player.avatar, tone: player.tone, cash: player.cash, holdings: { ...player.holdings }, connected: player.connected, isBot: Boolean(player.isBot), submitted: Boolean(player.submitted) }
}

export function publicGameView(game, viewerId) {
  const viewerIndex = game.players.findIndex((player) => player.id === viewerId)
  const reveal = ['chairmanChoice', 'resolution', 'finished'].includes(game.phase)
  return {
    status: game.status,
    phase: game.phase,
    round: game.round,
    turnsTaken: game.turnsTaken,
    turnsPerPlayer: ACTIONS_PER_PLAYER,
    currentPlayerId: game.currentPlayerId,
    turnOrder: [...game.turnOrder],
    players: game.players.map(visiblePlayer),
    companies: game.companies.map((company) => ({ ...company })),
    governance: structuredClone(game.governance),
    resolutionDeckCount: game.resolutionDeckCount,
    history: game.history.slice(0, 30),
    resolution: game.resolution ? structuredClone(game.resolution) : null,
    handsRevealed: reveal ? game.hands.map((hand, index) => hand.map((card) => ({ ...card, ownerId: game.players[index].id, ownerName: game.players[index].name }))) : null,
    submittedCount: game.players.filter((player) => !player.isBot && player.submitted).length,
    humanCount: game.players.filter((player) => !player.isBot).length,
    myPlayerId: viewerId,
    myCards: viewerIndex >= 0 ? game.hands[viewerIndex].map((card) => ({ ...card })) : [],
    resolutionChoices: game.choiceQueue[game.choiceIndex]?.playerId === viewerId ? structuredClone(game.choiceQueue[game.choiceIndex].options) : null,
    resolutionChoiceRole: game.choiceQueue[game.choiceIndex]?.playerId === viewerId ? game.choiceQueue[game.choiceIndex].role : null,
    winnerId: game.winnerId || null,
  }
}

export function makePlayer({ id = randomUUID(), name, socketId, tokenHash, tone = 'you', avatar = 'P' }) {
  return { id, name, role: 'Human player', socketId, tokenHash, tone, avatar, cash: ROUND_START_CASH, holdings: {}, connected: true, isBot: false, submitted: false }
}

export function getCurrentPlayer(game) {
  return game.players.find((player) => player.id === game.currentPlayerId)
}

export function getPlayer(game, playerId) {
  return game.players.find((player) => player.id === playerId && !player.isBot)
}

export function playerPortfolioValue(game, player) {
  return game.companies.reduce((sum, stock) => sum + stock.price * (player.holdings[stock.id] || 0), 0)
}

export function updateGovernanceAfterTrade(game, player, stockId, previousShares, nextShares) {
  game.tradeSequence += 1
  game.chairmanReachedAt[stockId] ||= {}
  if (previousShares >= 100000 && nextShares < 100000) delete game.chairmanReachedAt[stockId][player.id]
  if (previousShares < 100000 && nextShares >= 100000) game.chairmanReachedAt[stockId][player.id] = game.tradeSequence
  game.governance = calculateGovernance(game.players, game.turnOrder, game.chairmanReachedAt)
}

export function appendHistory(game, event) {
  game.history.unshift({ id: randomUUID(), at: Date.now(), ...event })
  game.updatedAt = Date.now()
}
