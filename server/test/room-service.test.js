import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoomService } from '../src/room-service.js'

class FakeSocket {
  constructor(id, io) { this.id = id; this.io = io; this.data = {}; this.handlers = new Map(); this.emitted = []; this.joined = new Set() }
  on(name, handler) { this.handlers.set(name, handler) }
  emit(name, payload) { this.emitted.push({ name, payload }) }
  join(room) { this.joined.add(room) }
  leave(room) { this.joined.delete(room) }
  async request(name, payload = {}) {
    const handler = this.handlers.get(name)
    assert.ok(handler, `handler registered for ${name}`)
    return new Promise((resolve) => handler(payload, resolve))
  }
  disconnect() { this.handlers.get('disconnect')?.() }
}

class FakeIO {
  constructor() { this.sockets = { sockets: new Map() }; this.clients = new Map() }
  add(socket) { this.sockets.sockets.set(socket.id, socket); this.clients.set(socket.id, socket) }
  to(id) { return { emit: (name, payload) => this.clients.get(id)?.emit(name, payload) } }
}

function setup(codes = ['483921'], options = {}) {
  const io = new FakeIO()
  const service = createRoomService(io, { generateCode: () => codes.shift() || '654321', cleanupIntervalMs: 60_000_000, resolutionDelayMs: options.resolutionDelayMs ?? 15000 })
  const socket = (id) => { const client = new FakeSocket(id, io); io.add(client); service.attachSocket(client); return client }
  return { io, service, socket }
}

test('creates unique six-digit rooms and returns reconnect credentials only to creator', async () => {
  const { service, socket } = setup(['483921', '483921', '654321'])
  const hostA = socket('host-a')
  const hostB = socket('host-b')
  const first = await hostA.request('createRoom', { displayName: 'Ada' })
  const second = await hostB.request('createRoom', { displayName: 'Lin' })
  assert.equal(first.ok, true)
  assert.equal(first.room.code, '483921')
  assert.match(first.reconnectToken, /^[\w-]{40,}$/)
  assert.equal(second.room.code, '654321')
  assert.equal(service.rooms.size, 2)
  assert.equal(first.room.players[0].name, 'Ada')
  service.close()
})

test('requires two connected humans, keeps hands private, validates submissions and synchronizes a full game', async () => {
  const { service, socket } = setup()
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  const deniedStart = await host.request('startGame')
  assert.equal(deniedStart.code, 'NOT_ENOUGH_PLAYERS')
  const joined = await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  assert.equal(joined.ok, true)
  const started = await host.request('startGame')
  assert.equal(started.ok, true)
  let game = started.game
  assert.equal(game.players.length, 2)
  assert.ok(game.players.every((player) => !('isBot' in player)))
  assert.ok(game.players.every((player) => player.submitted))
  assert.equal(game.myCards.length, 10)
  assert.equal(new Set(game.myCards.map((card) => card.id)).size, 10)
  assert.equal(game.resolutionDeckCount, 112)
  const guestGame = guest.emitted.filter((event) => event.name === 'gameStarted').at(-1)?.payload.game
  assert.ok(guestGame)
  assert.equal(guestGame.myCards.length, 10)
  assert.ok(guestGame.myCards.every((card) => !game.myCards.map((entry) => entry.id).includes(card.id)))
  const manualSubmission = await host.request('submitCard', { cardIds: ['forged-card'] })
  assert.equal(manualSubmission.code, 'CARDS_AUTO_SUBMITTED')

  const room = service.getRoom(created.room.code)
  assert.equal(room.game.players.filter((player) => player.submitted).length, 2)
  for (let turn = 0; turn < 3; turn += 1) {
    assert.equal((await host.request('passTurn')).ok, true)
    assert.equal((await guest.request('passTurn')).ok, true)
  }
  assert.equal(room.game.turnsTaken, 6)
  assert.equal(room.status, 'resolution')
  assert.equal(room.game.resolution.revealedCardCount, 20)
  assert.ok(room.game.resolution.changes.every((change) => change.closing >= 0))
  const hostResolution = host.emitted.filter((event) => event.name === 'roundUpdated').at(-1)?.payload.game
  assert.equal(hostResolution.handsRevealed.flat().length, 20)
  assert.equal((await guest.request('continueRound')).ok, true)
  assert.equal(room.game.round, 2)
  assert.equal(room.game.players[0].cash, 1600000)
  service.close()
})

test('rejects forged trade amounts and validates host-only game start', async () => {
  const { service, socket } = setup()
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  const denied = await guest.request('startGame')
  assert.equal(denied.code, 'HOST_ONLY')
  await host.request('startGame')
  const player = service.getRoom(created.room.code).game.players[0]
  const cardIds = service.getRoom(created.room.code).game.hands[0].map((card) => card.id)
  await host.request('submitCard', { cardIds })
  const beforeCash = player.cash
  const trade = await host.request('trade', { side: 'buy', stockId: 'tata', quantity: 1000, price: 1, total: 1 })
  assert.equal(trade.ok, true)
  assert.equal(player.cash, beforeCash - 35000)
  assert.equal(player.holdings.tata, 1000)
  service.close()
})

test('reconnect token restores the same player and host leaves are reassigned', async () => {
  const { service, socket } = setup()
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  const joined = await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  host.disconnect()
  const room = service.getRoom(created.room.code)
  assert.equal(room.hostId, joined.playerId)
  const restored = socket('restored-host')
  const denied = await restored.request('reconnectPlayer', { roomCode: created.room.code, playerId: created.playerId, reconnectToken: 'invalid' })
  assert.equal(denied.code, 'RECONNECT_DENIED')
  const reconnected = await restored.request('reconnectPlayer', { roomCode: created.room.code, playerId: created.playerId, reconnectToken: created.reconnectToken })
  assert.equal(reconnected.ok, true)
  assert.equal(reconnected.playerId, created.playerId)
  assert.equal(room.players.find((player) => player.id === created.playerId).connected, true)
  service.close()
})

test('game ends after exactly 10 rounds and replenishes cash only entering rounds 2 and 3', async () => {
  const { service, socket } = setup()
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  await host.request('startGame')
  const room = service.getRoom(created.room.code)
  const clients = new Map([[host.id, host], [guest.id, guest]])

  while (room.game.round <= 10) {
    while (room.game.turnsTaken < room.game.players.length * 3) {
      const current = room.game.players.find((player) => player.id === room.game.currentPlayerId)
      await clients.get(current.socketId).request('passTurn')
    }
    if (room.game.round === 10) break
    const hostSocket = clients.get(room.hostId === host.data.playerId ? host.id : guest.id)
    await hostSocket.request('continueRound')
  }

  assert.equal(room.game.round, 10)
  assert.equal(room.game.turnsTaken, room.game.players.length * 3)
  assert.equal(room.status, 'finished')
  assert.ok(host.emitted.some((event) => event.name === 'gameEnded'))
  assert.equal(room.game.players.find((player) => player.id === created.playerId).cash, 2400000)
  const afterFinish = await host.request('continueRound')
  assert.equal(afterFinish.code, 'ROUND_NOT_READY')
  service.close()
})

test('supports six human players with no bot seats and rejects a seventh player', async () => {
  const { service, socket } = setup()
  const clients = Array.from({ length: 7 }, (_, index) => socket(`player-${index + 1}`))
  const created = await clients[0].request('createRoom', { displayName: 'Player 1' })
  for (let index = 1; index < 6; index += 1) {
    const joined = await clients[index].request('joinRoom', { displayName: `Player ${index + 1}`, roomCode: created.room.code })
    assert.equal(joined.ok, true)
  }
  const full = await clients[6].request('joinRoom', { displayName: 'Player 7', roomCode: created.room.code })
  assert.equal(full.code, 'ROOM_FULL')
  const started = await clients[0].request('startGame')
  assert.equal(started.ok, true)
  const game = service.getRoom(created.room.code).game
  assert.equal(game.players.length, 6)
  assert.equal(game.hands.length, 6)
  assert.ok(game.hands.every((hand) => hand.length === 10))
  assert.equal(game.resolutionDeckCount, 72)
  assert.equal(game.turnOrder.length, 6)
  assert.ok(game.players.every((player) => !('isBot' in player)))
  assert.equal(started.game.totalTurns, 18)
  service.close()
})

test('a player leaving during their turn auto-passes their remaining turns and the game resolves', async () => {
  const { service, socket } = setup()
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  const joined = await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  await host.request('startGame')
  const room = service.getRoom(created.room.code)
  assert.equal((await host.request('passTurn')).ok, true)
  assert.equal(room.game.currentPlayerId, joined.playerId)
  assert.equal((await guest.request('leaveRoom')).ok, true)
  assert.equal(room.game.players.find((player) => player.id === joined.playerId).connected, false)
  assert.equal(room.game.players.find((player) => player.id === joined.playerId).left, true)
  const departureUpdate = host.emitted.filter((event) => event.name === 'roomUpdated').at(-1)?.payload
  assert.equal(departureUpdate.game.players.find((player) => player.id === joined.playerId).left, true)
  assert.equal(departureUpdate.room.players.find((player) => player.id === joined.playerId).left, true)
  assert.equal(room.game.currentPlayerId, created.playerId)
  assert.equal(room.game.turnsTaken, 2)
  assert.equal((await host.request('passTurn')).ok, true)
  assert.equal(room.game.currentPlayerId, created.playerId)
  assert.equal(room.game.turnsTaken, 4)
  assert.equal((await host.request('passTurn')).ok, true)
  assert.equal(room.status, 'resolution')
  assert.equal(room.game.turnsTaken, 6)
  assert.equal(room.game.resolution.revealedCardCount, 20)
  service.close()
})

test('round advances automatically after its deadline and any connected player can skip the wait', async () => {
  const { service, socket } = setup(['483921'], { resolutionDelayMs: 40 })
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  await host.request('startGame')
  const room = service.getRoom(created.room.code)
  for (let turn = 0; turn < 3; turn += 1) {
    await host.request('passTurn')
    await guest.request('passTurn')
  }
  assert.equal(room.status, 'resolution')
  assert.ok(room.game.resolutionReadyAt > Date.now())
  await new Promise((resolve) => setTimeout(resolve, 70))
  assert.equal(room.game.round, 2)
  assert.equal(room.status, 'playing')
  service.close()
})

test('director choice exposes every matching private card and removes only the submitted selection', async () => {
  const { service, socket } = setup()
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  await host.request('startGame')
  const room = service.getRoom(created.room.code)
  room.game.governance.tata = { chairmanId: null, directorId: created.playerId }
  const nonTataCards = room.game.hands[0].filter((card) => card.stockId !== 'tata').slice(0, 8)
  room.game.hands[0] = [...nonTataCards,
    { id: 'tata-director-1', stockId: 'tata', company: 'Tata', movement: 15 },
    { id: 'tata-director-2', stockId: 'tata', company: 'Tata', movement: -5 },
  ]

  for (let turn = 0; turn < 3; turn += 1) {
    await host.request('passTurn')
    await guest.request('passTurn')
  }

  assert.equal(room.game.phase, 'directorChoice')
  const pending = host.emitted.filter((event) => event.name === 'roomUpdated').at(-1).payload.game
  const tataChoice = pending.resolutionChoices.find((option) => option.stockId === 'tata')
  assert.deepEqual(tataChoice.cards.map((card) => card.id), ['tata-director-1', 'tata-director-2'])
  const result = await host.request('chooseDirectorRemovals', { selections: { tata: 'tata-director-2' } })
  assert.equal(result.ok, true)
  assert.ok(room.game.resolution.removedCardIds.includes('tata-director-2'))
  assert.ok(!room.game.resolution.removedCardIds.includes('tata-director-1'))
  assert.equal(room.status, 'resolution')
  service.close()
})

test('director queue advances to the next entitled player and finishes resolution after all choices', async () => {
  const { service, socket } = setup()
  const host = socket('host')
  const guest = socket('guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  const joined = await guest.request('joinRoom', { displayName: 'Lin' , roomCode: created.room.code })
  await host.request('startGame')
  const room = service.getRoom(created.room.code)
  room.game.governance.tata = { chairmanId: null, directorId: created.playerId }
  room.game.governance.ongc = { chairmanId: null, directorId: joined.playerId }
  room.game.hands[0][0] = { id: 'ada-tata-1', stockId: 'tata', company: 'Tata', movement: 15 }
  room.game.hands[1][0] = { id: 'lin-ongc-1', stockId: 'ongc', company: 'ONGC', movement: -10 }
  for (let turn = 0; turn < 3; turn += 1) {
    await host.request('passTurn')
    await guest.request('passTurn')
  }

  const hostChoices = host.emitted.filter((event) => event.name === 'roomUpdated').at(-1).payload.game.resolutionChoices
  assert.ok(hostChoices.some((option) => option.stockId === 'tata'))
  const firstChoice = await host.request('chooseDirectorRemovals', { selections: { tata: 'ada-tata-1' } })
  assert.equal(firstChoice.ok, true)
  assert.equal(room.game.phase, 'directorChoice')
  const guestChoices = guest.emitted.filter((event) => event.name === 'roundUpdated').at(-1).payload.game.resolutionChoices
  assert.ok(guestChoices.some((option) => option.stockId === 'ongc'))
  const secondChoice = await guest.request('chooseDirectorRemovals', { selections: { ongc: null } })
  assert.equal(secondChoice.ok, true)
  assert.equal(room.status, 'resolution')
  assert.deepEqual(room.game.resolution.removedCardIds, ['ada-tata-1'])
  service.close()
})

test('a newly promoted chairman receives card removal after director choices and the round resolves', async () => {
  const { service, socket } = setup()
  const host = socket('chairman-host')
  const guest = socket('director-guest')
  const created = await host.request('createRoom', { displayName: 'Ada' })
  const joined = await guest.request('joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  await host.request('startGame')

  const room = service.getRoom(created.room.code)
  const game = room.game
  const tata = game.companies.find((company) => company.id === 'tata')
  const ongc = game.companies.find((company) => company.id === 'ongc')
  tata.price = 5
  tata.opening = 5
  ongc.price = 5
  ongc.opening = 5
  game.hands[0] = [
    ...game.hands[0].filter((card) => card.stockId !== 'tata').slice(0, 8),
    { id: 'tata-chairman-host', stockId: 'tata', company: 'Tata', movement: 15 },
    { id: 'tata-chairman-guest', stockId: 'tata', company: 'Tata', movement: -10 },
  ]
  game.hands[1] = [
    ...game.hands[1].filter((card) => card.stockId !== 'ongc' && card.stockId !== 'tata').slice(0, 7),
    { id: 'ongc-director-guest', stockId: 'ongc', company: 'ONGC', movement: 10 },
    { id: 'tata-chairman-guest-2', stockId: 'tata', company: 'Tata', movement: -5 },
    { id: 'ongc-director-guest-2', stockId: 'ongc', company: 'ONGC', movement: -5 },
  ]

  assert.equal((await host.request('trade', { side: 'buy', stockId: 'tata', quantity: 100000 })).ok, true)
  assert.equal(game.governance.tata.chairmanId, created.playerId)
  assert.equal((await guest.request('trade', { side: 'buy', stockId: 'ongc', quantity: 50000 })).ok, true)
  assert.equal(game.governance.ongc.directorId, joined.playerId)
  for (const client of [host, guest, host, guest]) assert.equal((await client.request('passTurn')).ok, true)

  assert.equal(game.phase, 'directorChoice')
  const directorChoice = await guest.request('chooseDirectorRemovals', { selections: { ongc: 'ongc-director-guest' } })
  assert.equal(directorChoice.ok, true)
  const chairmanPrompt = host.emitted.filter((event) => event.name === 'roundUpdated').at(-1).payload.game
  assert.equal(chairmanPrompt.phase, 'chairmanChoice')
  assert.equal(chairmanPrompt.resolutionChoiceRole, 'Chairman')
  assert.ok(chairmanPrompt.resolutionChoices.some((option) => option.stockId === 'tata'))
  const chairmanChoice = await host.request('chooseChairmanRemovals', { selections: { tata: 'tata-chairman-guest' } })
  assert.equal(chairmanChoice.ok, true)
  assert.equal(room.status, 'resolution')
  assert.equal(game.phase, 'resolution')
  assert.deepEqual(new Set(game.resolution.removedCardIds), new Set(['ongc-director-guest', 'tata-chairman-guest']))
  assert.equal(game.currentPlayerId, null)
  service.close()
})
