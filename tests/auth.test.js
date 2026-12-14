import test from 'node:test';
import assert from 'node:assert/strict';

import {
  registerWithEmail,
  getEmailConfirmationRedirectUrl,
  loginWithEmail,
  logout,
  sendPasswordReset,
  updatePassword,
  getCurrentSession,
  onAuthStateChange,
} from '../js/services/authService.js';
import { validateSupabaseConfig } from '../js/services/supabaseClient.js';
import {
  ensureProfile,
  getProfile,
  updateProfile,
} from '../js/services/profileService.js';
import { resolveAuthRedirect } from '../js/modules/authGuard.js';
import {
  validateForgotPasswordForm,
  validateLoginForm,
  validatePasswordUpdateForm,
  validateProfileForm,
  validateRegisterForm,
} from '../js/utils/validators.js';

/**
 * In-memory Supabase Auth & Profiles simulator backed by a shared storage map
 * so session persistence across client reloads can be tested deterministically.
 */
function createMockSupabaseEnvironment() {
  const usersByEmail = new Map();
  const profilesById = new Map();
  const storage = new Map();
  const listeners = new Set();

  function notify(event, session) {
    for (const cb of listeners) {
      cb(event, session);
    }
  }

  function createClientInstance() {
    return {
      auth: {
        async signUp({ email, password, options }) {
          if (usersByEmail.has(email)) {
            return {
              data: { user: null, session: null },
              error: { code: 'user_already_exists', message: 'User already registered' },
            };
          }

          const user = {
            id: `user-${usersByEmail.size + 1}`,
            email,
            user_metadata: options?.data || {},
          };
          usersByEmail.set(email, { user, password });

          // Simulate Postgres handle_new_user() trigger
          profilesById.set(user.id, {
            id: user.id,
            full_name: options?.data?.full_name || email.split('@')[0],
            email,
            learning_focus: '',
            weekly_goal_hours: 5,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });

          const session = { access_token: `tok-${user.id}`, user };
          storage.set('sb-session', JSON.stringify(session));
          notify('SIGNED_IN', session);

          return { data: { user, session }, error: null };
        },

        async signInWithPassword({ email, password }) {
          const record = usersByEmail.get(email);
          if (!record || record.password !== password) {
            return {
              data: { user: null, session: null },
              error: { code: 'invalid_credentials', message: 'Invalid login credentials' },
            };
          }

          const session = { access_token: `tok-${record.user.id}`, user: record.user };
          storage.set('sb-session', JSON.stringify(session));
          notify('SIGNED_IN', session);

          return { data: { user: record.user, session }, error: null };
        },

        async signOut() {
          storage.delete('sb-session');
          notify('SIGNED_OUT', null);
          return { error: null };
        },

        async resetPasswordForEmail(email) {
          if (!email) {
            return { error: { message: 'Email is required' } };
          }
          return { data: {}, error: null };
        },

        async updateUser({ password, data }) {
          const raw = storage.get('sb-session');
          if (!raw) {
            return { data: { user: null }, error: { message: 'Not authenticated' } };
          }
          const session = JSON.parse(raw);
          const record = usersByEmail.get(session.user.email);
          if (password && record) {
            record.password = password;
          }
          if (data && record) {
            record.user.user_metadata = { ...record.user.user_metadata, ...data };
            session.user = record.user;
            storage.set('sb-session', JSON.stringify(session));
          }
          return { data: { user: session.user }, error: null };
        },

        async getSession() {
          const raw = storage.get('sb-session');
          return {
            data: { session: raw ? JSON.parse(raw) : null },
            error: null,
          };
        },

        onAuthStateChange(cb) {
          listeners.add(cb);
          return {
            data: {
              subscription: {
                unsubscribe: () => listeners.delete(cb),
              },
            },
          };
        },
      },

      from(table) {
        assert.equal(table, 'profiles');
        return {
          select() {
            return {
              eq(col, val) {
                assert.equal(col, 'id');
                return {
                  async maybeSingle() {
                    const sessionRaw = storage.get('sb-session');
                    const activeUserId = sessionRaw
                      ? JSON.parse(sessionRaw).user.id
                      : null;
                    // Enforce RLS: user can only read own profile
                    if (activeUserId !== val) {
                      return { data: null, error: null };
                    }
                    return { data: profilesById.get(val) || null, error: null };
                  },
                };
              },
            };
          },
          upsert(row) {
            profilesById.set(row.id, {
              learning_focus: '',
              weekly_goal_hours: 5,
              ...row,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
            return {
              select() {
                return {
                  async single() {
                    return { data: profilesById.get(row.id), error: null };
                  },
                };
              },
            };
          },
          update(patch) {
            return {
              eq(col, val) {
                assert.equal(col, 'id');
                return {
                  select() {
                    return {
                      async single() {
                        const existing = profilesById.get(val);
                        if (!existing) {
                          return { data: null, error: { message: 'Profile not found' } };
                        }
                        const updated = {
                          ...existing,
                          ...patch,
                          updated_at: new Date().toISOString(),
                        };
                        profilesById.set(val, updated);
                        return { data: updated, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    };
  }

  return { createClientInstance };
}

test('Email confirmation redirects to the current deployed app URL, not localhost', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    location: {
      href: 'https://antonioleonard.github.io/Skill-Tracker/#/register',
      origin: 'https://antonioleonard.github.io',
    },
  };

  try {
    assert.equal(
      getEmailConfirmationRedirectUrl(),
      'https://antonioleonard.github.io/Skill-Tracker/'
    );
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('Form validators enforce required fields and meaningful errors', () => {
  const badRegister = validateRegisterForm({
    fullName: 'A',
    email: 'invalid-email',
    password: 'short',
    confirmPassword: 'different',
  });
  assert.equal(badRegister.isValid, false);
  assert.ok(badRegister.errors.fullName);
  assert.ok(badRegister.errors.email);
  assert.ok(badRegister.errors.password);
  assert.ok(badRegister.errors.confirmPassword);

  const badLogin = validateLoginForm({ email: 'bad', password: '' });
  assert.equal(badLogin.isValid, false);
  assert.ok(badLogin.errors.email);
  assert.ok(badLogin.errors.password);

  const badForgot = validateForgotPasswordForm({ email: '' });
  assert.equal(badForgot.isValid, false);

  const badPwdUpdate = validatePasswordUpdateForm({
    password: '123',
    confirmPassword: '456',
  });
  assert.equal(badPwdUpdate.isValid, false);

  const badProfile = validateProfileForm({
    fullName: '',
    learningFocus: 'PostgreSQL',
    weeklyGoalHours: 200,
  });
  assert.equal(badProfile.isValid, false);
  assert.ok(badProfile.errors.fullName);
  assert.ok(badProfile.errors.weeklyGoalHours);
});

test('Route guard protects dashboard routes and redirects appropriately', () => {
  // Unauthenticated access to protected routes redirects to /login
  assert.equal(resolveAuthRedirect('/', false), '/login');
  assert.equal(resolveAuthRedirect('/profile', false), '/login');
  assert.equal(resolveAuthRedirect('/skills', false), '/login');

  // Unauthenticated access to auth pages is allowed
  assert.equal(resolveAuthRedirect('/login', false), null);
  assert.equal(resolveAuthRedirect('/register', false), null);
  assert.equal(resolveAuthRedirect('/forgot-password', false), null);

  // Authenticated access to auth pages redirects to dashboard /
  assert.equal(resolveAuthRedirect('/login', true), '/');
  assert.equal(resolveAuthRedirect('/register', true), '/');

  // Authenticated access to protected pages is allowed
  assert.equal(resolveAuthRedirect('/', true), null);
  assert.equal(resolveAuthRedirect('/profile', true), null);

  // Recovery mode redirects to /reset-password
  assert.equal(resolveAuthRedirect('/', true, true), '/reset-password');
  assert.equal(resolveAuthRedirect('/reset-password', true, true), null);
});

test('Registration, Login, Session Persistence, Profile Update, and Logout lifecycle', async () => {
  const env = createMockSupabaseEnvironment();
  const clientA = env.createClientInstance();

  const authEvents = [];
  const unsubscribe = onAuthStateChange((event) => {
    authEvents.push(event);
  }, clientA);

  // 1. Register new user
  const regResult = await registerWithEmail(
    {
      fullName: 'Maya Lin',
      email: 'maya@example.com',
      password: 'Password123!',
    },
    clientA
  );
  assert.equal(regResult.error, null);
  assert.equal(regResult.user.email, 'maya@example.com');
  assert.ok(regResult.session);

  // Duplicate registration returns friendly error
  const dupResult = await registerWithEmail(
    {
      fullName: 'Maya Lin',
      email: 'maya@example.com',
      password: 'Password123!',
    },
    clientA
  );
  assert.match(dupResult.error.message, /already exists/i);

  // 2. Logout clears persisted session
  const logoutResult = await logout(clientA);
  assert.equal(logoutResult.error, null);
  const afterLogout = await getCurrentSession(clientA);
  assert.equal(afterLogout.session, null);

  // 3. Invalid login produces meaningful error
  const badLogin = await loginWithEmail(
    { email: 'maya@example.com', password: 'WrongPassword!' },
    clientA
  );
  assert.match(badLogin.error.message, /invalid email or password/i);

  // 4. Valid login establishes session
  const goodLogin = await loginWithEmail(
    { email: 'maya@example.com', password: 'Password123!' },
    clientA
  );
  assert.equal(goodLogin.error, null);
  assert.equal(goodLogin.user.email, 'maya@example.com');

  // 5. Session persistence across simulated page reload (brand new client instance)
  const reloadedClient = env.createClientInstance();
  const persisted = await getCurrentSession(reloadedClient);
  assert.ok(persisted.session);
  assert.equal(persisted.session.user.email, 'maya@example.com');

  // 6. Profile read & update scoped to authenticated user
  const { profile: initialProfile } = await ensureProfile(
    persisted.session.user,
    reloadedClient
  );
  assert.equal(initialProfile.full_name, 'Maya Lin');

  const { profile: updatedProfile, error: updateErr } = await updateProfile(
    persisted.session.user.id,
    {
      fullName: 'Maya Chen-Lin',
      learningFocus: 'PostgreSQL & Vanilla JS',
      weeklyGoalHours: 12.5,
    },
    reloadedClient
  );
  assert.equal(updateErr, null);
  assert.equal(updatedProfile.full_name, 'Maya Chen-Lin');
  assert.equal(updatedProfile.learning_focus, 'PostgreSQL & Vanilla JS');
  assert.equal(updatedProfile.weekly_goal_hours, 12.5);

  const fetched = await getProfile(persisted.session.user.id, reloadedClient);
  assert.equal(fetched.profile.full_name, 'Maya Chen-Lin');

  // 7. Password reset & update flow
  const resetReq = await sendPasswordReset(
    'maya@example.com',
    'http://localhost:5500/#/reset-password',
    reloadedClient
  );
  assert.equal(resetReq.error, null);

  const pwdUpdate = await updatePassword('NewSecurePass123!', reloadedClient);
  assert.equal(pwdUpdate.error, null);

  // 8. Logout and verify new password works
  await logout(reloadedClient);
  const reLogin = await loginWithEmail(
    { email: 'maya@example.com', password: 'NewSecurePass123!' },
    reloadedClient
  );
  assert.equal(reLogin.error, null);
  assert.ok(reLogin.session);

  unsubscribe();
  assert.ok(authEvents.includes('SIGNED_IN'));
  assert.ok(authEvents.includes('SIGNED_OUT'));
});

test('Supabase config validator rejects local frontend URLs and secret/service_role keys', () => {
  const localUrlRes = validateSupabaseConfig(
    { url: 'http://localhost:5500/', anonKey: 'sb_publishable_validkey' },
    'http://localhost:5500'
  );
  assert.equal(localUrlRes.valid, false);
  assert.equal(localUrlRes.status, 'error');
  assert.match(localUrlRes.message, /Supabase Project URL/i);

  const secretKeyRes = validateSupabaseConfig(
    { url: 'https://abcdef.supabase.co', anonKey: 'sb_secret_123456' },
    'http://localhost:5500'
  );
  assert.equal(secretKeyRes.valid, false);
  assert.equal(secretKeyRes.status, 'error');
  assert.match(secretKeyRes.message, /secret/i);

  const validRes = validateSupabaseConfig(
    { url: 'https://abcdef.supabase.co', anonKey: 'sb_publishable_123456' },
    'http://localhost:5500'
  );
  assert.equal(validRes.valid, true);
  assert.equal(validRes.status, 'ready');
});
