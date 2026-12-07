import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  ACTIONS_PER_PLAYER, HUMAN_CAPACITY, HUMAN_MINIMUM, MAX_ROUNDS, ROUND_START_CASH, STOCKS,
  aggregateMovements, appendHistory, calculateGovernance, clockwisePlayerOrder, createGame,
  dealHands, getCurrentPlayer, makePlayer, playerPortfolioValue, publicGameView,
  updateGovernanceAfterTrade,
} from './game.js'

const ROOM_IDLE_TTL = 60 * 60 * 1000
const FINISHED_TTL = 30 * 60 * 1000
const ROOM_CODE_ATTEMPTS = 100

const hashToken = (token) => createHash('sha256').update(token).digest()
const validName = (value) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 24 && ![...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
const error = (code, message) => Object.assign(new Error(message), { code })
const publicPlayer = (player, hostId) => ({ id: player.id, name: player.name, avatar: player.avatar, tone: player.tone, connected: player.connected, left: Boolean(player.left), isHost: player.id === hostId })

export function createRoomService(io, { generateCode = () => String(randomInt(100000, 1000000)), now = Date.now, cleanupIntervalMs = 60_000, resolutionDelayMs = 15000 } = {}) {
  const rooms = new Map()
  const rateLimits = new Map()

  function createCode() {
    for (let attempt = 0; attempt < ROOM_CODE_ATTEMPTS; attempt += 1) {
      const code = generateCode()
      if (/^\d{6}$/.test(code) && !rooms.has(code)) return code
    }
    throw error('ROOM_CODE_UNAVAILABLE', 'Unable to reserve a unique room code. Please try again.')
  }

  function roomView(room, viewerId) {
    const view = {
      code: room.code,
      status: room.status,
      hostId: room.hostId,
      players: room.players.map((player) => publicPlayer(player, room.hostId)),
      capacity: HUMAN_CAPACITY,
      minimumPlayers: HUMAN_MINIMUM,
      game: room.game ? publicGameView(room.game, viewerId) : null,
    }
    return view
  }

  function sendRoom(room, eventName = 'roomUpdated') {
    for (const player of room.players.filter((entry) => entry.connected && entry.socketId)) {
      io.to(player.socketId).emit(eventName, { ok: true, room: roomView(room, player.id) })
    }
  }

  function sendGame(room, eventName = 'roomUpdated') {
    if (!room.game) return sendRoom(room, eventName)
    for (const player of room.players.filter((entry) => entry.connected && entry.socketId)) {
      io.to(player.socketId).emit(eventName, { ok: true, room: roomView(room, player.id), game: publicGameView(room.game, player.id) })
    }
  }

  function acknowledge(socket, ack, payload) {
    if (typeof ack === 'function') ack(payload)
    if (!payload.ok) socket.emit('gameError', payload)
  }

  function fail(socket, ack, err) {
    const payload = { ok: false, code: err.code || 'INTERNAL_ERROR', message: err.message || 'The game server could not complete that action.' }
    acknowledge(socket, ack, payload)
  }

  function success(socket, ack, room, player, extra = {}) {
    const payload = { ok: true, room: roomView(room, player.id), ...(room.game ? { game: publicGameView(room.game, player.id) } : {}), ...extra }
    acknowledge(socket, ack, payload)
    return payload
  }

  function playerForSocket(socket) {
    const { roomCode, playerId } = socket.data
    const room = rooms.get(roomCode)
    const player = room?.players.find((entry) => entry.id === playerId)
    if (!room || !player || !player.connected || player.socketId !== socket.id) throw error('SESSION_NOT_FOUND', 'Your room session is no longer active. Reconnect or join again.')
    return { room, player }
  }

  function limit(socket, name, maximum = 45) {
    const key = `${socket.id}:${name}`
    const state = rateLimits.get(key) || { start: now(), count: 0 }
    if (now() - state.start > 60_000) { state.start = now(); state.count = 0 }
    state.count += 1
    rateLimits.set(key, state)
    if (state.count > maximum) throw error('RATE_LIMITED', 'Too many requests. Wait a moment and try again.')
  }

  function bind(socket, event, handler, rate = 45) {
    socket.on(event, (payload = {}, ack) => {
      try {
        limit(socket, event, rate)
        handler(payload, ack)
      } catch (err) {
        fail(socket, ack, err)
      }
    })
  }

  function attachSocket(socket) {
    socket.data ||= {}

    bind(socket, 'createRoom', (payload, ack) => {
      if (socket.data.roomCode) throw error('ALREADY_IN_ROOM', 'Leave your current room before creating another one.')
      if (!validName(payload.displayName)) throw error('INVALID_NAME', 'Enter a name between 1 and 24 characters.')
      const code = createCode()
      const playerId = randomUUID()
      const reconnectToken = randomBytes(32).toString('base64url')
      const player = makePlayer({ id: playerId, name: payload.displayName.trim(), socketId: socket.id, tokenHash: hashToken(reconnectToken), tone: 'you', avatar: payload.displayName.trim().slice(0, 2).toUpperCase() })
      const room = { code, status: 'waiting', hostId: playerId, players: [player], game: null, createdAt: now(), updatedAt: now() }
      rooms.set(code, room)
      socket.data.roomCode = code
      socket.data.playerId = playerId
      socket.join(`room:${code}`)
      sendRoom(room)
      success(socket, ack, room, player, { playerId, reconnectToken })
    }, 8)

    bind(socket, 'joinRoom', (payload, ack) => {
      if (socket.data.roomCode) throw error('ALREADY_IN_ROOM', 'Leave your current room before joining another one.')
      const code = typeof payload.roomCode === 'string' ? payload.roomCode.trim() : ''
      if (!/^\d{6}$/.test(code)) throw error('INVALID_ROOM_CODE', 'Enter a six-digit room code.')
      if (!validName(payload.displayName)) throw error('INVALID_NAME', 'Enter a name between 1 and 24 characters.')
      const room = rooms.get(code)
      if (!room) throw error('ROOM_NOT_FOUND', 'That room code was not found.')
      if (room.status !== 'waiting') throw error('GAME_ALREADY_STARTED', 'This game has already started.')
      if (room.players.length >= HUMAN_CAPACITY) throw error('ROOM_FULL', 'This room is full.')
      if (room.players.some((player) => player.name.toLowerCase() === payload.displayName.trim().toLowerCase())) throw error('NAME_TAKEN', 'That display name is already in this room.')
      const playerId = randomUUID()
      const reconnectToken = randomBytes(32).toString('base64url')
      const colors = ['coral', 'violet', 'you']
      const player = makePlayer({ id: playerId, name: payload.displayName.trim(), socketId: socket.id, tokenHash: hashToken(reconnectToken), tone: colors[room.players.length % colors.length], avatar: payload.displayName.trim().slice(0, 2).toUpperCase() })
      room.players.push(player)
      room.updatedAt = now()
      socket.data.roomCode = code
      socket.data.playerId = playerId
      socket.join(`room:${code}`)
      sendRoom(room)
      success(socket, ack, room, player, { playerId, reconnectToken })
    }, 12)

    bind(socket, 'reconnectPlayer', (payload, ack) => {
      if (socket.data.roomCode) throw error('ALREADY_IN_ROOM', 'This connection already has an active room session.')
      const code = typeof payload.roomCode === 'string' ? payload.roomCode.trim() : ''
      const playerId = typeof payload.playerId === 'string' ? payload.playerId : ''
      const token = typeof payload.reconnectToken === 'string' ? payload.reconnectToken : ''
      const room = rooms.get(code)
      const player = room?.players.find((entry) => entry.id === playerId)
      const candidate = hashToken(token)
      if (!player?.tokenHash || !token || !timingSafeEqual(player.tokenHash, candidate)) throw error('RECONNECT_DENIED', 'This reconnect link is invalid or expired.')
      if (player.socketId && player.socketId !== socket.id) io.sockets.sockets.get(player.socketId)?.leave(`room:${code}`)
      player.socketId = socket.id
      player.connected = true
      player.left = false
      room.updatedAt = now()
      socket.data.roomCode = code
      socket.data.playerId = playerId
      socket.join(`room:${code}`)
      if (room.game) {
        const gamePlayer = room.game.players.find((entry) => entry.id === playerId)
        if (gamePlayer) { gamePlayer.connected = true; gamePlayer.left = false }
      }
      sendGame(room)
      success(socket, ack, room, player, { playerId, reconnectToken: token })
    }, 12)

    bind(socket, 'startGame', (payload, ack) => {
      const { room, player } = playerForSocket(socket)
      if (room.status !== 'waiting') throw error('GAME_ALREADY_STARTED', 'The game has already started.')
      if (room.hostId !== player.id) throw error('HOST_ONLY', 'Only the room host can start the game.')
      const activeHumans = room.players.filter((entry) => entry.connected)
      if (activeHumans.length < HUMAN_MINIMUM) throw error('NOT_ENOUGH_PLAYERS', `At least ${HUMAN_MINIMUM} connected players are required.`)
      room.game = createGame(activeHumans)
      room.players = room.game.players
      room.status = 'playing'
      room.updatedAt = now()
      sendGame(room, 'gameStarted')
      success(socket, ack, room, player)
    })

    bind(socket, 'submitCard', (_payload, _ack) => {
      playerForSocket(socket)
      throw error('CARDS_AUTO_SUBMITTED', 'Movement cards are committed automatically at the start of each round.')
    })

    bind(socket, 'trade', (payload, ack) => {
      const { room, player } = playerForSocket(socket)
      const game = requirePlaying(room)
      requireCurrentTurn(game, player)
      const stock = game.companies.find((entry) => entry.id === payload.stockId)
      if (!stock) throw error('INVALID_STOCK', 'Choose one of the seven listed stocks.')
      const quantity = payload.quantity
      if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity % 1000 !== 0) throw error('INVALID_QUANTITY', 'Quantity must be a positive multiple of 1,000 shares.')
      if (payload.side !== 'buy' && payload.side !== 'sell') throw error('INVALID_TRADE', 'Choose buy or sell.')
      const amount = stock.price * quantity
      if (payload.side === 'buy') {
        if (stock.price === 0) throw error('ZERO_PRICE_BUY', 'This stock is at ₹0 and cannot be purchased.')
        if (quantity > stock.supply) throw error('INSUFFICIENT_SUPPLY', 'Not enough shares remain in market supply.')
        if (amount > player.cash) throw error('INSUFFICIENT_CASH', 'Not enough cash for this trade.')
        stock.supply -= quantity
        player.cash -= amount
        player.holdings[stock.id] = (player.holdings[stock.id] || 0) + quantity
      } else {
        if (quantity > (player.holdings[stock.id] || 0)) throw error('INSUFFICIENT_SHARES', 'You do not own enough shares to sell.')
        stock.supply += quantity
        player.cash += amount
        player.holdings[stock.id] -= quantity
      }
      updateGovernanceAfterTrade(game, player, stock.id, payload.side === 'buy' ? player.holdings[stock.id] - quantity : player.holdings[stock.id] + quantity, player.holdings[stock.id])
      appendHistory(game, { type: payload.side, playerId: player.id, playerName: player.name, stockId: stock.id, quantity, amount })
      takeTurn(room)
      sendGame(room, 'roomUpdated')
      success(socket, ack, room, player)
    })

    bind(socket, 'passTurn', (payload, ack) => {
      const { room, player } = playerForSocket(socket)
      const game = requirePlaying(room)
      requireCurrentTurn(game, player)
      appendHistory(game, { type: 'pass', playerId: player.id, playerName: player.name })
      takeTurn(room)
      sendGame(room, 'roomUpdated')
      success(socket, ack, room, player)
    })

    bind(socket, 'chooseDirectorRemovals', (payload, ack) => {
      const { room, player } = playerForSocket(socket)
      chooseResolutionCards(room, player, payload.selections, 'directorChoice')
      sendGame(room, 'roundUpdated')
      success(socket, ack, room, player)
    })

    bind(socket, 'chooseChairmanRemovals', (payload, ack) => {
      const { room, player } = playerForSocket(socket)
      chooseResolutionCards(room, player, payload.selections, 'chairmanChoice')
      sendGame(room, 'roundUpdated')
      success(socket, ack, room, player)
    })

    bind(socket, 'continueRound', (payload, ack) => {
      const { room, player } = playerForSocket(socket)
      if (room.status !== 'resolution') throw error('ROUND_NOT_READY', 'Wait until the current round has resolved.')
      if (room.game.round >= MAX_ROUNDS) throw error('GAME_FINISHED', 'The game has completed all 10 rounds.')
      clearTimeout(room.resolutionTimer)
      room.resolutionTimer = null
      beginNextRound(room)
      sendGame(room, 'roundUpdated')
      success(socket, ack, room, player)
    })

    bind(socket, 'leaveRoom', (payload, ack) => {
      const { room, player } = playerForSocket(socket)
      leavePlayer(room, player, true)
      socket.leave(`room:${room.code}`)
      socket.data.roomCode = null
      socket.data.playerId = null
      acknowledge(socket, ack, { ok: true })
    }, 12)

    socket.on('disconnect', () => {
      for (const key of rateLimits.keys()) if (key.startsWith(`${socket.id}:`)) rateLimits.delete(key)
      const room = rooms.get(socket.data.roomCode)
      const player = room?.players.find((entry) => entry.id === socket.data.playerId)
      if (!room || !player || player.socketId !== socket.id) return
      player.connected = false
      room.updatedAt = now()
      if (room.game) {
        const gamePlayer = room.game.players.find((entry) => entry.id === player.id)
        if (gamePlayer) gamePlayer.connected = false
      }
      if (room.hostId === player.id) reassignHost(room)
      advanceInactiveTurns(room)
      skipDisconnectedChoices(room)
      sendGame(room)
    })
  }

  function requirePlaying(room) {
    if (!room.game || !['playing', 'awaitingSubmissions'].includes(room.game.phase)) throw error('GAME_NOT_ACTIVE', 'This game is not accepting actions right now.')
    return room.game
  }

  function requireCurrentTurn(game, player) {
    if (game.phase !== 'playing') throw error('NOT_PLAYING', 'The game is not currently accepting turns.')
    if (game.currentPlayerId !== player.id) throw error('NOT_YOUR_TURN', 'Wait for your turn before taking an action.')
  }

  function takeTurn(room) {
    const game = room.game
    game.turnsTaken += 1
    game.updatedAt = now()
    if (game.turnsTaken >= ACTIONS_PER_PLAYER * game.players.length) {
      game.currentPlayerId = null
      game.phase = 'awaitingSubmissions'
      maybeBeginResolution(room)
    } else {
      game.currentPlayerId = game.turnOrder[game.turnsTaken % game.players.length]
      advanceInactiveTurns(room)
    }
  }

  function advanceInactiveTurns(room) {
    const game = room.game
    if (!game || game.phase !== 'playing') return
    const maximumTurns = ACTIONS_PER_PLAYER * game.players.length
    let skipped = 0
    while (game.turnsTaken < maximumTurns) {
      const currentPlayer = getCurrentPlayer(game)
      if (!currentPlayer || currentPlayer.connected) break
      appendHistory(game, { type: 'pass', playerId: currentPlayer.id, playerName: currentPlayer.name, automatic: true, reason: 'disconnected' })
      game.turnsTaken += 1
      skipped += 1
      game.currentPlayerId = game.turnsTaken < maximumTurns ? game.turnOrder[game.turnsTaken % game.players.length] : null
    }
    if (game.turnsTaken >= maximumTurns) {
      game.currentPlayerId = null
      game.phase = 'awaitingSubmissions'
      maybeBeginResolution(room)
    }
    if (skipped) game.updatedAt = now()
  }

  function skipDisconnectedChoices(room) {
    const game = room.game
    if (!game || !['directorChoice', 'chairmanChoice'].includes(game.phase)) return
    while (game.choiceIndex < game.choiceQueue.length) {
      const choice = game.choiceQueue[game.choiceIndex]
      const player = game.players.find((entry) => entry.id === choice.playerId)
      if (player?.connected) break
      game.choiceIndex += 1
    }
    if (game.choiceIndex < game.choiceQueue.length) return
    if (game.phase === 'directorChoice') beginChairmanChoices(room)
    else finalizeResolution(room)
  }

  function maybeBeginResolution(room) {
    const game = room.game
    if (!game || game.turnsTaken !== ACTIONS_PER_PLAYER * game.players.length || game.players.some((player) => !player.submitted)) return
    beginResolution(room)
  }

  function beginResolution(room) {
    const game = room.game
    game.phase = 'directorChoice'
    game.selectedDirectorRemovals = []
    game.selectedChairmanRemovals = []
    const removed = new Set()
    const directorQueue = game.players.flatMap((player) => {
      const options = STOCKS.flatMap((stock) => game.governance[stock.id].directorId === player.id ? [{ stockId: stock.id, stockName: stock.name, cards: game.hands[game.players.indexOf(player)].filter((card) => card.stockId === stock.id && !removed.has(card.id)) }] : []).filter((entry) => entry.cards.length)
      return options.length ? [{ playerId: player.id, role: 'Director', options }] : []
    })
    game.choiceQueue = directorQueue
    game.choiceIndex = 0
    if (directorQueue.length) {
      skipDisconnectedChoices(room)
      return
    }
    beginChairmanChoices(room)
  }

  function beginChairmanChoices(room) {
    const game = room.game
    game.phase = 'chairmanChoice'
    const removed = new Set(game.selectedDirectorRemovals)
    const chairmanQueue = game.players.flatMap((player) => {
      const options = STOCKS.flatMap((stock) => {
        if (game.governance[stock.id].chairmanId !== player.id) return []
        const cards = game.hands.flat()
          .filter((card) => card.stockId === stock.id && !removed.has(card.id))
          .map((card) => {
            const ownerIndex = game.hands.findIndex((hand) => hand.some((heldCard) => heldCard.id === card.id))
            const owner = ownerIndex >= 0 ? game.players[ownerIndex] : null
            return { ...card, ownerId: owner?.id || null, ownerName: owner?.name || null }
          })
        return cards.length ? [{ stockId: stock.id, stockName: stock.name, cards }] : []
      })
      return options.length ? [{ playerId: player.id, role: 'Chairman', options }] : []
    })
    game.choiceQueue = chairmanQueue
    game.choiceIndex = 0
    if (chairmanQueue.length) {
      skipDisconnectedChoices(room)
      return
    }
    finalizeResolution(room)
  }
  function chooseResolutionCards(room, player, selections, phase) {
    const game = room.game
    if (!game || game.phase !== phase) throw error('NO_PENDING_CHOICE', 'There is no card-removal choice pending.')
    const current = game.choiceQueue[game.choiceIndex]
    if (!current || current.playerId !== player.id) throw error('NOT_YOUR_CHOICE', 'This governance choice belongs to another player.')
    if (!selections || typeof selections !== 'object' || Array.isArray(selections)) throw error('INVALID_SELECTION', 'Choose a valid card or keep all for each listed company.')
    const existing = new Set([...game.selectedDirectorRemovals, ...game.selectedChairmanRemovals])
    for (const option of current.options) {
      const cardId = selections[option.stockId]
      if (cardId === undefined || cardId === null) continue
      if (typeof cardId !== 'string' || existing.has(cardId) || !option.cards.some((card) => card.id === cardId)) throw error('INVALID_SELECTION', 'A selected card is unavailable or does not match that company.')
      existing.add(cardId)
      if (phase === 'directorChoice') game.selectedDirectorRemovals.push(cardId)
      else game.selectedChairmanRemovals.push(cardId)
    }
    game.choiceIndex += 1
    if (game.choiceIndex >= game.choiceQueue.length) {
      if (phase === 'directorChoice') beginChairmanChoices(room)
      else finalizeResolution(room)
    } else skipDisconnectedChoices(room)
    game.updatedAt = now()
  }

  function finalizeResolution(room) {
    const game = room.game
    const removed = new Set([...game.selectedDirectorRemovals, ...game.selectedChairmanRemovals])
    const totals = aggregateMovements(game.hands, removed)
    const changes = []
    game.companies = game.companies.map((company) => {
      const previous = company.price
      const opening = company.opening
      const price = Math.max(0, opening + totals[company.id])
      changes.push({ stockId: company.id, name: company.name, opening, previous, movement: totals[company.id], closing: price })
      return { ...company, previous, price, supply: Math.max(0, company.supply - 5000) }
    })
    game.resolution = { changes, removedCardIds: [...removed], revealedCardCount: game.hands.flat().length, unusedDeckCount: game.resolutionDeckCount }
    game.phase = game.round === MAX_ROUNDS ? 'finished' : 'resolution'
    room.status = game.phase === 'finished' ? 'finished' : 'resolution'
    game.finishedAt = game.phase === 'finished' ? now() : null
    if (game.phase === 'finished') {
      const standings = game.players.map((player) => ({ id: player.id, name: player.name, netWorth: player.cash + playerPortfolioValue(game, player) })).sort((a, b) => b.netWorth - a.netWorth)
      game.winnerId = standings[0]?.id || null
      game.resolution.standings = standings
      sendGame(room, 'gameEnded')
    } else {
      game.resolutionReadyAt = now() + resolutionDelayMs
      sendGame(room, 'roundUpdated')
      room.resolutionTimer = setTimeout(() => {
        if (rooms.get(room.code) !== room || room.status !== 'resolution') return
        room.resolutionTimer = null
        if (!room.players.some((player) => player.connected)) return
        beginNextRound(room)
        sendGame(room, 'roundUpdated')
      }, resolutionDelayMs)
      room.resolutionTimer.unref?.()
    }
    room.updatedAt = now()
  }

  function beginNextRound(room) {
    const game = room.game
    game.round += 1
    game.turnsTaken = 0
    game.turnOrder = clockwisePlayerOrder(game.round, game.players)
    game.currentPlayerId = game.turnOrder[0]
    for (const company of game.companies) company.opening = company.price
    if (game.round <= 3) for (const player of game.players) player.cash += ROUND_START_CASH
    const dealt = dealHands(game.round, game.players.length)
    game.hands = dealt.hands
    game.resolutionDeckCount = dealt.resolutionDeckCount
    game.players.forEach((player) => { player.submitted = true })
    game.governance = calculateGovernance(game.players, game.turnOrder, game.chairmanReachedAt)
    game.resolution = null
    game.resolutionReadyAt = null
    game.choiceQueue = []
    game.choiceIndex = 0
    game.selectedDirectorRemovals = []
    game.selectedChairmanRemovals = []
    game.phase = 'playing'
    room.status = 'playing'
    room.updatedAt = now()
    advanceInactiveTurns(room)
  }

  function reassignHost(room) {
    const nextHost = room.players.find((player) => player.connected)
    if (nextHost) room.hostId = nextHost.id
    else if (room.players.length) room.hostId = room.players[0].id
  }

  function leavePlayer(room, player, explicit = false) {
    if (room.status === 'waiting') {
      room.players = room.players.filter((entry) => entry.id !== player.id)
      if (room.hostId === player.id) reassignHost(room)
      if (!room.players.length) rooms.delete(room.code)
    } else {
      const gamePlayer = room.game.players.find((entry) => entry.id === player.id)
      if (gamePlayer) { gamePlayer.connected = false; gamePlayer.left = true }
      player.connected = false
      player.left = true
      player.socketId = null
      if (room.hostId === player.id) reassignHost(room)
    }
    room.updatedAt = now()
    if (room.game) {
      advanceInactiveTurns(room)
      skipDisconnectedChoices(room)
    }
    sendGame(room)
    if (explicit && room.status === 'waiting' && room.players.length === 0) rooms.delete(room.code)
  }

  function cleanup() {
    for (const [code, room] of rooms) {
      const ttl = room.status === 'finished' ? FINISHED_TTL : ROOM_IDLE_TTL
      if (now() - room.updatedAt > ttl) {
        clearTimeout(room.resolutionTimer)
        rooms.delete(code)
      }
    }
  }

  const cleanupTimer = setInterval(cleanup, cleanupIntervalMs)
  cleanupTimer.unref?.()

  return {
    attachSocket,
    rooms,
    cleanup,
    close() {
      clearInterval(cleanupTimer)
      for (const room of rooms.values()) clearTimeout(room.resolutionTimer)
    },
    getRoom(code) { return rooms.get(code) },
  }
}
