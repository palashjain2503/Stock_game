
import express from 'express'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import { createRoomService } from './room-service.js'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '16kb' }))

const port = Number(process.env.PORT) || 3001
const production = process.env.NODE_ENV === 'production'

const allowedOrigins = (process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

const allowCapacitor = process.env.ALLOW_CAPACITOR_ORIGIN === 'true'

if (production && allowedOrigins.length === 0) {
  throw new Error('Set FRONTEND_ORIGIN before starting in production.')
}

function originAllowed(origin) {
  if (!origin) return !production
  if (allowedOrigins.includes(origin)) return true

  if (
    allowCapacitor &&
    ['capacitor://localhost', 'http://localhost', 'https://localhost'].includes(origin)
  ) return true

  if (!production && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return true
  }

  return false
}

app.get('/healthz', (req, res) =>
  res.status(200).json({ ok: true, service: 'stock-game-api' })
)

app.get('/api/health', (req, res) =>
  res.status(200).json({ ok: true, service: 'stock-game-api' })
)

// Serve the React frontend in production
if (production) {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  const frontendDist = resolve(currentDir, '../../dist')

  app.use(express.static(frontendDist))

  // Support React frontend routes
  app.get(/.*/, (req, res) => {
    res.sendFile(resolve(frontendDist, 'index.html'))
  })
}

const server = createServer(app)

const io = new Server(server, {
  cors: {
    origin(origin, callback) {
      const allowed = originAllowed(origin)
      callback(allowed ? null : new Error('Origin is not allowed'), allowed)
    },
    methods: ['GET', 'POST'],
    credentials: false,
  },

  allowRequest(request, callback) {
    const origin = request.headers.origin
    callback(null, originAllowed(origin))
  },

  pingInterval: 25000,
  pingTimeout: 20000,
  maxHttpBufferSize: 64 * 1024,
})

const rooms = createRoomService(io)
io.on('connection', rooms.attachSocket)

server.listen(port, '0.0.0.0', () => {
  console.log(`Stock game server listening on 0.0.0.0:${port}`)
})

function shutdown() {
  rooms.close()
  io.close(() => server.close(() => process.exit(0)))
  setTimeout(() => process.exit(1), 5000).unref()
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
