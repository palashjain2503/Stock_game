import { useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'

const SESSION_KEY = 'marketfloor.multiplayer.session'
const configuredBackendUrl = import.meta.env.VITE_BACKEND_URL ||
  (import.meta.env.DEV ? 'http://127.0.0.1:3001' : window.location.origin)
let backendUrl = configuredBackendUrl
if (import.meta.env.PROD && configuredBackendUrl) {
  try { if (new URL(configuredBackendUrl).protocol !== 'https:') backendUrl = '' } catch { backendUrl = '' }
}
console.log("BACKEND URL:", backendUrl);
console.log("APP ORIGIN:", window.location.origin);

function readSession() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null') } catch { return null }
}

export function useMultiplayer() {
  const socketRef = useRef(null)
  const [connection, setConnection] = useState(backendUrl ? 'connecting' : 'misconfigured')
  const [room, setRoom] = useState(null)
  const [session, setSession] = useState(() => readSession())
  const [errorMessage, setErrorMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!backendUrl) return undefined
    const socket = io(backendUrl, {
      transports: import.meta.env.DEV ? ['polling'] : ['websocket', 'polling'],
      tryAllTransports: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      timeout: 10000,
    })
    socketRef.current = socket
    const updateRoom = (payload) => { if (payload?.room) setRoom(payload.room) }
    socket.on('connect', () => {
      setConnection('connected')
      const saved = readSession()
      if (!saved) return
      socket.emit('reconnectPlayer', saved, (response) => {
        if (response?.ok) {
          setSession(saved)
          setRoom(response.room)
          setErrorMessage('')
        } else {
          sessionStorage.removeItem(SESSION_KEY)
          setSession(null)
          setRoom(null)
          if (response?.message) setErrorMessage(response.message)
        }
      })
    })
    socket.on('disconnect', () => setConnection('disconnected'))
    socket.on('connect_error', () => setConnection('disconnected'))
    socket.on('roomUpdated', updateRoom)
    socket.on('gameStarted', updateRoom)
    socket.on('roundUpdated', updateRoom)
    socket.on('gameEnded', updateRoom)
    socket.on('gameError', (payload) => setErrorMessage(payload?.message || 'The server rejected that action.'))
    return () => { socket.removeAllListeners(); socket.disconnect(); socketRef.current = null }
  }, [])

  async function request(event, payload = {}) {
    const socket = socketRef.current
    if (!socket?.connected) {
      const result = { ok: false, code: 'SERVER_UNAVAILABLE', message: 'Connecting to the game server. Try again in a moment.' }
      setErrorMessage(result.message)
      return result
    }
    setBusy(true)
    setErrorMessage('')
    try {
      const response = await new Promise((resolve, reject) => {
        const timeoutId = setTimeout(() => reject(new Error('The server did not respond. Please try again.')), 12000)
        socket.emit(event, payload, (acknowledgement) => {
          clearTimeout(timeoutId)
          resolve(acknowledgement)
        })
      })
      if (response?.room) setRoom(response.room)
      if (response?.ok) setErrorMessage('')
      else setErrorMessage(response?.message || 'The server rejected that action.')
      return response || { ok: false, message: 'The server returned an empty response.' }
    } catch (requestError) {
      const result = { ok: false, message: requestError.message }
      setErrorMessage(result.message)
      return result
    } finally {
      setBusy(false)
    }
  }

  function saveSession(response) {
    const nextSession = { roomCode: response.room.code, playerId: response.playerId, reconnectToken: response.reconnectToken }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession))
    setSession(nextSession)
    setRoom(response.room)
  }

  async function createRoom(displayName) {
    const response = await request('createRoom', { displayName })
    if (response.ok) saveSession(response)
    return response
  }

  async function joinRoom(displayName, roomCode) {
    const response = await request('joinRoom', { displayName, roomCode })
    if (response.ok) saveSession(response)
    return response
  }

  async function leaveRoom() {
    const response = await request('leaveRoom')
    if (response.ok) {
      sessionStorage.removeItem(SESSION_KEY)
      setSession(null)
      setRoom(null)
    }
    return response
  }

  return {
    connection, room, session, errorMessage, busy, request, createRoom, joinRoom, leaveRoom,
    dismissError: () => setErrorMessage(''),
  }
}
