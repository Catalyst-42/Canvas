const express = require('express');
const path = require('path');

const { pool } = require('./database');
const { WIDTH, HEIGHT } = require('./canvas');

const router = express.Router();

if (process.env.SERVE_STATIC == 'true') {
    router.use(express.static(path.join(__dirname, '..', 'public')));

    router.get('/', (req, res) => {
        res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
    });
}

router.get('/api/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({
            status: 'ok',
            database: 'connected'
        });
    } catch {
        res.status(503).json({
            status: 'error',
            database: 'disconnected'
        });
    }
});

router.get('/api/config', (req, res) => {
    res.json({
        width: WIDTH,
        height: HEIGHT
    });
});

module.exports = router;
