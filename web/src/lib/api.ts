export class SignedOut extends Error {}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new SignedOut();
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? `Request failed (${res.status})`);
  if (data === null) throw new Error('Unexpected response from server');
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, body),
  del: <T>(url: string, body?: unknown) => request<T>('DELETE', url, body ?? {}),
};

// ---------- Shapes from the server ----------

export type Me = { email: string; name: string };

export type MonthCategory = {
  id: string;
  name: string;
  budgeted: number;
  spent: number;
  balance: number;
  /** Left over from last month. */
  carried: number;
  /** Average put in over the previous 3 months, nearest $5; null without history. */
  usual: number | null;
};
export type MonthGroup = { id: string; name: string; categories: MonthCategory[] };
export type Month = {
  month: string;
  months: string[];
  toBudget: number;
  totalBudgeted: number;
  totalSpent: number;
  totalIncome: number;
  groups: MonthGroup[];
};

export type Account = { id: string; name: string; offbudget: boolean; balance: number };
export type CategoryGroup = { id: string; name: string; isIncome: boolean; categories: { id: string; name: string }[] };

export type Txn = {
  id: string;
  date: string;
  amount: number;
  accountId: string;
  accountName: string;
  payeeName: string;
  categoryId: string | null;
  categoryName: string | null;
  notes: string;
  cleared: boolean;
  isSplit: boolean;
  isTransfer: boolean;
  needsCategory: boolean;
  suggestion: { id: string; name: string; count: number } | null;
  receipt: { id: string; merchant: string; status: string; linked: boolean } | null;
  agentSuggestion: { suggestionId: string; categoryId: string; reason: string } | null;
};

export type TxnDetail = {
  id: string;
  date: string;
  amount: number;
  accountId: string;
  accountName: string;
  payeeName: string;
  categoryId: string | null;
  categoryName: string | null;
  notes: string;
  cleared: boolean;
  isSplit: boolean;
  isTransfer: boolean;
  receipt: { id: string; merchant: string; status: string; linked: boolean } | null;
  subtransactions: {
    id: string;
    amount: number;
    categoryId: string | null;
    categoryName: string | null;
    notes: string;
  }[];
};

export type Candidate = {
  transactionId: string;
  date: string;
  amount: number;
  payeeName: string;
  accountName: string;
  kind: 'exact' | 'tip';
  score: number;
};

export type Receipt = {
  id: string;
  merchant: string;
  orderNumber: string | null;
  orderDate: string;
  totalCents: number;
  currency: string;
  inboxOwner: string | null;
  note: string | null;
  items: { name: string; quantity: number; priceCents: number; suggestedCategoryId: string | null }[];
  status: 'unmatched' | 'matched' | 'review' | 'applied' | 'dismissed';
  transactionId: string | null;
  linkSource: 'auto' | 'person' | 'agent' | null;
  transaction: Candidate | null;
  candidates: Candidate[];
  receivedAt: string;
};
