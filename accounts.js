'use strict';

const accounts = (() => {
  const keys = ['philosophy-in-pages-v1', 'pages-notebook-v1', 'pages-reading-settings-v1', 'pages-path-reflections-v1'];
  const guestKey = 'pages-guest-data-v1';
  const ownerKey = 'pages-account-owner-v1';
  const curriculumPrefix = 'grove-curriculum-v1:';
  const levels = { beginner: 'Beginner', familiar: 'Some familiarity', experienced: 'Experienced' };
  let user = null;
  let baseline = {};
  let pending = {};
  let saving;
  let timer;
  let dialog;
  let status;
  let button;
  let available = false;

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
  function remove(key) { try { localStorage.removeItem(key); } catch {} }
  function studyKeys() {
    try { return Object.keys(localStorage).filter(key => key.startsWith(curriculumPrefix)); }
    catch { return []; }
  }
  function localState() {
    return Object.fromEntries([...keys, ...studyKeys()].map(key => [key, read(key, null)]));
  }
  function applyState(state) {
    for (const key of new Set([...keys, ...studyKeys(), ...Object.keys(state).filter(key => key.startsWith(curriculumPrefix))])) {
      const previous = read(key, null);
      const next = state[key] ?? null;
      if (JSON.stringify(previous) === JSON.stringify(next)) continue;
      if (next === null) remove(key);
      else write(key, next);
    }
  }
  function guest() {
    if (read(ownerKey, null)) applyState(read(guestKey, {}));
    remove(ownerKey);
  }
  async function request(action, body, identity = user) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (identity) headers['X-Grove-Account'] = identity.id;
    const response = await fetch('/api/account' + (action ? '?action=' + action : ''), {
      signal: AbortSignal.timeout(action ? 15000 : 3500),
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    let result;
    try { result = await response.json(); } catch { throw new Error('Accounts are unavailable. Please try again later.'); }
    if (!response.ok) throw new Error(result.error || 'Please try again.');
    return result;
  }
  function records(state) {
    const output = {};
    const pref = state[keys[0]] || {};
    for (const id of pref.saved || []) output['saved:' + id] = true;
    for (const [id, note] of Object.entries(pref.notes || {})) output['notes:' + id] = note;
    for (const [id, progress] of Object.entries(pref.paths || {})) output['paths:' + id] = progress;
    for (const entry of state[keys[1]]?.entries || []) output['notebook:' + entry.id] = entry;
    if (state[keys[1]]?.migrated) output['meta:migrated'] = true;
    if (state[keys[2]]) output['settings:reading'] = state[keys[2]];
    for (const [id, value] of Object.entries(state[keys[3]] || {})) output['reflections:' + id] = value;
    for (const [key, value] of Object.entries(state)) {
      if (key.startsWith(curriculumPrefix) && value != null) output['curriculum:' + key.slice(curriculumPrefix.length)] = value;
    }
    return output;
  }
  function stateFrom(values) {
    const prefs = { saved: [], notes: {}, paths: {} };
    const notebook = { entries: [], migrated: Boolean(values['meta:migrated']) };
    const reflections = {};
    const study = {};
    for (const [key, value] of Object.entries(values)) {
      const split = key.indexOf(':');
      const group = key.slice(0, split);
      const id = key.slice(split + 1);
      if (['__proto__', 'constructor', 'prototype'].includes(id)) continue;
      if (group === 'saved' && value) prefs.saved.push(id);
      if (group === 'notes') prefs.notes[id] = value;
      if (group === 'paths') prefs.paths[id] = value;
      if (group === 'notebook') notebook.entries.push(value);
      if (group === 'reflections') reflections[id] = value;
      if (group === 'curriculum') study[curriculumPrefix + id] = value;
    }
    return { [keys[0]]: prefs, [keys[1]]: notebook,
      [keys[2]]: values['settings:reading'] || null, [keys[3]]: reflections, ...study };
  }
  function pendingKey(account = user) { return 'pages-account-pending:' + account.id; }
  function importKey(account = user) { return 'pages-account-import:' + account.id; }
  function message(text) { if (status) status.textContent = text; }
  function capture() {
    if (!user || read(ownerKey, null) !== user.id) return;
    const next = records(localState());
    for (const key of new Set([...Object.keys(next), ...Object.keys(baseline)])) {
      if (JSON.stringify(next[key]) !== JSON.stringify(baseline[key])) pending[key] = next[key] ?? null;
    }
    baseline = next;
    write(pendingKey(), pending);
    message('Saving progress…');
    clearTimeout(timer);
    timer = setTimeout(() => { flush().catch(() => {}); }, 600);
  }
  async function sendRecords(queue, identity, storageKey, importing) {
    while (Object.keys(queue).length) {
      const current = Object.entries(queue).slice(0, 8);
      await request('state', { operations: current.map(([key, value]) => ({ key, value })), import: importing }, identity);
      for (const [key, value] of current) {
        if (JSON.stringify(queue[key]) === JSON.stringify(value)) delete queue[key];
      }
      write(storageKey, queue);
    }
  }
  function flush() {
    if (saving) return saving;
    if (!user) return Promise.resolve();
    const identity = user;
    saving = sendRecords(read(importKey(identity), {}), identity, importKey(identity), true)
      .then(() => sendRecords(pending, identity, pendingKey(identity), false))
      .then(() => message('Progress saved to your account.'))
      .catch(error => {
        message(error.message + ' Unsynced changes are kept in this browser.');
        throw error;
      }).finally(() => { saving = null; });
    return saving;
  }
  async function initialize() {
    try {
      const result = await request('');
      user = result.user;
      if (!user) {
        guest();
        available = true;
        return;
      }
      if (!read(ownerKey, null) && !write(guestKey, localState())) throw new Error('This browser could not save a local backup.');
      pending = read(pendingKey(), {});
      await flush().catch(() => {});
      const resultState = await request('state');
      const merged = { ...resultState.records, ...pending };
      for (const key of Object.keys(merged)) if (merged[key] === null) delete merged[key];
      if (!write(ownerKey, user.id)) throw new Error('This browser could not save the account session.');
      applyState(stateFrom(merged));
      baseline = records(localState());
      document.documentElement.dataset.experience = user.experience;
      available = true;
    } catch (error) {
      user = null;
      guest();
      message(error.message);
    }
  }
  const ready = initialize();

  function node(tag, text, className) {
    const value = document.createElement(tag);
    if (text) value.textContent = text;
    if (className) value.className = className;
    return value;
  }
  function field(form, labelText, name, type, autocomplete) {
    const label = node('label', labelText);
    const input = node('input');
    input.name = name;
    input.type = type;
    input.id = 'account-' + name;
    input.required = true;
    input.autocomplete = autocomplete || 'off';
    if (name === 'username') {
      input.minLength = 3; input.maxLength = 24;
      input.pattern = '[A-Za-z0-9_]{3,24}';
      input.autocapitalize = 'none';
      input.spellcheck = false;
    }
    if (type === 'password') { input.minLength = 15; input.maxLength = 128; }
    label.htmlFor = input.id;
    form.append(label, input);
    return input;
  }
  function levelField(form) {
    const label = node('label', 'Experience level');
    label.htmlFor = 'account-level';
    const select = node('select');
    select.id = 'account-level';
    select.name = 'experience';
    for (const [value, text] of Object.entries(levels)) {
      const option = node('option', text);
      option.value = value;
      select.append(option);
    }
    form.append(label, select);
    const explanation = node('p', 'Choose how familiar you are with reading philosophy. You can change this later.');
    explanation.id = 'account-level-help';
    select.setAttribute('aria-describedby', explanation.id);
    form.append(explanation);
    return select;
  }
  function action(text, run, className = 'secondary-button') {
    const b = node('button', text, className);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  }
  async function submit(form, work) {
    const buttons = form.querySelectorAll('button');
    buttons.forEach(b => { b.disabled = true; });
    message('Working…');
    try { await work(); } catch (error) { message(error.message); }
    finally { buttons.forEach(b => { b.disabled = false; }); }
  }
  function recoveryScreen(code) {
    const heading = node('h3', 'Save your recovery code');
    const label = node('label', 'Recovery code');
    const input = node('input');
    input.id = 'account-recovery-code';
    label.htmlFor = input.id;
    input.readOnly = true;
    input.value = code;
    input.addEventListener('click', () => input.select());
    const next = action('I saved my code', () => location.reload(), 'primary');
    const close = dialog.querySelector('.account-dialog-header button');
    if (close) close.disabled = true;
    dialog.querySelector('.account-body').replaceChildren(heading,
      node('p', 'Keep this code somewhere private. You’ll need it to reset a forgotten password. A new code replaces the old one after a reset.'),
      label, input, next);
    input.focus();
    message('Save this code before continuing.');
  }
  function render(mode = 'login') {
    const body = node('div', '', 'account-body');
    const titles = { signup: 'Create your Grove account', recover: 'Reset your password', password: 'Change your password', delete: 'Delete your account' };
    const title = node('h2', titles[mode] || (user ? 'Your account' : 'Sign in to Grove'));
    title.id = 'account-title';
    title.tabIndex = -1;
    const close = action('Close', () => { if (!dialog.dataset.recovery) dialog.close(); });
    const header = node('div', '', 'account-dialog-header');
    header.append(title, close);
    status = node('p', '', 'account-status');
    status.setAttribute('role', 'status');
    dialog.replaceChildren(header, body, status);
    if (dialog.open) title.focus({ preventScroll: true });
    if (!available) {
      body.append(node('p', 'Sign-in is unavailable right now. Your notes and lesson progress are saved in this browser.', 'account-intro'),
        action('Continue browsing', () => dialog.close(), 'primary'),
        action('Try again', () => location.reload()));
      return;
    }
    if (user && (mode === 'password' || mode === 'delete')) {
      const deleting = mode === 'delete';
      body.append(node('p', deleting
        ? 'This permanently deletes your account and its synced notes and progress. You can export your notes in Notebook first.'
        : 'Changing your password signs out your other devices and gives you a new recovery code.', 'account-intro'));
      const form = node('form');
      form.method = 'post';
      field(form, 'Current password', 'password', 'password', 'current-password');
      if (!deleting) field(form, 'New password', 'newPassword', 'password', 'new-password');
      form.append(node('button', title.textContent, 'primary'));
      form.addEventListener('submit', event => {
        event.preventDefault();
        submit(form, async () => {
          clearTimeout(timer);
          await saving?.catch(() => {});
          const result = await request(mode, Object.fromEntries(new FormData(form)));
          if (deleting) {
            remove(pendingKey());
            remove(importKey());
            user = null;
            guest();
            location.reload();
          } else {
            dialog.dataset.recovery = 'true';
            if (!dialog.open) dialog.showModal();
            recoveryScreen(result.recovery);
          }
        });
      });
      body.append(form, action('Back to account', () => render()));
      return;
    }
    if (user) {
      body.append(node('p', 'Signed in as ' + user.username));
      const form = node('form');
      const level = levelField(form);
      level.value = user.experience;
      const save = node('button', 'Save experience level', 'primary');
      form.append(save);
      form.addEventListener('submit', e => { e.preventDefault(); submit(form, async () => {
        const result = await request('profile', { experience: level.value });
        user = result.user;
        document.documentElement.dataset.experience = user.experience;
        message('Experience level saved.');
      }); });
      const recommendations = {
        beginner: ['Start with a short reading', '#read/examined-life'],
        familiar: ['Continue with a guided reading', '#read/what-can-i-know'],
        experienced: ['Read Camus with context', '#path/absurdism/1']
      };
      const [text, href] = recommendations[user.experience];
      const link = node('a', text, 'read-link'); link.href = href;
      link.addEventListener('click', () => dialog.close());
      body.append(form, link, action('Retry sync', () => submit(body, async () => { await flush(); message('Progress saved to your account.'); })),
        action('Sign out', () => submit(body, async () => {
          await flush().catch(() => {});
          await request('logout', {});
          user = null;
          guest();
          location.reload();
        })), action('Change password', () => render('password')), action('Delete account', () => render('delete')));
      message(Object.keys(pending).length ? 'You have changes waiting to sync.' : 'Your progress syncs with this account.');
      return;
    }
    const form = node('form');
    form.method = 'post';
    field(form, 'Username', 'username', 'text', 'username');
    body.append(node('p', 'Use 3–24 letters, numbers, or underscores for your username.'));
    if (mode === 'recover') field(form, 'Recovery code', 'recovery', 'text');
    const password = field(form, mode === 'recover' ? 'New password' : 'Password', 'password', 'password', mode === 'login' ? 'current-password' : 'new-password');
    if (mode !== 'login') form.append(node('p', 'Use a password or passphrase with at least 15 characters.'));
    if (mode === 'signup') levelField(form);
    let include;
    if (mode !== 'recover') {
      const label = node('label', '', 'account-import');
      include = node('input'); include.type = 'checkbox';
      label.append(include, node('span', 'Bring in readings, notes, and lesson progress saved in this browser'));
      form.append(label);
    }
    const send = node('button', mode === 'signup' ? 'Create account' : mode === 'recover' ? 'Reset password' : 'Sign in', 'primary');
    if (mode === 'signup') {
      const ageLabel = node('label', '', 'account-import');
      const ageConfirmed = node('input');
      ageConfirmed.type = 'checkbox';
      ageConfirmed.name = 'ageConfirmed';
      ageConfirmed.required = true;
      ageLabel.append(ageConfirmed, node('span', 'I’m at least 13 years old.'));
      const privacy = node('a', 'Read Grove’s privacy policy', 'read-link');
      privacy.href = '#privacy';
      privacy.addEventListener('click', () => dialog.close());
      form.append(ageLabel, privacy);
    }
    form.append(send);
    form.addEventListener('submit', e => {
      e.preventDefault();
      submit(form, async () => {
        const payload = Object.fromEntries(new FormData(form));
        const guestRecords = include?.checked ? records(localState()) : {};
        const result = await request(mode, payload, null);
        password.value = '';
        if (include?.checked) {
          const key = importKey(result.user);
          write(key, { ...read(key, {}), ...guestRecords });
        }
        // Switch only after the server has authenticated the account.
        // Cloud state is loaded on the next page load.
        if (result.recovery) {
          dialog.dataset.recovery = 'true';
          if (!dialog.open) dialog.showModal();
          recoveryScreen(result.recovery);
        } else location.reload();
      });
    });
    body.append(form);
    const switches = node('div', '', 'account-switches');
    switches.append(action(mode === 'signup' ? 'Already have an account? Sign in' : 'Create an account', () => render(mode === 'signup' ? 'login' : 'signup')),
      action(mode === 'recover' ? 'Back to sign in' : 'Forgot password?', () => render(mode === 'recover' ? 'login' : 'recover')));
    body.append(switches);
  }
  function init() {
    button = document.getElementById('account-button');
    dialog = node('dialog', '', 'account-dialog');
    dialog.id = 'account-dialog';
    dialog.setAttribute('aria-labelledby', 'account-title');
    document.body.append(dialog);
    dialog.addEventListener('cancel', e => { if (dialog.dataset.recovery) e.preventDefault(); });
    button.addEventListener('click', () => { render(); dialog.showModal(); });
    button.querySelector('.account-button-label').textContent = user ? 'Account' : 'Sign in';
    button.disabled = false;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush().catch(() => {});
    });
    window.addEventListener('storage', e => {
      if (e.key === ownerKey) location.reload();
    });
    window.addEventListener('online', () => flush().catch(() => {}));
  }
  return { ready, init, capture, flush, read, write, get user() { return user; } };
})();
