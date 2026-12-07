require('dotenv').config();

const express = require('express');
const http = require('http');
const path = require('path');

const { Server } = require('socket.io');

const routes = require('./src/routes');
const { canvas, WIDTH, HEIGHT, setPixel, getPixel, expandBrush } = require('./src/canvas');
const { decodePaintMessage, UPDATE_RECORD_SIZE } = require('./src/protocol');
const { pool, initializeDatabase, upsertPixels, deletePixels, insertHistory } = require('./src/database');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });

const PORT = Number(process.env.PORT);
const HOST = process.env.HOST;
const BASE_PATH = process.env.BASE_PATH;

const state = {
  paintQueue: [],
  flushRunning: false,
  flushTimer: null,
  retryDelay: 250,
  retryAfter: 0,
  shuttingDown: false,
  shutdownPromise: null,
};

async function flushPaintQueue() {
  if (state.flushRunning || state.paintQueue.length === 0 || Date.now() < state.retryAfter)
    return;

  state.flushRunning = true;
  const batch = state.paintQueue.splice(0, 10_000);
  let client = null;

  try {
    const pixelChanges = new Map();
    const history = [];

    for (const point of batch) {
      expandBrush(point, pixelChanges);
      history.push({
        timestamp: Date.now(),
        x: point.x,
        y: point.y,
        color: point.color,
        size: point.size
      });
    }

    const changed = []
    const black = [];

    for (const pixel of pixelChanges.values()) {
      const current = getPixel(pixel.x, pixel.y);
      if (current.r === pixel.r && current.g === pixel.g && current.b === pixel.b)
        continue;

      if (pixel.r === 0 && pixel.g === 0 && pixel.b === 0)
        black.push(pixel);
      else
        changed.push(pixel);
    }

    client = await pool.connect();

    await client.query('BEGIN');

    await upsertPixels(changed, client);
    await deletePixels(black, client);
    await insertHistory(history, client);

    await client.query('COMMIT');

    const updates = changed.concat(black);

    for (const pixel of updates)
      setPixel(pixel.x, pixel.y, pixel.r, pixel.g, pixel.b);

    if (updates.length > 0) {
      const buffer = Buffer.alloc(updates.length * UPDATE_RECORD_SIZE);
      let offset = 0;

      for (const pixel of updates) {
        buffer[offset++] = pixel.x;
        buffer[offset++] = pixel.y;
        buffer[offset++] = pixel.r;
        buffer[offset++] = pixel.g;
        buffer[offset++] = pixel.b;
      }

      io.emit('canvas:update', buffer);
    }

    state.retryDelay = 250;
    state.retryAfter = 0;

  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      }
      catch { }
    }

    state.paintQueue.unshift(...batch);
    state.retryAfter = Date.now() + state.retryDelay;
    state.retryDelay = Math.min(state.retryDelay * 2, 10000);

    console.error('Database batch failed:', error.message);
  } finally {
    if (client)
      client.release();

    state.flushRunning = false;
  }
}

// API routes
// Canvas routes
app.use(BASE_PATH, routes);

// Static files and main page
if (process.env.SERVE_STATIC == 'true') {
    app.use(BASE_PATH, express.static(path.join(__dirname, 'public')));
    // Serve main HTML file at the root of the subroute
    app.get(BASE_PATH, (req, res) => {
        res.sendFile(path.join(__dirname, 'public', 'index.html'));
    });
}

// Socket.IO connection (without API prefix)
io.on('connection', socket => {
    return socket.disconnect(true);

  socket.emit('canvas:init', Buffer.from(canvas));

  socket.on('canvas:paint', payload => {
    if (state.shuttingDown)
      return;

    const points = decodePaintMessage(payload);

    if (!points)
      return socket.emit('canvas:error', { message: 'Invalid paint message' });

    if (state.paintQueue.length + points.length > 100_000)
      return socket.emit('canvas:error', { message: 'Paint queue is full' });

    for (const point of points)
      state.paintQueue.push(point);
  });
});

// Lifecycle
async function start() {
  await initializeDatabase();
  state.flushTimer = setInterval(flushPaintQueue, 50);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  console.log(`Server available at http://${HOST}:${PORT}${BASE_PATH}/api`);
}

async function shutdown(signal) {
  if (state.shutdownPromise)
    return state.shutdownPromise;

  state.shutdownPromise = (async () => {
    console.log(`Shutting down...`);

    state.shuttingDown = true;

    if (state.flushTimer)
      clearInterval(state.flushTimer);

    await new Promise(resolve => io.close(resolve));
    const deadline = Date.now() + 30_000;

    while ((state.paintQueue.length > 0 || state.flushRunning) && Date.now() < deadline) {
      if (!state.flushRunning && state.paintQueue.length > 0)
        await flushPaintQueue();

      if (state.paintQueue.length > 0 || state.flushRunning) {
        await new Promise(r => setTimeout(r, state.retryAfter > Date.now() ? Math.min(state.retryAfter - Date.now(), 500) : 50));
      }
    }

    if (state.paintQueue.length > 0)
      console.error(`Shutdown with ${state.paintQueue.length} unpersisted operations`);

    await pool.end();
    process.exit(0);
  })();

  return state.shutdownPromise;
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch(async error => {
  console.error('Failed to start Canvas:', error);
  await pool.end();

  process.exit(1);
});
