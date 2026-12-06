"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const dotenv_1 = __importDefault(require("dotenv"));
const crypto_1 = __importDefault(require("crypto"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const promise_1 = __importDefault(require("mysql2/promise"));
dotenv_1.default.config();
const JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 16) {
    console.error('JWT_SECRET must be set in backend/.env (16+ characters).');
    process.exit(1);
}
const MAX_AMOUNT = 10000000; // per-transaction limit
const app = (0, express_1.default)();
app.use((0, helmet_1.default)());
app.use((0, cors_1.default)({
    origin: (process.env.FRONTEND_ORIGIN || 'http://localhost:5173').split(','),
}));
app.use(express_1.default.json({ limit: '10kb' }));
const pool = promise_1.default.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'nexabank',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'nexabank',
    socketPath: process.env.DB_SOCKET || undefined,
    // Set DB_SSL=true for remote databases (e.g. AWS RDS).
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    connectionLimit: 10,
    waitForConnections: true,
});
class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
/** Parse a money value to a string with exactly 2 decimals, or throw. */
function parseAmount(value) {
    const s = String(value ?? '').trim();
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) {
        throw new HttpError(400, 'Enter a valid amount (max 2 decimal places)');
    }
    const n = Number(s);
    if (n <= 0)
        throw new HttpError(400, 'Amount must be greater than zero');
    if (n > MAX_AMOUNT) {
        throw new HttpError(400, `Amount cannot exceed ${MAX_AMOUNT.toLocaleString('en-IN')}`);
    }
    return n.toFixed(2);
}
function signToken(userId) {
    return jsonwebtoken_1.default.sign({ sub: userId }, JWT_SECRET, { expiresIn: '8h' });
}
function auth(req, _res, next) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    try {
        const payload = jsonwebtoken_1.default.verify(token, JWT_SECRET);
        req.userId = Number(payload.sub);
        next();
    }
    catch {
        next(new HttpError(401, 'Please sign in again'));
    }
}
const authLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts. Try again in a few minutes.' },
});
function newAccountNumber() {
    return '10' + crypto_1.default.randomInt(0, 1e10).toString().padStart(10, '0');
}
app.get('/api/health', async (_req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ok', database: 'connected' });
    }
    catch {
        res.status(503).json({ status: 'degraded', database: 'unavailable' });
    }
});
app.post('/api/auth/register', authLimiter, wrap(async (req, res) => {
    const fullName = String(req.body.fullName ?? '').trim();
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');
    if (fullName.length < 2 || fullName.length > 120)
        throw new HttpError(400, 'Enter your full name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190)
        throw new HttpError(400, 'Enter a valid email');
    if (password.length < 8 || password.length > 72)
        throw new HttpError(400, 'Password must be 8–72 characters');
    const hash = await bcryptjs_1.default.hash(password, 10);
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [r] = await conn.query('INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)', [fullName, email, hash]);
        const userId = r.insertId;
        for (const type of ['checking', 'savings']) {
            await conn.query('INSERT INTO accounts (user_id, account_number, account_type, balance, currency) VALUES (?, ?, ?, 0, ?)', [userId, newAccountNumber(), type, 'INR']);
        }
        await conn.commit();
        res.status(201).json({ token: signToken(userId), user: { id: userId, fullName, email } });
    }
    catch (e) {
        await conn.rollback();
        if (e.code === 'ER_DUP_ENTRY')
            throw new HttpError(409, 'An account with this email already exists');
        throw e;
    }
    finally {
        conn.release();
    }
}));
app.post('/api/auth/login', authLimiter, wrap(async (req, res) => {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');
    const [rows] = await pool.query('SELECT id, full_name, email, password_hash FROM users WHERE email = ?', [email]);
    const u = rows[0];
    const ok = u ? await bcryptjs_1.default.compare(password, u.password_hash) : false;
    if (!ok)
        throw new HttpError(401, 'Incorrect email or password');
    res.json({ token: signToken(u.id), user: { id: u.id, fullName: u.full_name, email: u.email } });
}));
app.get('/api/auth/me', auth, wrap(async (req, res) => {
    const [rows] = await pool.query('SELECT id, full_name, email FROM users WHERE id = ?', [
        req.userId,
    ]);
    if (!rows[0])
        throw new HttpError(401, 'Please sign in again');
    res.json({ id: rows[0].id, fullName: rows[0].full_name, email: rows[0].email });
}));
// ---------- Accounts & transactions ----------
app.get('/api/accounts', auth, wrap(async (req, res) => {
    const [rows] = await pool.query(`SELECT id, account_number AS accountNumber, account_type AS accountType, balance, currency
       FROM accounts WHERE user_id = ? ORDER BY id`, [req.userId]);
    res.json(rows.map((r) => ({ ...r, balance: Number(r.balance) })));
}));
app.get('/api/transactions', auth, wrap(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const [rows] = await pool.query(`SELECT t.id, t.account_id AS accountId, a.account_type AS accountType, t.description,
              t.amount, t.type, t.kind, t.status, t.balance_after AS balanceAfter, t.created_at AS createdAt
       FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE t.user_id = ?
       ORDER BY t.created_at DESC, t.id DESC LIMIT ?`, [req.userId, limit]);
    res.json(rows.map((r) => ({
        ...r,
        amount: Number(r.amount),
        balanceAfter: r.balanceAfter === null ? null : Number(r.balanceAfter),
    })));
}));
async function withTx(fn) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const result = await fn(conn);
        await conn.commit();
        return result;
    }
    catch (e) {
        await conn.rollback();
        throw e;
    }
    finally {
        conn.release();
    }
}
async function lockOwnAccount(conn, accountId, userId) {
    const [rows] = await conn.query('SELECT id, balance FROM accounts WHERE id = ? AND user_id = ? FOR UPDATE', [accountId, userId]);
    if (!rows[0])
        throw new HttpError(404, 'Account not found');
    return rows[0];
}
function moneyRoute(kind) {
    return wrap(async (req, res) => {
        const userId = req.userId;
        const accountId = Number(req.params.id);
        const amount = parseAmount(req.body.amount);
        const note = String(req.body.description ?? '').trim().slice(0, 120);
        const result = await withTx(async (conn) => {
            const acct = await lockOwnAccount(conn, accountId, userId);
            const delta = kind === 'deposit' ? amount : `-${amount}`;
            const [[{ next }]] = await conn.query('SELECT ? + ? AS next', [acct.balance, delta]);
            if (Number(next) < 0)
                throw new HttpError(400, 'Insufficient balance');
            await conn.query('UPDATE accounts SET balance = ? WHERE id = ?', [next, accountId]);
            await conn.query(`INSERT INTO transactions (user_id, account_id, description, amount, type, kind, status, balance_after)
         VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)`, [
                userId,
                accountId,
                note || (kind === 'deposit' ? 'Cash deposit' : 'Cash withdrawal'),
                amount,
                kind === 'deposit' ? 'credit' : 'debit',
                kind,
                next,
            ]);
            return Number(next);
        });
        res.status(201).json({ status: 'completed', amount: Number(amount), balance: result });
    });
}
app.post('/api/accounts/:id/deposit', auth, moneyRoute('deposit'));
app.post('/api/accounts/:id/withdraw', auth, moneyRoute('withdrawal'));
app.post('/api/transfers', auth, wrap(async (req, res) => {
    const userId = req.userId;
    const fromId = Number(req.body.fromAccountId);
    const toNumber = String(req.body.toAccountNumber ?? '').trim();
    const amount = parseAmount(req.body.amount);
    const note = String(req.body.description ?? '').trim().slice(0, 120);
    if (!fromId || !/^\d{6,32}$/.test(toNumber))
        throw new HttpError(400, 'Invalid transfer details');
    await withTx(async (conn) => {
        const [dest] = await conn.query('SELECT id, user_id FROM accounts WHERE account_number = ?', [toNumber]);
        if (!dest[0])
            throw new HttpError(404, 'Destination account not found');
        const toId = dest[0].id;
        if (toId === fromId)
            throw new HttpError(400, 'Choose a different destination account');
        // Lock in id order to avoid deadlocks.
        const [locked] = await conn.query('SELECT id, user_id, balance FROM accounts WHERE id IN (?, ?) ORDER BY id FOR UPDATE', [fromId, toId]);
        const from = locked.find((a) => a.id === fromId);
        const to = locked.find((a) => a.id === toId);
        if (!from || from.user_id !== userId)
            throw new HttpError(404, 'Account not found');
        const [[{ fromNext, toNext }]] = await conn.query('SELECT ? - ? AS fromNext, ? + ? AS toNext', [from.balance, amount, to.balance, amount]);
        if (Number(fromNext) < 0)
            throw new HttpError(400, 'Insufficient balance');
        await conn.query('UPDATE accounts SET balance = ? WHERE id = ?', [fromNext, fromId]);
        await conn.query('UPDATE accounts SET balance = ? WHERE id = ?', [toNext, toId]);
        const ins = `INSERT INTO transactions (user_id, account_id, description, amount, type, kind, status, balance_after)
                   VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)`;
        await conn.query(ins, [userId, fromId, note || 'Transfer sent', amount, 'debit', 'transfer_out', fromNext]);
        await conn.query(ins, [to.user_id, toId, note || 'Transfer received', amount, 'credit', 'transfer_in', toNext]);
    });
    res.status(201).json({ status: 'completed', amount: Number(amount) });
}));
// ---------- Errors ----------
app.use((req, _res, next) => next(new HttpError(404, `Not found: ${req.method} ${req.path}`)));
app.use((err, _req, res, _next) => {
    if (err instanceof HttpError)
        return res.status(err.status).json({ error: err.message });
    if (err?.type === 'entity.parse.failed')
        return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
// ---------- Schema bootstrap (idempotent) ----------
async function ensureSchema() {
    await pool.query(`CREATE TABLE IF NOT EXISTS users (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(190) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS accounts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    account_number VARCHAR(32) NOT NULL UNIQUE,
    account_type ENUM('checking','savings') NOT NULL,
    balance DECIMAL(15,2) NOT NULL DEFAULT 0,
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS transactions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    account_id BIGINT NOT NULL,
    description VARCHAR(255) NOT NULL,
    amount DECIMAL(15,2) NOT NULL,
    type ENUM('debit','credit') NOT NULL,
    kind ENUM('deposit','withdrawal','transfer_in','transfer_out','other') NOT NULL DEFAULT 'other',
    status ENUM('pending','completed','failed') NOT NULL DEFAULT 'completed',
    balance_after DECIMAL(15,2) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id),
    INDEX idx_transactions_account_date (account_id, created_at)
  )`);
    // Upgrade tables created by the original schema.
    const [cols] = await pool.query(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transactions'`);
    const have = new Set(cols.map((c) => c.COLUMN_NAME));
    if (!have.has('kind')) {
        await pool.query(`ALTER TABLE transactions ADD COLUMN kind ENUM('deposit','withdrawal','transfer_in','transfer_out','other') NOT NULL DEFAULT 'other'`);
    }
    if (!have.has('balance_after')) {
        await pool.query('ALTER TABLE transactions ADD COLUMN balance_after DECIMAL(15,2) NULL');
    }
}
const port = Number(process.env.PORT || 4000);
ensureSchema()
    .then(() => app.listen(port, '0.0.0.0', () => console.log(`NexaBank API listening on ${port}`)))
    .catch((e) => {
    console.error('Database setup failed:', e.message);
    console.error('Check DB_USER / DB_PASSWORD / DB_NAME in backend/.env and that the database exists.');
    process.exit(1);
});
