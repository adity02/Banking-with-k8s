import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import mysql, { PoolConnection } from 'mysql2/promise';

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 16) {
  console.error('JWT_SECRET must be set in backend/.env (16+ characters).');
  process.exit(1);
}

const MAX_AMOUNT = 10_000_000; // per-transaction limit

const app = express();
app.use(helmet());
app.use(
  cors({
    origin: (process.env.FRONTEND_ORIGIN || 'http://localhost:5173').split(','),
  })
);
app.use(express.json({ limit: '10kb' }));

const pool = mysql.createPool({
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
  constructor(public status: number, message: string) {
    super(message);
  }
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

/** Parse a money value to a string with exactly 2 decimals, or throw. */
function parseAmount(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) {
    throw new HttpError(400, 'Enter a valid amount (max 2 decimal places)');
  }
  const n = Number(s);
  if (n <= 0) throw new HttpError(400, 'Amount must be greater than zero');
  if (n > MAX_AMOUNT) {
    throw new HttpError(400, `Amount cannot exceed ${MAX_AMOUNT.toLocaleString('en-IN')}`);
  }
  return n.toFixed(2);
}

// ---------- Auth ----------
type AuthedRequest = Request & { userId: number };

function signToken(userId: number) {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '8h' });
}

function auth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    const payload = jwt.verify(token, JWT_SECRET) as unknown as { sub: number };
    (req as AuthedRequest).userId = Number(payload.sub);
    next();
  } catch {
    next(new HttpError(401, 'Please sign in again'));
  }
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});

function newAccountNumber() {
  return '10' + crypto.randomInt(0, 1e10).toString().padStart(10, '0');
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch {
    res.status(503).json({ status: 'degraded', database: 'unavailable' });
  }
});

app.post(
  '/api/auth/register',
  authLimiter,
  wrap(async (req, res) => {
    const fullName = String(req.body.fullName ?? '').trim();
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');

    if (fullName.length < 2 || fullName.length > 120) throw new HttpError(400, 'Enter your full name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) throw new HttpError(400, 'Enter a valid email');
    if (password.length < 8 || password.length > 72) throw new HttpError(400, 'Password must be 8–72 characters');

    const hash = await bcrypt.hash(password, 10);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [r]: any = await conn.query(
        'INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)',
        [fullName, email, hash]
      );
      const userId = r.insertId as number;
      for (const type of ['checking', 'savings']) {
        await conn.query(
          'INSERT INTO accounts (user_id, account_number, account_type, balance, currency) VALUES (?, ?, ?, 0, ?)',
          [userId, newAccountNumber(), type, 'INR']
        );
      }
      await conn.commit();
      res.status(201).json({ token: signToken(userId), user: { id: userId, fullName, email } });
    } catch (e: any) {
      await conn.rollback();
      if (e.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'An account with this email already exists');
      throw e;
    } finally {
      conn.release();
    }
  })
);

app.post(
  '/api/auth/login',
  authLimiter,
  wrap(async (req, res) => {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');
    const [rows]: any = await pool.query(
      'SELECT id, full_name, email, password_hash FROM users WHERE email = ?',
      [email]
    );
    const u = rows[0];
    const ok = u ? await bcrypt.compare(password, u.password_hash) : false;
    if (!ok) throw new HttpError(401, 'Incorrect email or password');
    res.json({ token: signToken(u.id), user: { id: u.id, fullName: u.full_name, email: u.email } });
  })
);

app.get(
  '/api/auth/me',
  auth,
  wrap(async (req, res) => {
    const [rows]: any = await pool.query('SELECT id, full_name, email FROM users WHERE id = ?', [
      (req as AuthedRequest).userId,
    ]);
    if (!rows[0]) throw new HttpError(401, 'Please sign in again');
    res.json({ id: rows[0].id, fullName: rows[0].full_name, email: rows[0].email });
  })
);

// ---------- Accounts & transactions ----------
app.get(
  '/api/accounts',
  auth,
  wrap(async (req, res) => {
    const [rows]: any = await pool.query(
      `SELECT id, account_number AS accountNumber, account_type AS accountType, balance, currency
       FROM accounts WHERE user_id = ? ORDER BY id`,
      [(req as AuthedRequest).userId]
    );
    res.json(rows.map((r: any) => ({ ...r, balance: Number(r.balance) })));
  })
);

app.get(
  '/api/transactions',
  auth,
  wrap(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const [rows]: any = await pool.query(
      `SELECT t.id, t.account_id AS accountId, a.account_type AS accountType, t.description,
              t.amount, t.type, t.kind, t.status, t.balance_after AS balanceAfter, t.created_at AS createdAt
       FROM transactions t JOIN accounts a ON a.id = t.account_id
       WHERE t.user_id = ?
       ORDER BY t.created_at DESC, t.id DESC LIMIT ?`,
      [(req as AuthedRequest).userId, limit]
    );
    res.json(
      rows.map((r: any) => ({
        ...r,
        amount: Number(r.amount),
        balanceAfter: r.balanceAfter === null ? null : Number(r.balanceAfter),
      }))
    );
  })
);

async function withTx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

async function lockOwnAccount(conn: PoolConnection, accountId: number, userId: number) {
  const [rows]: any = await conn.query(
    'SELECT id, balance FROM accounts WHERE id = ? AND user_id = ? FOR UPDATE',
    [accountId, userId]
  );
  if (!rows[0]) throw new HttpError(404, 'Account not found');
  return rows[0] as { id: number; balance: string };
}

function moneyRoute(kind: 'deposit' | 'withdrawal') {
  return wrap(async (req, res) => {
    const userId = (req as AuthedRequest).userId;
    const accountId = Number(req.params.id);
    const amount = parseAmount(req.body.amount);
    const note = String(req.body.description ?? '').trim().slice(0, 120);

    const result = await withTx(async (conn) => {
      const acct = await lockOwnAccount(conn, accountId, userId);
      const delta = kind === 'deposit' ? amount : `-${amount}`;
      const [[{ next }]]: any = await conn.query('SELECT ? + ? AS next', [acct.balance, delta]);
      if (Number(next) < 0) throw new HttpError(400, 'Insufficient balance');
      await conn.query('UPDATE accounts SET balance = ? WHERE id = ?', [next, accountId]);
      await conn.query(
        `INSERT INTO transactions (user_id, account_id, description, amount, type, kind, status, balance_after)
         VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)`,
        [
          userId,
          accountId,
          note || (kind === 'deposit' ? 'Cash deposit' : 'Cash withdrawal'),
          amount,
          kind === 'deposit' ? 'credit' : 'debit',
          kind,
          next,
        ]
      );
      return Number(next);
    });
    res.status(201).json({ status: 'completed', amount: Number(amount), balance: result });
  });
}

app.post('/api/accounts/:id/deposit', auth, moneyRoute('deposit'));
app.post('/api/accounts/:id/withdraw', auth, moneyRoute('withdrawal'));

app.post(
  '/api/transfers',
  auth,
  wrap(async (req, res) => {
    const userId = (req as AuthedRequest).userId;
    const fromId = Number(req.body.fromAccountId);
    const toNumber = String(req.body.toAccountNumber ?? '').trim();
    const amount = parseAmount(req.body.amount);
    const note = String(req.body.description ?? '').trim().slice(0, 120);
    if (!fromId || !/^\d{6,32}$/.test(toNumber)) throw new HttpError(400, 'Invalid transfer details');

    await withTx(async (conn) => {
      const [dest]: any = await conn.query(
        'SELECT id, user_id FROM accounts WHERE account_number = ?',
        [toNumber]
      );
      if (!dest[0]) throw new HttpError(404, 'Destination account not found');
      const toId = dest[0].id as number;
      if (toId === fromId) throw new HttpError(400, 'Choose a different destination account');

      // Lock in id order to avoid deadlocks.
      const [locked]: any = await conn.query(
        'SELECT id, user_id, balance FROM accounts WHERE id IN (?, ?) ORDER BY id FOR UPDATE',
        [fromId, toId]
      );
      const from = locked.find((a: any) => a.id === fromId);
      const to = locked.find((a: any) => a.id === toId);
      if (!from || from.user_id !== userId) throw new HttpError(404, 'Account not found');

      const [[{ fromNext, toNext }]]: any = await conn.query(
        'SELECT ? - ? AS fromNext, ? + ? AS toNext',
        [from.balance, amount, to.balance, amount]
      );
      if (Number(fromNext) < 0) throw new HttpError(400, 'Insufficient balance');

      await conn.query('UPDATE accounts SET balance = ? WHERE id = ?', [fromNext, fromId]);
      await conn.query('UPDATE accounts SET balance = ? WHERE id = ?', [toNext, toId]);
      const ins = `INSERT INTO transactions (user_id, account_id, description, amount, type, kind, status, balance_after)
                   VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)`;
      await conn.query(ins, [userId, fromId, note || 'Transfer sent', amount, 'debit', 'transfer_out', fromNext]);
      await conn.query(ins, [to.user_id, toId, note || 'Transfer received', amount, 'credit', 'transfer_in', toNext]);
    });
    res.status(201).json({ status: 'completed', amount: Number(amount) });
  })
);

// ---------- Errors ----------
app.use((req, _res, next) => next(new HttpError(404, `Not found: ${req.method} ${req.path}`)));
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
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
  const [cols]: any = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transactions'`
  );
  const have = new Set(cols.map((c: any) => c.COLUMN_NAME));
  if (!have.has('kind')) {
    await pool.query(
      `ALTER TABLE transactions ADD COLUMN kind ENUM('deposit','withdrawal','transfer_in','transfer_out','other') NOT NULL DEFAULT 'other'`
    );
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
