import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  Landmark,
  Loader2,
  LogOut,
  PiggyBank,
  Plus,
  Send,
  ShieldCheck,
  Minus,
  Wallet,
  X,
  Copy,
} from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Account, Txn, User, api, getToken, inr, setToken, setUnauthorizedHandler } from './api';

/* ---------------- Auth screen ---------------- */
function AuthScreen({ onAuth }: { onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r =
        mode === 'login'
          ? await api.login(email, password)
          : await api.register(fullName, email, password);
      setToken(r.token);
      onAuth(r.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="brand">
          <span className="brand-mark"><Landmark size={20} /></span> NexaBank
        </div>
        <h1>Banking that feels<br />effortless.</h1>
        <p>Open an account in seconds. Deposit, withdraw and send money — all in one beautifully simple place.</p>
        <ul>
          <li><ShieldCheck size={18} /> Encrypted passwords &amp; secure sessions</li>
          <li><Wallet size={18} /> Checking and savings accounts included</li>
          <li><Send size={18} /> Instant transfers between accounts</li>
        </ul>
      </div>

      <form className="auth-card" onSubmit={submit}>
        <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
        <p className="muted">
          {mode === 'login' ? 'Sign in to manage your money.' : 'It takes less than a minute.'}
        </p>

        <div className="tabs">
          <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => { setMode('login'); setError(''); }}>Sign in</button>
          <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => { setMode('register'); setError(''); }}>Sign up</button>
        </div>

        {mode === 'register' && (
          <label>Full name
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Asha Rao" autoComplete="name" required />
          </label>
        )}
        <label>Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required />
        </label>
        <label>Password
          <span className="pw">
            <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'} minLength={mode === 'register' ? 8 : undefined}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />
            <button type="button" className="icon-btn" onClick={() => setShow(!show)} aria-label="Toggle password">
              {show ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </span>
        </label>

        {error && <div className="error" role="alert">{error}</div>}
        <button className="btn primary block" disabled={busy}>
          {busy && <Loader2 className="spin" size={18} />} {mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
      </form>
    </div>
  );
}

/* ---------------- Money modal ---------------- */
type Action = 'deposit' | 'withdraw' | 'transfer';
const copy: Record<Action, { title: string; cta: string; hint: string }> = {
  deposit: { title: 'Deposit money', cta: 'Deposit', hint: 'Add funds to your account.' },
  withdraw: { title: 'Withdraw money', cta: 'Withdraw', hint: 'Take funds out of your account.' },
  transfer: { title: 'Send money', cta: 'Send', hint: 'Transfer to any NexaBank account number.' },
};

function MoneyModal({ action, accounts, initialId, onClose, onDone }: {
  action: Action; accounts: Account[]; initialId: number; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [accountId, setAccountId] = useState(initialId);
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const acct = accounts.find((a) => a.id === accountId)!;
  const c = copy[action];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const amt = amount.trim();
      if (action === 'deposit') await api.deposit(accountId, amt, note);
      else if (action === 'withdraw') await api.withdraw(accountId, amt, note);
      else await api.transfer(accountId, to.trim(), amt, note);
      onDone(`${c.cta === 'Send' ? 'Sent' : c.cta + (c.cta.endsWith('e') ? 'd' : 'ed')} ${inr(Number(amt))}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head">
          <span className={`pill-icon ${action}`}>
            {action === 'deposit' ? <ArrowDownLeft size={20} /> : action === 'withdraw' ? <ArrowUpRight size={20} /> : <Send size={20} />}
          </span>
          <div><h3>{c.title}</h3><p className="muted">{c.hint}</p></div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <label>{action === 'transfer' ? 'From' : 'Account'}
          <select value={accountId} onChange={(e) => setAccountId(Number(e.target.value))}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.accountType === 'checking' ? 'Checking' : 'Savings'} · {inr(a.balance)}</option>
            ))}
          </select>
        </label>

        {action === 'transfer' && (
          <label>Recipient account number
            <input value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="12-digit account number" required />
          </label>
        )}

        <label>Amount
          <span className="amount">
            <b>₹</b>
            <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder="0.00" autoFocus required />
          </span>
        </label>
        <div className="quick">
          {[500, 1000, 5000, 10000].map((n) => (
            <button type="button" key={n} onClick={() => setAmount(String(n))}>₹{n.toLocaleString('en-IN')}</button>
          ))}
          {action !== 'deposit' && <button type="button" onClick={() => setAmount(acct.balance.toFixed(2))}>Max</button>}
        </div>

        <label>Note <span className="muted">(optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="e.g. Rent, groceries" />
        </label>

        {error && <div className="error" role="alert">{error}</div>}
        <button className={`btn block ${action === 'withdraw' ? 'danger' : 'primary'}`} disabled={busy}>
          {busy && <Loader2 className="spin" size={18} />} {c.cta}
        </button>
      </form>
    </div>
  );
}

/* ---------------- Dashboard ---------------- */
const kindLabel = (t: Txn) =>
  ({ deposit: 'Deposit', withdrawal: 'Withdrawal', transfer_in: 'Received', transfer_out: 'Sent', other: t.type === 'credit' ? 'Credit' : 'Debit' })[t.kind];

function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [txns, setTxns] = useState<Txn[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [modal, setModal] = useState<Action | null>(null);
  const [hide, setHide] = useState(false);
  const [toast, setToast] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [copied, setCopied] = useState(false);
  const [filter, setFilter] = useState<'all' | 'credit' | 'debit'>('all');

  const load = useCallback(async () => {
    try {
      const [a, t] = await Promise.all([api.accounts(), api.transactions()]);
      setAccounts(a);
      setTxns(t);
      setSelected((s) => s ?? a[0]?.id ?? null);
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const total = accounts.reduce((s, a) => s + a.balance, 0);
  const current = accounts.find((a) => a.id === selected);
  const money = (n: number) => (hide ? '₹ ••••••' : inr(n));

  const chart = useMemo(() => {
    const pts = txns
      .filter((t) => t.accountId === selected && t.balanceAfter !== null)
      .reverse()
      .map((t) => ({
        label: new Date(t.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
        balance: t.balanceAfter as number,
      }));
    return pts.length === 1 ? [{ label: '', balance: 0 }, ...pts] : pts;
  }, [txns, selected]);

  const shown = txns.filter((t) => filter === 'all' || t.type === filter);
  const income = txns.filter((t) => t.type === 'credit').reduce((s, t) => s + t.amount, 0);
  const spent = txns.filter((t) => t.type === 'debit').reduce((s, t) => s + t.amount, 0);

  const initials = user.fullName.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="brand-mark"><Landmark size={20} /></span> NexaBank</div>
        <div className="user">
          <span className="avatar">{initials}</span>
          <span className="user-name">{user.fullName}</span>
          <button className="btn ghost" onClick={onLogout}><LogOut size={16} /> Sign out</button>
        </div>
      </header>

      <main>
        {loadError && <div className="error">{loadError} <button className="link" onClick={load}>Retry</button></div>}
        <section className="hero">
          <div>
            <p className="eyebrow">Hello, {user.fullName.split(' ')[0]} 👋</p>
            <p className="muted">Total balance</p>
            <div className="total">
              {loading ? <span className="skeleton" /> : money(total)}
              <button className="icon-btn" onClick={() => setHide(!hide)} aria-label="Hide balance">{hide ? <Eye size={20} /> : <EyeOff size={20} />}</button>
            </div>
            <div className="stats">
              <span className="up"><ArrowDownLeft size={14} /> In {money(income)}</span>
              <span className="down"><ArrowUpRight size={14} /> Out {money(spent)}</span>
            </div>
          </div>
          <div className="actions">
            <button className="act deposit" disabled={!current} onClick={() => setModal('deposit')}><Plus size={22} />Deposit</button>
            <button className="act withdraw" disabled={!current} onClick={() => setModal('withdraw')}><Minus size={22} />Withdraw</button>
            <button className="act transfer" disabled={!current} onClick={() => setModal('transfer')}><Send size={22} />Send</button>
          </div>
        </section>

        <section className="grid">
          <div className="col">
            <div className="accounts">
              {accounts.map((a) => (
                <button key={a.id} className={`acct ${a.accountType} ${a.id === selected ? 'sel' : ''}`} onClick={() => setSelected(a.id)}>
                  <span className="acct-top">
                    {a.accountType === 'checking' ? <Wallet size={20} /> : <PiggyBank size={20} />}
                    <span>{a.accountType === 'checking' ? 'Checking' : 'Savings'}</span>
                  </span>
                  <strong>{money(a.balance)}</strong>
                  <span className="acct-no">•••• {a.accountNumber.slice(-4)}</span>
                </button>
              ))}
            </div>

            <div className="card">
              <div className="card-head"><h3>Balance history</h3><span className="muted">{current?.accountType}</span></div>
              {chart.length < 2 ? (
                <div className="empty">Make a deposit to start your balance chart.</div>
              ) : (
                <div className="chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chart} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#8b7bff" stopOpacity={0.5} />
                          <stop offset="100%" stopColor="#8b7bff" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="label" stroke="#6b7194" tickLine={false} axisLine={false} fontSize={12} />
                      <YAxis hide domain={['dataMin - 100', 'dataMax + 100']} />
                      <Tooltip formatter={(v: number) => inr(v)} contentStyle={{ background: '#1b1f3a', border: '1px solid #2c3160', borderRadius: 12, color: '#fff' }} />
                      <Area type="monotone" dataKey="balance" stroke="#8b7bff" strokeWidth={2.5} fill="url(#g)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {current && (
              <div className="card detail">
                <div><span className="muted">Account number</span><b>{current.accountNumber}</b></div>
                <button className="btn ghost" onClick={() => { navigator.clipboard?.writeText(current.accountNumber); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                  {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>

          <div className="card history">
            <div className="card-head">
              <h3>Recent activity</h3>
              <div className="seg">
                {(['all', 'credit', 'debit'] as const).map((f) => (
                  <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'credit' ? 'In' : 'Out'}</button>
                ))}
              </div>
            </div>
            {shown.length === 0 ? (
              <div className="empty">{loading ? 'Loading…' : 'No transactions yet. Make your first deposit!'}</div>
            ) : (
              <ul className="txns">
                {shown.map((t) => (
                  <li key={t.id}>
                    <span className={`pill-icon ${t.type}`}>{t.type === 'credit' ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}</span>
                    <div className="t-main">
                      <b>{t.description}</b>
                      <span className="muted">{kindLabel(t)} · {t.accountType} · {new Date(t.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                    </div>
                    <b className={t.type === 'credit' ? 'pos' : 'neg'}>{t.type === 'credit' ? '+' : '−'}{hide ? '₹ ••••' : inr(t.amount)}</b>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>

      {modal && current && (
        <MoneyModal action={modal} accounts={accounts} initialId={current.id} onClose={() => setModal(null)}
          onDone={(msg) => { setModal(null); setToast(msg); load(); }} />
      )}
      {toast && <div className="toast"><Check size={18} /> {toast}</div>}
    </div>
  );
}

/* ---------------- Root ---------------- */
export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(!!getToken());

  const logout = useCallback(() => { setToken(null); setUser(null); }, []);
  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (getToken()) api.me().then(setUser).catch(logout).finally(() => setChecking(false));
  }, [logout]);

  if (checking) return <div className="splash"><Loader2 className="spin" size={32} /></div>;
  return user ? <Dashboard user={user} onLogout={logout} /> : <AuthScreen onAuth={setUser} />;
}
