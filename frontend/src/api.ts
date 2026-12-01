const API = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

export type User = { id: number; fullName: string; email: string };
export type Account = {
  id: number;
  accountNumber: string;
  accountType: 'checking' | 'savings';
  balance: number;
  currency: string;
};
export type Txn = {
  id: number;
  accountId: number;
  accountType: 'checking' | 'savings';
  description: string;
  amount: number;
  type: 'credit' | 'debit';
  kind: 'deposit' | 'withdrawal' | 'transfer_in' | 'transfer_out' | 'other';
  status: string;
  balanceAfter: number | null;
  createdAt: string;
};

let token: string | null = localStorage.getItem('nexa_token');
let onUnauthorized: () => void = () => {};

export const setToken = (t: string | null) => {
  token = t;
  if (t) localStorage.setItem('nexa_token', t);
  else localStorage.removeItem('nexa_token');
};
export const getToken = () => token;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch {
    throw new Error('Cannot reach the server. Is the backend running?');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    throw new Error(data.error || 'Request failed');
  }
  return data as T;
}

const post = <T,>(path: string, body: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  login: (email: string, password: string) =>
    post<{ token: string; user: User }>('/auth/login', { email, password }),
  register: (fullName: string, email: string, password: string) =>
    post<{ token: string; user: User }>('/auth/register', { fullName, email, password }),
  me: () => request<User>('/auth/me'),
  accounts: () => request<Account[]>('/accounts'),
  transactions: () => request<Txn[]>('/transactions?limit=100'),
  deposit: (id: number, amount: string, description?: string) =>
    post(`/accounts/${id}/deposit`, { amount, description }),
  withdraw: (id: number, amount: string, description?: string) =>
    post(`/accounts/${id}/withdraw`, { amount, description }),
  transfer: (fromAccountId: number, toAccountNumber: string, amount: string, description?: string) =>
    post('/transfers', { fromAccountId, toAccountNumber, amount, description }),
};

export const inr = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(n);
