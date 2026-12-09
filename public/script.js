// Constants
const PAINT_RECORD_SIZE = 6;
const UPDATE_RECORD_SIZE = 5;
const MAX_POINTS_PER_MESSAGE = 2_000;
const MAX_OUTBOUND_POINTS = 20_000;
const BASE_PATH = window.location.pathname.replace(/\/$/, '');

// DOM
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d', { alpha: false });

const colorInputA = document.getElementById('colorA');
const colorInputB = document.getElementById('colorB');
const brushSizeInput = document.getElementById('brushSize');
const sizeValue = document.getElementById('sizeValue');
const swatches = document.querySelectorAll('.color-swatch');

// State
let WIDTH;
let HEIGHT;

let socket;
let image;

let initialized = false;
let dirty = false;
let isDrawing = false;
let lastPos = null;

let drawingColorA = '#FFF1E8';
let drawingColorB = '#000000';
let currentColor = drawingColorA;

const outbound = [];

// Utilities
function hexToRgb(color) {
    return [
        parseInt(color.slice(1, 3), 16),
        parseInt(color.slice(3, 5), 16),
        parseInt(color.slice(5, 7), 16)
    ];
}

function pixelIndex(x, y) {
    return (y * WIDTH + x) * 4;
}

function setPixel(x, y, r, g, b) {
    const i = pixelIndex(x, y);
    image.data[i] = r;
    image.data[i + 1] = g;
    image.data[i + 2] = b;
    image.data[i + 3] = 255;
    dirty = true;
}

function getBytes(data) {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) {
        return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    return null;
}

// Network
async function initApp() {
    try {
        const response = await fetch(BASE_PATH + '/api/config');
        const config = await response.json();

        WIDTH = config.width;
        HEIGHT = config.height;

        canvas.width = WIDTH;
        canvas.height = HEIGHT;

        image = ctx.createImageData(WIDTH, HEIGHT);

        initPaletteUI();
        setupSocket();
        requestAnimationFrame(renderLoop);
    } catch (error) {
        console.error('Cant load canvas:', error);
    }
}

function setupSocket() {
    socket = io({
        path: `${BASE_PATH}/socket.io/`
    });

    socket.on('connect', () => { initialized = false; });
    socket.on('disconnect', () => { initialized = false; outbound.length = 0; });
    socket.on('canvas:init', initializeCanvas);
    socket.on('canvas:update', receiveUpdates);
    socket.on('canvas:error', error => { console.error('Canvas error:', error.message); });
}

function initializeCanvas(data) {
    const bytes = getBytes(data);
    if (!bytes || bytes.length != WIDTH * HEIGHT * 3) {
        console.error('Invalid canvas snapshot');
        return;
    }

    for (let i = 0, j = 0; i < bytes.length; i += 3, j += 4) {
        image.data[j] = bytes[i];
        image.data[j + 1] = bytes[i + 1];
        image.data[j + 2] = bytes[i + 2];
        image.data[j + 3] = 255;
    }

    initialized = true;
    dirty = true;
}

function receiveUpdates(data) {
    const bytes = getBytes(data);
    if (!bytes || bytes.length % UPDATE_RECORD_SIZE !== 0) return;

    for (let i = 0; i < bytes.length; i += UPDATE_RECORD_SIZE) {
        const x = bytes[i];
        const y = bytes[i + 1];

        if (x >= WIDTH || y >= HEIGHT)
            continue;

        setPixel(x, y, bytes[i + 2], bytes[i + 3], bytes[i + 4]);
    }
}

// Drawing
function getPixelFromPointer(event) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: Math.floor((event.clientX - rect.left) * WIDTH / rect.width),
        y: Math.floor((event.clientY - rect.top) * HEIGHT / rect.height)
    };
}

function addPoint(x, y, color, size) {
    if (outbound.length >= MAX_OUTBOUND_POINTS * PAINT_RECORD_SIZE)
        return;

    const [r, g, b] = hexToRgb(color);
    outbound.push(x, y, r, g, b, size);
}

function drawLine(x0, y0, x1, y1, color, size) {
    let x = x0;
    let y = y0;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let error = dx - dy;

    while (true) {
        addPoint(x, y, color, size);
        if (x == x1 && y == y1)
            break;

        const twiceError = 2 * error;

        if (twiceError > -dy) {
            error -= dy;
            x += sx;
        }

        if (twiceError < dx) {
            error += dx;
            y += sy;
        }
    }
}

function handleDraw(event) {
    if (!isDrawing || !initialized || !socket.connected)
        return;

    const { x, y } = getPixelFromPointer(event);

    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT)
        return;

    const size = Number(brushSizeInput.value);

    if (lastPos) {
        drawLine(lastPos.x, lastPos.y, x, y, currentColor, size);
    } else {
        addPoint(x, y, currentColor, size);
    }

    lastPos = { x, y };
}

function renderLoop() {
    if (dirty) {
        ctx.putImageData(image, 0, 0);
        dirty = false;

        if (initialized && !document.documentElement.classList.contains('app-ready')) {
            requestAnimationFrame(() => {
                document.documentElement.classList.add('app-ready');
            });
        }
    }

    requestAnimationFrame(renderLoop);
}

// UI
function initPaletteUI() {
    loadSettings();
    swatches.forEach(swatch => {
        swatch.style.backgroundColor = swatch.dataset.color;

        swatch.addEventListener('click', () => {
            setColorA(swatch.dataset.color);
        });

        swatch.addEventListener('contextmenu', event => {
            event.preventDefault();
            setColorB(swatch.dataset.color);
        });
    });

    setColorA(colorInputA.value.toUpperCase());
    setColorB(colorInputB.value.toUpperCase());
}

function setColorA(color) {
    colorInputA.value = color;
    swatches.forEach(swatch => {
        swatch.classList.toggle('active-a', swatch.dataset.color == color);
    });

    saveSettings();
}

function setColorB(color) {
    colorInputB.value = color;
    swatches.forEach(swatch => {
        swatch.classList.toggle('active-b', swatch.dataset.color == color);
    });

    saveSettings();
}

// Settings
function saveSettings() {
    try {
        localStorage.setItem('canvas:colorA', colorInputA.value);
        localStorage.setItem('canvas:colorB', colorInputB.value);
        localStorage.setItem('canvas:brushSize', brushSizeInput.value);
    } catch { }
}

function loadSettings() {
    try {
        const colorA = localStorage.getItem('canvas:colorA');
        const colorB = localStorage.getItem('canvas:colorB');
        const size = localStorage.getItem('canvas:brushSize');

        if (colorA) colorInputA.value = colorA;
        if (colorB) colorInputB.value = colorB;
        if (size) {
            brushSizeInput.value = size;
            sizeValue.textContent = size;
        }
    } catch { }
}

// Events
setInterval(() => {
    if (!socket || !socket.connected || !initialized || outbound.length == 0)
        return;

    const count = Math.min(
        outbound.length,
        MAX_POINTS_PER_MESSAGE * PAINT_RECORD_SIZE
    );
    const batch = Uint8Array.from(outbound.splice(0, count));
    socket.emit('canvas:paint', batch);
}, 40);

canvas.addEventListener('contextmenu', event => event.preventDefault());

canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 && event.button !== 2)
        return;

    if (!initialized || !socket.connected)
        return;

    canvas.setPointerCapture(event.pointerId);
    isDrawing = true;
    lastPos = null;
    drawingColorA = colorInputA.value.toUpperCase();
    drawingColorB = colorInputB.value.toUpperCase();
    currentColor = event.button == 2 ? drawingColorB : drawingColorA;

    handleDraw(event);
});

canvas.addEventListener('pointermove', handleDraw);

function stopDrawing() {
    isDrawing = false;
    lastPos = null;
}

canvas.addEventListener('pointerup', stopDrawing);
canvas.addEventListener('pointercancel', stopDrawing);
canvas.addEventListener('lostpointercapture', stopDrawing);

brushSizeInput.addEventListener('input', () => {
    sizeValue.textContent = brushSizeInput.value;
    saveSettings();
});

colorInputA.addEventListener('input', () => {
    setColorA(colorInputA.value.toUpperCase());
});

colorInputB.addEventListener('input', () => {
    setColorB(colorInputB.value.toUpperCase());
});

// Startup
document.addEventListener('DOMContentLoaded', initApp);
