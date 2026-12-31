// Signing in by email and keeping solves the same on every device, through Supabase. No page code in here.
const STATE = 'cube-timer-cloud';
const PAGE = 500, BATCH = 200;
const ALGS = 0; // the row with your algorithms, next to the solves, which go by date

export class Cloud {
  /**
   * `local()` lists everything on this device. `store({ upsert, remove })` saves what came from other devices, and
   * must only finish once that is safe. `cubes` reads and writes the addresses known here, by cube name.
   * `algs` reads, writes and merges the algorithms picked here. `onChange()` runs when the sign-in or `problem` changes.
   */
  constructor({ url, key, local, store, cubes, algs, onChange, storage = localStorage, lock = (work) => navigator.locks.request(STATE, work) }) {
    Object.assign(this, { url, key, local, store, cubes, algs, cubesShared: false, onChange, storage, lock, problem: '', running: null, again: false, ready: false });
  }

  get on() { return Boolean(this.url && this.key); }
  /** Tabs share this, so it is read again every time. `queue` is what still has to go up: date -> 'put' or 'del'. */
  get state() {
    try { return { queue: {}, ...JSON.parse(this.storage.getItem(STATE)) }; } catch { return { queue: {} }; }
  }
  edit(change) {
    const state = this.state;
    change(state);
    this.storage.setItem(STATE, JSON.stringify(state));
  }
  get email() { return this.state.session?.email ?? null; }

  async call(path, { method = 'GET', body, token, headers = {} } = {}) {
    const res = await fetch(this.url + path, {
      method,
      headers: { apikey: this.key, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body && JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* an error page */ }
    if (!res.ok) throw Object.assign(new Error(data?.msg ?? data?.message ?? data?.error_description ?? `Error ${res.status}`), { status: res.status, code: data?.error_code ?? data?.code });
    return data;
  }

  // --- Signing in ---

  /** Sends an email with a link back to `page`, or a code, depending on how the project's emails are set up. */
  async ask(email, page) {
    await this.call(`/auth/v1/otp?redirect_to=${encodeURIComponent(page)}`, { method: 'POST', body: { email, create_user: true } });
    this.edit((s) => { s.asked = { email: email.toLowerCase(), at: Date.now() }; });
  }
  /** Takes the code from the email, or its link pasted in without opening it. */
  async enter(email, text) {
    const link = /^https?:/i.test(text) && new URL(text).searchParams;
    if (link && !link.get('token')) throw new Error('That isn’t the link from the email');
    const answer = await this.call('/auth/v1/verify', { method: 'POST', body: link ? { type: link.get('type') ?? 'email', token_hash: link.get('token') } : { type: 'email', email, token: text } });
    if (answer?.user?.email?.toLowerCase() !== email.toLowerCase()) throw new Error('That link is for a different email');
    this.begin(answer);
  }
  /**
   * Finishes signing in after the link in the email was opened. `hash` is what the address ended with.
   * If it wasn't asked for here, `allow(email)` decides, so nobody can quietly sign you in to their account with a link.
   */
  async arrive(hash, allow) {
    const got = new URLSearchParams(hash.replace(/^#/, ''));
    if (got.get('error')) throw new Error(got.get('error_description') ?? 'That link didn’t work');
    const user = await this.call('/auth/v1/user', { token: got.get('access_token') });
    const { asked } = this.state;
    const expected = asked && Date.now() - asked.at < 2 * 3600e3 && asked.email === user.email?.toLowerCase();
    if (!expected && !allow(user.email)) return;
    this.begin({ access_token: got.get('access_token'), refresh_token: got.get('refresh_token'), expires_in: Number(got.get('expires_in')), user });
  }
  static isArrival(hash) { return /^#(.*&)?(access_token|error)=/.test(hash); }

  session({ access_token, refresh_token, expires_in, user }) {
    return { access: access_token, refresh: refresh_token, until: Date.now() + (expires_in || 3600) * 1000, id: user.id, email: user.email };
  }
  begin(answer) {
    const { owner } = this.state, other = owner && owner !== answer.user.id;
    if (other) this.algs.write({}); // they belong to someone else
    this.edit((s) => {
      s.session = this.session(answer);
      delete s.asked;
      if (s.owner === s.session.id) return;
      // What is on this device goes up the first time only, never into a second person's account.
      s.first = !s.owner;
      Object.assign(s, { owner: s.session.id, cursor: null, queue: {}, algs: !other && Object.keys(this.algs.read()).length > 0 });
    });
    this.cubesShared = false;
    this.report('');
    return this.sync();
  }
  async leave() {
    const { session } = this.state;
    this.edit((s) => { delete s.session; });
    this.report('');
    if (session) await this.call('/auth/v1/logout?scope=local', { method: 'POST', token: session.access }).catch(() => {});
  }
  async token() {
    const { session } = this.state;
    if (!session) return null;
    if (session.until > Date.now() + 60e3) return session.access;
    try {
      const fresh = this.session(await this.call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh } }));
      this.edit((s) => { if (s.session) s.session = fresh; });
      return this.state.session ? fresh.access : null;
    } catch (err) {
      if (err.status >= 400 && err.status < 500 && err.status !== 429) {
        this.edit((s) => { delete s.session; });
        throw new Error('Sign in again to keep syncing');
      }
      throw err;
    }
  }

  // --- Syncing ---

  /** Notes what changed on this device. Kept while signed out too, for when you're back. */
  changed({ put = [], del = [] }) {
    if (!this.on || !this.state.owner) return;
    this.edit((s) => { for (const d of put) s.queue[d] = 'put'; for (const d of del) s.queue[d] = 'del'; });
    this.sync();
  }

  /** Call after an algorithm was picked here. */
  algsChanged() {
    if (!this.on || !this.state.owner) return;
    this.edit((s) => { s.algs = true; });
    this.sync();
  }

  report(problem) {
    this.problem = problem;
    this.onChange();
  }

  /** Brings both sides up to date. Calls while it is busy lead to one more round. */
  sync() {
    if (!this.ready || !this.on || !this.state.session) return Promise.resolve(); // `ready` once `local` is complete
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      do {
        this.again = false;
        await this.lock(() => this.round());
      } while (this.again);
      this.report('');
    })().catch((err) => {
      console.error('Could not sync', err);
      this.report(err instanceof TypeError ? 'offline' : err.message);
    }).finally(() => { this.running = null; });
    return this.running;
  }

  async round() {
    const token = await this.token();
    if (!token) return;
    const { owner } = this.state;
    const mine = () => this.state.session?.id === owner; // signed out or switched along the way
    await this.pull(token, mine);
    await this.push(token, mine);
    // Not worth calling the solves unsaved over.
    if (!this.cubesShared && mine()) await this.shareCubes(token, mine).catch((err) => console.error('Could not sync cube addresses', err));
  }

  upload(token, rows) {
    return this.call('/rest/v1/solves?on_conflict=user_id,date', { method: 'POST', token, body: rows, headers: { prefer: 'resolution=merge-duplicates,return=minimal' } });
  }

  /** Cube addresses live with the account itself. The ones here win, since they connected most recently. */
  async shareCubes(token, mine) {
    this.cubesShared = true;
    try {
      const { user_metadata: about } = await this.call('/auth/v1/user', { token });
      if (!mine()) return;
      const theirs = about?.cubes ?? {}, here = this.cubes.read();
      const good = Object.entries(theirs).filter(([, mac]) => /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac));
      const all = { ...Object.fromEntries(good), ...here };
      if (!same(all, here)) this.cubes.write(all);
      if (!same(all, theirs)) await this.call('/auth/v1/user', { method: 'PUT', token, body: { data: { cubes: all } } });
    } catch (err) { this.cubesShared = false; throw err; }
  }
  /** Call after an address was learned here. */
  cubesChanged() {
    this.cubesShared = false;
    this.sync();
  }

  async pull(token, mine) {
    const { first, ...state } = this.state, cursor = first ? null : state.cursor, seen = new Set();
    // Look back a little: rows can finish saving in a different order than they were stamped.
    let from = cursor ? `gte.${new Date(Date.parse(cursor) - 10e3).toISOString()}` : null;
    for (;;) {
      const rows = await this.call(`/rest/v1/solves?select=date,data,deleted,changed&order=changed.asc&limit=${PAGE}${from ? `&changed=${encodeURIComponent(from)}` : ''}`, { token });
      if (!mine()) return;
      if (rows.length) {
        const { queue } = this.state, here = new Map(this.local().map((r) => [r.date, r]));
        for (const r of rows) seen.add(r.date);
        const picked = rows.find((r) => r.date === ALGS)?.data?.algs;
        if (picked) {
          const merged = this.algs.merge(picked);
          if (!same(merged, this.algs.read())) this.algs.write(merged);
          if (!same(merged, picked)) this.edit((s) => { s.algs = true; });
        }
        const news = rows.filter((r) => r.date !== ALGS && !queue[r.date]); // what changed here since then wins
        const upsert = news.filter((r) => !r.deleted && r.data && !same(r.data, here.get(r.date))).map((r) => ({ ...r.data, date: r.date }));
        const remove = news.filter((r) => r.deleted && here.has(r.date)).map((r) => r.date);
        if (upsert.length || remove.length) await this.store({ upsert, remove });
        this.edit((s) => { s.cursor = rows.at(-1).changed; });
        from = `gt.${rows.at(-1).changed}`;
      }
      if (rows.length < PAGE) break;
    }
    if (first) this.edit((s) => { for (const r of this.local()) if (!seen.has(r.date)) s.queue[r.date] = 'put'; s.first = false; });
  }

  async push(token, mine) {
    if (this.state.algs) {
      const algs = this.algs.read();
      await this.upload(token, [{ user_id: this.state.owner, date: ALGS, data: { algs }, deleted: false }]);
      if (!mine()) return;
      if (same(algs, this.algs.read())) this.edit((s) => { s.algs = false; });
    }
    const { queue, owner } = this.state, here = new Map(this.local().map((r) => [r.date, r]));
    // Another tab may have queued a solve this one doesn't know yet. That tab will send it.
    const rows = Object.entries(queue).map(([d, what]) => [Number(d), what]).filter(([d, what]) => what === 'del' || here.has(d))
      .map(([date, what]) => ({ user_id: owner, date, data: what === 'del' ? null : here.get(date), deleted: what === 'del' }));
    for (let i = 0; i < rows.length; i += BATCH) {
      if (!mine()) return;
      const part = rows.slice(i, i + BATCH);
      await this.upload(token, part);
      const now = new Map(this.local().map((r) => [r.date, r]));
      this.edit((s) => {
        // Unless it changed again in the meantime.
        for (const r of part) if (s.queue[r.date] === (r.deleted ? 'del' : 'put') && (r.deleted || now.get(r.date) === r.data || same(now.get(r.date), r.data))) delete s.queue[r.date];
      });
    }
  }
}

/** Do both hold the same values? The database doesn't keep the order of the fields. */
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every((x) => same(a[x], b[x]));
}
