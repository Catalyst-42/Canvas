const { Pool } = require('pg');
const { hexToRgb, setPixel } = require('./canvas');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DB_POOL_SIZE),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});

async function initializeDatabase() {
    const { rows } = await pool.query('SELECT x, y, color FROM canvas');

    for (const row of rows) {
        const [r, g, b] = hexToRgb(row.color.trim());
        setPixel(row.x, row.y, r, g, b);
    }

    console.log(`Loaded ${rows.length} pixels`);
}

async function upsertPixels(pixels, client) {
    if (pixels.length == 0) return;
    const xs = [];
    const ys = [];
    const colors = [];

    for (const p of pixels) {
        xs.push(p.x);
        ys.push(p.y);
        colors.push(p.color);
    }

    await client.query(`
        INSERT INTO canvas (x, y, color)
        SELECT * FROM UNNEST($1::smallint[], $2::smallint[], $3::char(7)[])
        ON CONFLICT (x, y) DO UPDATE SET color = EXCLUDED.color
    `, [xs, ys, colors]);
}

async function deletePixels(pixels, client) {
    if (pixels.length == 0) return;

    const xs = [];
    const ys = [];

    for (const p of pixels) {
        xs.push(p.x);
        ys.push(p.y);
    }

    await client.query(`
        DELETE FROM canvas p
        USING UNNEST($1::smallint[], $2::smallint[]) AS v(x, y)
        WHERE p.x = v.x AND p.y = v.y
    `, [xs, ys]);
}

async function insertHistory(entries, client) {
    if (entries.length == 0) return;

    const timestamps = [];
    const xs = [];
    const ys = [];
    const colors = [];
    const sizes = [];

    for (const e of entries) {
        timestamps.push(e.timestamp);
        xs.push(e.x);
        ys.push(e.y);
        colors.push(e.color);
        sizes.push(e.size);
    }

    await client.query(`
        INSERT INTO history (painted_at, x, y, color, brush_size)
        SELECT * FROM UNNEST($1::bigint[], $2::smallint[], $3::smallint[], $4::char(7)[], $5::smallint[])
    `, [timestamps, xs, ys, colors, sizes]);
}

module.exports = {
    pool,
    initializeDatabase,
    upsertPixels,
    deletePixels,
    insertHistory,
};
