import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import { io as connect } from 'socket.io-client'
import { createRoomService } from '../src/room-service.js'

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${event} acknowledgement timed out`)), 5000)
    socket.emit(event, payload, (response) => {
      clearTimeout(timeout)
      resolve(response)
    })
  })
}

function connectSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = connect(url, { transports: ['websocket'], reconnection: false, timeout: 5000 })
    const timer = setTimeout(() => reject(new Error('Socket.IO connection timed out')), 5000)
    socket.once('connect', () => { clearTimeout(timer); resolve(socket) })
    socket.once('connect_error', (error) => { clearTimeout(timer); reject(error) })
  })
}

test('two real Socket.IO clients create, join, submit privately, and resolve a synchronized round', async (t) => {
  const httpServer = createServer()
  const io = new Server(httpServer, { cors: { origin: true } })
  const rooms = createRoomService(io, { cleanupIntervalMs: 60_000_000 })
  io.on('connection', rooms.attachSocket)
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  const address = httpServer.address()
  const url = `http://127.0.0.1:${address.port}`
  const host = await connectSocket(url)
  const guest = await connectSocket(url)
  t.after(async () => {
    host.disconnect()
    guest.disconnect()
    rooms.close()
    await new Promise((resolve) => io.close(resolve))
  })

  const created = await emitAck(host, 'createRoom', { displayName: 'Ada' })
  const joined = await emitAck(guest, 'joinRoom', { displayName: 'Lin', roomCode: created.room.code })
  assert.equal(created.ok, true)
  assert.equal(joined.ok, true)
  const guestStarted = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Guest did not receive gameStarted')), 5000)
    guest.once('gameStarted', (payload) => { clearTimeout(timer); resolve(payload) })
  })
  const started = await emitAck(host, 'startGame')
  assert.equal(started.ok, true)
  assert.equal(started.game.myCards.length, 10)
  const guestUpdate = await guestStarted
  assert.ok(guestUpdate.game.myCards.every((card) => !started.game.myCards.map((card) => card.id).includes(card.id)))
  assert.equal((await emitAck(host, 'submitCard', { cardIds: ['manual-selection'] })).code, 'CARDS_AUTO_SUBMITTED')

  const room = rooms.getRoom(created.room.code)
  while (room.game.turnsTaken < room.game.players.length * 3) {
    const currentPlayer = room.game.players.find((player) => player.id === room.game.currentPlayerId)
    const socket = currentPlayer.id === created.playerId ? host : guest
    assert.equal((await emitAck(socket, 'passTurn')).ok, true)
  }
  assert.equal(room.status, 'resolution')
  const update = await emitAck(host, 'continueRound')
  assert.equal(update.ok, true)
  assert.equal(update.game.round, 2)
  assert.equal(update.game.players.find((player) => player.id === created.playerId).cash, 1600000)
})
