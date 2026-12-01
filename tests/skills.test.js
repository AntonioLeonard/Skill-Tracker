import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createSkill,
  deleteSkill,
  filterSkills,
  formatSkillErrorMessage,
  getSkillById,
  listSkills,
  updateSkill,
} from '../js/services/skillService.js';
import {
  extractSkillIdFromRoute,
  resolveAuthRedirect,
} from '../js/modules/authGuard.js';
import { validateSkillForm } from '../js/utils/validators.js';

/**
 * In-memory Supabase skills table simulator enforcing user_id ownership.
 */
function createMockSkillsClient() {
  const rows = [];
  let seq = 1;

  return {
    from(table) {
      assert.equal(table, 'skills');
      return {
        select() {
          const filters = {};
          const query = {
            eq(col, val) {
              filters[col] = val;
              return query;
            },
            async order() {
              const matched = rows
                .filter((r) =>
                  Object.entries(filters).every(([k, v]) => r[k] === v)
                )
                .slice()
                .reverse();
              return { data: matched, error: null };
            },
            async maybeSingle() {
              const found = rows.find((r) =>
                Object.entries(filters).every(([k, v]) => r[k] === v)
              );
              return { data: found || null, error: null };
            },
          };
          return query;
        },

        insert(row) {
          const created = {
            id: `skill-${seq++}`,
            ...row,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          rows.push(created);
          return {
            select() {
              return {
                async single() {
                  return { data: created, error: null };
                },
              };
            },
          };
        },

        update(patch) {
          const filters = {};
          const query = {
            eq(col, val) {
              filters[col] = val;
              return query;
            },
            select() {
              return {
                async single() {
                  const idx = rows.findIndex((r) =>
                    Object.entries(filters).every(([k, v]) => r[k] === v)
                  );
                  if (idx === -1) {
                    return { data: null, error: { message: 'Skill not found' } };
                  }
                  rows[idx] = {
                    ...rows[idx],
                    ...patch,
                    updated_at: new Date().toISOString(),
                  };
                  return { data: rows[idx], error: null };
                },
              };
            },
          };
          return query;
        },

        delete() {
          const filters = {};
          const query = {
            eq(col, val) {
              filters[col] = val;
              if (Object.keys(filters).length === 2) {
                const idx = rows.findIndex((r) =>
                  Object.entries(filters).every(([k, v]) => r[k] === v)
                );
                if (idx !== -1) rows.splice(idx, 1);
                return Promise.resolve({ error: null });
              }
              return query;
            },
          };
          return query;
        },
      };
    },
  };
}

test('Skill form validator enforces all required fields and date/progress bounds', () => {
  const invalid = validateSkillForm({
    name: 'J',
    category: '',
    currentLevel: 'Invalid',
    targetLevel: 'Beginner',
    startDate: '2026-06-10',
    targetDate: '2026-06-01',
    objective: 'No',
    progressPercentage: 120,
  });

  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.category);
  assert.ok(invalid.errors.currentLevel);
  assert.ok(invalid.errors.targetDate);
  assert.ok(invalid.errors.objective);
  assert.ok(invalid.errors.progressPercentage);

  const valid = validateSkillForm({
    name: 'JavaScript',
    category: 'Frontend',
    currentLevel: 'Beginner',
    targetLevel: 'Intermediate',
    startDate: '2026-06-01',
    targetDate: '2026-07-01',
    objective: 'Build interactive web modules using modern ES syntax.',
    status: 'in_progress',
    progressPercentage: 35,
  });
  assert.equal(valid.isValid, true);
});

test('Skill detail route parsing and auth guard protection work cleanly', () => {
  assert.equal(extractSkillIdFromRoute('/skills/skill-123'), 'skill-123');
  assert.equal(extractSkillIdFromRoute('/skills'), null);
  assert.equal(resolveAuthRedirect('/skills/skill-123', false), '/login');
  assert.equal(resolveAuthRedirect('/skills/skill-123', true), null);
});

test('Full Skill CRUD, RLS user isolation, and search/filter operations', async () => {
  const client = createMockSkillsClient();
  const userA = 'user-a';
  const userB = 'user-b';

  // 1. Create skills for User A
  const jsSkill = await createSkill(
    userA,
    {
      name: 'JavaScript',
      category: 'Frontend',
      currentLevel: 'Beginner',
      targetLevel: 'Intermediate',
      startDate: '2026-05-01',
      targetDate: '2026-06-15',
      objective: 'Master async/await, DOM APIs, and ES modules.',
      status: 'in_progress',
      progressPercentage: 40,
    },
    client
  );
  assert.equal(jsSkill.error, null);
  assert.equal(jsSkill.skill.name, 'JavaScript');

  const sqlSkill = await createSkill(
    userA,
    {
      name: 'SQL',
      category: 'Database',
      currentLevel: 'Elementary',
      targetLevel: 'Advanced',
      startDate: '2026-05-05',
      targetDate: '2026-07-01',
      objective: 'Write analytical queries and RLS policies.',
      status: 'completed',
      progressPercentage: 100,
    },
    client
  );
  assert.equal(sqlSkill.error, null);

  // User B creates their own skill
  await createSkill(
    userB,
    {
      name: 'Python',
      category: 'Programming',
      currentLevel: 'Beginner',
      targetLevel: 'Intermediate',
      startDate: '2026-05-02',
      targetDate: '2026-06-30',
      objective: 'Automate data scripts.',
      status: 'in_progress',
      progressPercentage: 20,
    },
    client
  );

  // 2. View All Skills scoped to User A
  const listA = await listSkills(userA, client);
  assert.equal(listA.error, null);
  assert.equal(listA.skills.length, 2);

  // User B cannot view User A's skill detail
  const crossUserGet = await getSkillById(jsSkill.skill.id, userB, client);
  assert.equal(crossUserGet.skill, null);

  // 3. Search & Filter
  const searchSql = filterSkills(listA.skills, { query: 'rls' });
  assert.equal(searchSql.length, 1);
  assert.equal(searchSql[0].name, 'SQL');

  const filterFrontend = filterSkills(listA.skills, {
    category: 'Frontend',
    status: 'in_progress',
    level: 'Beginner',
  });
  assert.equal(filterFrontend.length, 1);
  assert.equal(filterFrontend[0].name, 'JavaScript');

  // 4. Edit Existing Skill
  const updated = await updateSkill(
    jsSkill.skill.id,
    userA,
    {
      name: 'JavaScript',
      category: 'Frontend',
      currentLevel: 'Intermediate',
      targetLevel: 'Advanced',
      startDate: '2026-05-01',
      targetDate: '2026-06-15',
      objective: 'Master async/await, DOM APIs, and ES modules.',
      status: 'in_progress',
      progressPercentage: 75,
    },
    client
  );
  assert.equal(updated.error, null);
  assert.equal(updated.skill.progress_percentage, 75);
  assert.equal(updated.skill.current_level, 'Intermediate');

  // 5. Delete Skill
  const del = await deleteSkill(sqlSkill.skill.id, userA, client);
  assert.equal(del.error, null);

  const afterDelete = await listSkills(userA, client);
  assert.equal(afterDelete.skills.length, 1);
  assert.equal(afterDelete.skills[0].name, 'JavaScript');
});

test('Skill error formatter maps Supabase schema cache, RLS, constraint, and network errors to friendly messages', async () => {
  const schemaCacheMsg = formatSkillErrorMessage(
    {
      code: 'PGRST205',
      message: "Could not find the table 'public.skills' in the schema cache",
    },
    'load your skills'
  );
  assert.match(schemaCacheMsg, /supabase\/schema\.sql/i);
  assert.doesNotMatch(schemaCacheMsg, /PGRST205/);

  const rlsMsg = formatSkillErrorMessage(
    { code: '42501', message: 'new row violates row-level security policy' },
    'save this skill'
  );
  assert.match(rlsMsg, /permission/i);

  const constraintMsg = formatSkillErrorMessage(
    { code: '23514', message: 'violates check constraint "skills_target_date_check"' },
    'save this skill'
  );
  assert.match(constraintMsg, /constraints/i);

  const networkMsg = formatSkillErrorMessage(
    { message: 'TypeError: Failed to fetch' },
    'load your skills'
  );
  assert.match(networkMsg, /network/i);

  const missingUser = await listSkills('');
  assert.equal(missingUser.skills.length, 0);
  assert.ok(missingUser.error);
});
