import test from 'node:test'
import assert from 'node:assert/strict'
import { STOCKS, aggregateMovements, calculateGovernance, dealHands, generateMovementDeck } from '../src/game.js'

test('movement deck matches every existing stock distribution and totals 132', () => {
  const deck = generateMovementDeck()
  assert.equal(deck.length, 132)
  for (const stock of STOCKS) {
    assert.equal(deck.filter((card) => card.stockId === stock.id).length, stock.cards)
    assert.ok(deck.filter((card) => card.stockId === stock.id).every((card) => card.movement % 5 === 0))
  }
  const niftyCounts = Object.fromEntries([...new Set(deck.filter((card) => card.stockId === 'nifty').map((card) => card.movement))].map((move) => [move, deck.filter((card) => card.stockId === 'nifty' && card.movement === move).length]))
  assert.deepEqual(niftyCounts, { 30: 4, 25: 4, 20: 4, 15: 4, 10: 4, 5: 4, '-5': 4, '-10': 4, '-15': 4, '-20': 4 })
})

test('each round deals 10 unique private cards per seat and leaves 102 cards', () => {
  const dealt = dealHands(1)
  assert.deepEqual(dealt.hands.map((hand) => hand.length), [10, 10, 10])
  assert.equal(new Set(dealt.hands.flat().map((card) => card.id)).size, 30)
  assert.equal(dealt.resolutionDeckCount, 102)
})

test('movement aggregation excludes only server-selected removed cards', () => {
  const hands = dealHands(1).hands
  const all = aggregateMovements(hands)
  const removed = new Set([hands[0][0].id])
  const withoutOne = aggregateMovements(hands, removed)
  assert.equal(withoutOne[hands[0][0].stockId], all[hands[0][0].stockId] - hands[0][0].movement)
})

test('governance assigns chairman and director using thresholds', () => {
  const players = [
    { id: 'one', holdings: { tata: 100000 } },
    { id: 'two', holdings: { tata: 75000 } },
    { id: 'three', holdings: { tata: 50000 } },
  ]
  const governance = calculateGovernance(players, ['one', 'two', 'three'])
  assert.deepEqual(governance.tata, { chairmanId: 'one', directorId: 'two' })
})
