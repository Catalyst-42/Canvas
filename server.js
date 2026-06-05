const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = 8082;

const WIDTH = 256;
const HEIGHT = 192;

const DEFAULT_COLOR = '#000000';

const DATA_DIRECTORY = './data';
const SAVE_FILE = './data/canvas.json';
const HISTORY_FILE = './data/history.jsonl';

let canvas;

// Load state
if (!fs.existsSync(DATA_DIRECTORY)) {
  fs.mkdirSync(DATA_DIRECTORY, { recursive: true });
  console.log('Created data directory:', DATA_DIRECTORY);
}

if (fs.existsSync(SAVE_FILE)) {
  canvas = JSON.parse(fs.readFileSync(SAVE_FILE));
  console.log('Canvas loaded');
} else {
  canvas = Array(WIDTH).fill().map(() => Array(HEIGHT).fill(DEFAULT_COLOR));
  console.log('New canvas created');
}

async function saveCanvas() {
  try {
    await fs.promises.writeFile(SAVE_FILE, JSON.stringify(canvas));
  } catch (err) {
    console.error('Failed to save canvas:', err);
  }
}

// History batching
const historyQueue = [];
function queueHistory(entry) {
  historyQueue.push(entry);
}

async function flushHistory() {
  if (historyQueue.length === 0) return;
  const items = historyQueue.splice(0, historyQueue.length);
  const toWrite = items.map(e => JSON.stringify(e)).join('\n') + '\n';
  try {
    await fs.promises.appendFile(HISTORY_FILE, toWrite);
  } catch (err) {
    console.error('Failed to append history:', err);
  }
}

const paintQueue = [];
let isFlushing = false;

app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(__dirname + '/index.html');
});

io.on('connection', (socket) => {
  socket.emit('init', canvas);
  socket.on('paint', (payload) => {
    // Payload can be: { x,y,color,size } or { points: [...] }
    const items = [];
    if (payload && Array.isArray(payload.points)) {
      for (const p of payload.points) items.push(p);
    } else if (Array.isArray(payload)) {
      for (const p of payload) items.push(p);
    } else if (payload && typeof payload.x === 'number') {
      items.push(payload);
    }

    for (const it of items) {
      paintQueue.push(it);
    }
  });
});

// Flush queue
setInterval(async () => {
  if (isFlushing) return;
  if (paintQueue.length === 0) return;
  isFlushing = true;
  const batch = paintQueue.splice(0, paintQueue.length);
  const updates = [];

  for (const item of batch) {
    const px = item.x;
    const py = item.y;
    const color = item.color;
    const size = item.size || 1;
    const radius = Math.floor(size / 2);

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const nx = px + dx;
        const ny = py + dy;
        if (nx >= 0 && nx < WIDTH && ny >= 0 && ny < HEIGHT) {
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist <= radius && canvas[nx][ny] !== color) {
            canvas[nx][ny] = color;
            updates.push({ x: nx, y: ny, color });
          }
        }
      }
    }

    queueHistory({ timestamp: Date.now(), x: px, y: py, color, size });
  }

  if (updates.length > 0) {
    io.emit('updates', updates);
    saveCanvas();
    flushHistory();
  }

  isFlushing = false;
}, 50);

server.listen(PORT, 'localhost', () => {
  console.log(`Server on http://localhost:${PORT}`);
});
