/**
 * auth.js — CLIENT-SIDE MOCK auth (UI only). No real security.
 *
 * Everything here is a placeholder so the screens work end-to-end in the browser.
 * When the backend is ready, replace the bodies marked `// TODO: API` with real
 * fetch() calls (e.g. POST /api/auth/login, /api/auth/register, GET /api/auth/me)
 * and drop the localStorage user store.
 */
window.AUTH = {
  _usersKey: 'cashy_users',
  _sessKey: 'cashy_session',

  seed() {
    if (!localStorage.getItem(this._usersKey)) {
      // demo admin account
      localStorage.setItem(this._usersKey, JSON.stringify([
        { name: 'Administrator', email: 'admin@cashy.local', password: 'admin', role: 'admin' },
      ]));
    }
  },
  _users() { try { return JSON.parse(localStorage.getItem(this._usersKey)) || []; } catch (e) { return []; } },
  _saveUsers(u) { localStorage.setItem(this._usersKey, JSON.stringify(u)); },

  session() { try { return JSON.parse(localStorage.getItem(this._sessKey)); } catch (e) { return null; } },

  signIn(email, password) {
    // TODO: API  → POST /api/auth/login {email,password} → {token, user}
    email = String(email || '').trim().toLowerCase();
    const u = this._users().find((x) => x.email === email && x.password === password);
    if (!u) throw new Error('Invalid email or password.');
    localStorage.setItem(this._sessKey, JSON.stringify({ name: u.name, email: u.email, role: u.role }));
    return u;
  },

  signUp({ name, email, password }) {
    // TODO: API  → POST /api/auth/register {name,email,password} → {token, user}
    name = String(name || '').trim();
    email = String(email || '').trim().toLowerCase();
    if (!name || !email || !password) throw new Error('Please fill in every field.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Enter a valid email address.');
    if (password.length < 4) throw new Error('Password must be at least 4 characters.');
    const users = this._users();
    if (users.some((x) => x.email === email)) throw new Error('An account with that email already exists.');
    const u = { name, email, password, role: 'user' }; // new sign-ups are regular users
    users.push(u); this._saveUsers(users);
    localStorage.setItem(this._sessKey, JSON.stringify({ name: u.name, email: u.email, role: u.role }));
    return u;
  },

  // update the signed-in user's name and/or password
  updateProfile({ name, currentPassword, newPassword }) {
    // TODO: API → PATCH /api/auth/me {name, currentPassword, newPassword}
    const s = this.session(); if (!s) throw new Error('Not signed in.');
    const users = this._users(); const u = users.find((x) => x.email === s.email);
    if (!u) throw new Error('Account not found.');
    if (newPassword) {
      if (u.password !== currentPassword) throw new Error('Current password is incorrect.');
      if (newPassword.length < 4) throw new Error('New password must be at least 4 characters.');
      u.password = newPassword;
    }
    if (name && name.trim()) u.name = name.trim();
    this._saveUsers(users);
    const sess = { name: u.name, email: u.email, role: u.role };
    localStorage.setItem(this._sessKey, JSON.stringify(sess));
    return sess;
  },

  // forgot-password stub — never reveals whether the email exists
  requestPasswordReset(email) {
    // TODO: API → POST /api/auth/forgot {email}
    email = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Enter a valid email address.');
    return true;
  },

  signOut() { localStorage.removeItem(this._sessKey); location.href = '/login'; },

  // route guard: ensure a session exists (and optionally a role); redirect otherwise
  require(role) {
    const s = this.session();
    if (!s) { location.href = '/login'; return null; }
    if (role && s.role !== role) { location.href = s.role === 'admin' ? '/' : '/upload'; return null; }
    return s;
  },

  homeFor(role) { return role === 'admin' ? '/' : '/upload'; },
};
window.AUTH.seed();
