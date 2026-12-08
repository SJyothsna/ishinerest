'use strict';

/*
 * API explorer: every REST endpoint of the backend, grouped by resource.
 * Each endpoint has a form (path/query parameters, JSON body or file upload) and a
 * Send button that calls the live API and shows the response as a table or raw JSON.
 * Relies on helpers from app.js (`$`, `esc`, `api` token via `token`, `offerings`, `badge`).
 */
(function () {
  const BASE = '/api/v1';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const UID = '00000000-0000-0000-0000-000000000000';

  /* Catalogue ------------------------------------------------------------------
   * Parameter syntax: 'name' optional, 'name!' required, 'name=default',
   * 'name=A|B|C' enum. Path params are written {name} or {name:suggestionKey}.
   * access: public (no sign-in), user (any signed-in user), admin (content admin).   */
  const E = (access, method, path, desc, o = {}) => ({ access, method, path, desc, ...o });
  const RESOURCES = [
    ['Auth', 'Sign in, sign up, password reset and email verification.', [
      E('public', 'POST', '/auth/login', 'Sign in. Returns token, role and contentAdmin.', { safe: true, body: { email: 'student@example.com', password: 'ChangeMe123' } }),
      E('public', 'POST', '/auth/signup', 'Create an account (role e.g. STUDENT or PARENT).', { body: { name: 'Test Student', email: 'student@example.com', password: 'ChangeMe123', role: 'STUDENT' } }),
      E('user', 'GET', '/auth/me', 'Profile of the signed-in user.'),
      E('public', 'GET', '/auth/config', 'Auth provider configuration.'),
      E('user', 'POST', '/auth/logout', 'End the current session.'),
      E('public', 'POST', '/auth/password-reset', 'Email a password reset link.', { body: { email: 'student@example.com' } }),
      E('public', 'POST', '/auth/password-reset/validate', 'Check a password reset token.', { safe: true, body: { token: '' } }),
      E('public', 'POST', '/auth/password-reset/complete', 'Set a new password using a reset token (8-72 chars).', { body: { token: '', password: '' } }),
      E('user', 'POST', '/auth/email-verification', 'Email a verification link to the signed-in user.'),
      E('public', 'POST', '/auth/email-verification/complete', 'Verify an email address using a token.', { body: { token: '' } })
    ]],
    ['Courses (offerings)', 'A course offering is subject + level + curriculum + track. Also called a class.', [
      E('public', 'GET', '/catalogue/offerings', 'All published course offerings.'),
      E('public', 'GET', '/catalogue/offerings/{id:offeringId}/preview', 'First chapters and recent past papers of a course.'),
      E('public', 'GET', '/catalogue/offerings/{id:offeringId}/sample-options', 'Chapters and question counts available for a guest sample.'),
      E('user', 'GET', '/practice-options', 'Practice options for a course (optionally one chapter).', { query: ['offeringId!', 'chapterId'] }),
      E('user', 'GET', '/subjects/{offeringId}/overview', 'Per-chapter eligible questions and your coverage.')
    ]],
    ['Chapters', 'Chapters of a course.', [
      E('public', 'GET', '/catalogue/offerings/{id:offeringId}/chapters', 'All chapters of a course.')
    ]],
    ['Subtopics (sections)', 'Subtopics are called sections in the API.', [
      E('public', 'GET', '/catalogue/chapters/{id:chapterId}/sections', 'All subtopics of a chapter.')
    ]],
    ['Objectives', 'Learning objectives and their question mapping.', [
      E('admin', 'GET', '/content/question-bank-objectives', 'Learning objectives of a course.', { query: ['offeringId!'] }),
      E('admin', 'PUT', '/content/inventory/placements/{id:placementId}/objective', 'Map a question placement to an objective (objectiveId null to unmap).', { body: { expectedObjectiveId: null, expectedFamilyCode: null, objectiveId: null, familyCode: 'FAMILY-1' } })
    ]],
    ['Catalogue admin', 'Create and publish the structure of a new subject: course, chapters, subtopics and objectives. New courses start as DRAFT.', [
      E('admin', 'GET', '/content/catalogue/options', 'Subjects, curricula and levels (including inactive ones).'),
      E('admin', 'GET', '/content/catalogue/offerings', 'All courses in every status, with chapter counts.'),
      E('admin', 'GET', '/content/catalogue/offerings/{id:offeringId}/chapters', 'Chapters of a course in any status.'),
      E('admin', 'GET', '/content/catalogue/chapters/{id:chapterId}/sections', 'Subtopics of a chapter.'),
      E('admin', 'POST', '/content/catalogue/subjects', 'Add a subject. 409 if it already exists.', { body: { code: 'PHYSICS', name: 'Physics' } }),
      E('admin', 'POST', '/content/catalogue/curricula', 'Add a curriculum. 409 if it already exists.', { body: { code: 'IB', name: 'International Baccalaureate', countryCode: 'INT' } }),
      E('admin', 'POST', '/content/catalogue/levels', 'Add an academic level. 409 if it already exists.', { body: { code: 'YEAR-10', name: 'Year 10', sortOrder: 10 } }),
      E('admin', 'POST', '/content/catalogue/offerings', 'Create a DRAFT course from existing subject, curriculum and level.', { body: { subjectId: UID, curriculumId: UID, levelId: UID, trackCode: 'FOUNDATION', syllabusVersion: '2025' } }),
      E('admin', 'PUT', '/content/catalogue/offerings/{id:offeringId}/status', 'Change status: DRAFT to PUBLISHED or ARCHIVED, PUBLISHED to ARCHIVED, ARCHIVED to DRAFT.', { body: { status: 'PUBLISHED' } }),
      E('admin', 'POST', '/content/catalogue/offerings/{id:offeringId}/chapters', 'Add one chapter.', { body: { code: 'CH-01', title: 'Motion', description: '', sortOrder: 1 } }),
      E('admin', 'POST', '/content/catalogue/chapters/{id:chapterId}/sections', 'Add one subtopic.', { body: { code: 'SEC-01', title: 'Speed and velocity', sortOrder: 1 } }),
      E('admin', 'POST', '/content/catalogue/sections/{id:sectionId}/objectives', 'Add one learning objective.', { body: { code: 'OBJ-01', title: 'Calculate average speed', required: true } }),
      E('admin', 'PUT', '/content/catalogue/chapters/{id:chapterId}', 'Edit a chapter title, description or order. The code cannot change.', { body: { title: 'Motion', description: '', sortOrder: 1 } }),
      E('admin', 'PUT', '/content/catalogue/sections/{id:sectionId}', 'Edit a subtopic title or order. The code cannot change.', { body: { title: 'Speed and velocity', sortOrder: 1 } }),
      E('admin', 'PUT', '/content/catalogue/objectives/{id:objectiveId}', 'Edit an objective title or required flag. The code cannot change.', { body: { title: 'Calculate average speed', required: true } }),
      E('admin', 'GET', '/content/catalogue/chapters/{id:chapterId}/usage', 'What a permanent erase of the chapter would remove or detach: subtopics, objectives, questions, learner answers, notes.'),
      E('admin', 'GET', '/content/catalogue/sections/{id:sectionId}/usage', 'What a permanent erase of the subtopic would remove or detach.'),
      E('admin', 'DELETE', '/content/catalogue/chapters/{id:chapterId}', 'Delete a chapter with its subtopics and objectives, or hide it if in use (retired: true). With permanent=true and confirm=<the chapter code> it is erased; question records and learner answers are kept, detached from the course.', { query: ['permanent=true|false', 'confirm'] }),
      E('admin', 'DELETE', '/content/catalogue/sections/{id:sectionId}', 'Delete a subtopic with its objectives, or hide it if in use (retired: true). With permanent=true and confirm=<the subtopic code> it is erased permanently.', { query: ['permanent=true|false', 'confirm'] }),
      E('admin', 'DELETE', '/content/catalogue/objectives/{id:objectiveId}', 'Delete an objective. Mapped questions become unmapped. 409 only if learner sessions recorded it.'),

      E('admin', 'POST', '/content/catalogue/reference-data', 'Bulk upsert subjects, curricula and levels.', { body: { subjects: [{ code: 'PHYSICS', name: 'Physics' }], curricula: [{ code: 'IB', name: 'International Baccalaureate', countryCode: 'INT' }], levels: [{ code: 'YEAR-10', name: 'Year 10', sortOrder: 10 }] } }),
      E('admin', 'POST', '/content/catalogue/offerings/{id:offeringId}/structure', 'Bulk upsert chapters, subtopics and objectives. Nothing is saved if any row is invalid.', { body: { chapters: [{ code: 'CH-01', title: 'Motion', topics: [{ code: 'SEC-01', title: 'Speed and velocity', objectives: [{ code: 'OBJ-01', title: 'Calculate average speed', required: true }] }] }] } }),
      E('admin', 'POST', '/content/catalogue/courses', 'Full setup of a new subject: reference data, DRAFT course and optional structure.', { body: { subject: { code: 'PHYSICS', name: 'Physics' }, curriculum: { code: 'IB', name: 'International Baccalaureate', countryCode: 'INT' }, level: { code: 'YEAR-10', name: 'Year 10', sortOrder: 10 }, trackCode: 'FOUNDATION', syllabusVersion: '2025', chapters: [] } })
    ]],

    ['Question inventory', 'Counts and coverage of published questions, drillable by course, chapter, subtopic and objective.', [
      E('admin', 'GET', '/content/inventory', 'Counts and children for the chosen level (omit all filters to list courses).', { query: ['offeringId', 'chapterId', 'sectionId', 'objectiveId'] }),
      E('admin', 'GET', '/content/inventory/questions', 'Search published questions (20 per page).', { query: ['offeringId!', 'chapterId', 'sectionId', 'objectiveId', 'set=|1|2', 'difficulty=|FOUNDATION|INTERMEDIATE|ADVANCED', 'query', 'unmapped=false|true', 'page=0'] }),
      E('admin', 'GET', '/content/inventory/questions/{id:questionId}', 'One question with placements, sources and revisions.'),
      E('admin', 'GET', '/content/inventory/questions/{id:questionId}/revisions/{number}', 'A previous revision of a question.'),
      E('admin', 'PUT', '/content/inventory/questions/{id:questionId}', 'Correct a question (creates a new revision, note max 300 chars).', { body: { expectedRevision: 1, reviewConfirmed: true, note: 'Corrected the explanation.', content: { explanation: '' } } })
    ]],
    ['Question banks', 'Validate, upload, review and publish question banks. This is how questions are added to chapters.', [
      E('admin', 'POST', '/content/question-banks/validate', 'Dry-run validation of a bank manifest.', { safe: true, body: { offeringId: UID, documentId: UID, manifest: { sourceType: 'TEXTBOOK', formatVersion: '2.0', questionSet: 1, chapters: [] } } }),
      E('admin', 'POST', '/content/question-banks', 'Save a validated bank for review (same body as validate).', { body: { offeringId: UID, documentId: UID, manifest: { sourceType: 'TEXTBOOK', formatVersion: '2.0', questionSet: 1, chapters: [] } } }),
      E('admin', 'GET', '/content/question-banks', 'All question banks.'),
      E('admin', 'GET', '/content/question-banks/{id:importId}', 'One bank with manifest and validation result.'),
      E('admin', 'POST', '/content/question-banks/{id:importId}/publish', 'Publish a reviewed bank. Makes its questions live.', { body: { reviewConfirmed: true } })
    ]],
    ['Question sources', 'Textbooks (PDF) and original question files (JSON) that banks are built from.', [
      E('admin', 'GET', '/content/question-sources', 'All question sources.'),
      E('admin', 'POST', '/content/question-sources', 'Upload a source. TEXTBOOK = PDF up to 50 MB, ORIGINAL = JSON up to 5 MB.', { form: [['file', 'file'], ['title', 'text'], ['licenceConfirmed', 'bool'], ['kind', 'text', 'TEXTBOOK']] })
    ]],
    ['Question issues', 'Student-reported problems with questions.', [
      E('admin', 'GET', '/content/question-issues', 'Unreviewed issue reports.'),
      E('admin', 'PUT', '/content/question-issues/{id:sessionQuestionId}', 'Mark an issue reviewed. The reason must match the report.', { body: { reason: 'INCORRECT_ANSWER', reviewed: true } })
    ]],
    ['Content jobs', 'Question preparation requests.', [
      E('admin', 'GET', '/content/jobs', 'Question generation jobs and their status.')
    ]],
    ['Question flags', 'Students flag questions for later review.', [
      E('user', 'PUT', '/questions/{id:questionId}/flag', 'Flag a question.', { query: ['offeringId!'] }),
      E('user', 'DELETE', '/questions/{id:questionId}/flag', 'Remove a flag.', { query: ['offeringId!'] })
    ]],
    ['Practice sessions', 'Practice and test sessions for signed-in students. kind = PRACTICE|TEST|INITIAL_ASSESSMENT, mode = QUICK|FLAGGED|MISTAKES|PERSONALIZED, scope = SUBJECT_ALL|SUBJECT_STARTED|CHAPTER_ALL|SELECTED_SECTIONS.', [
      E('user', 'POST', '/practice-sessions', 'Create a session.', { body: { offeringId: UID, chapterId: null, sectionIds: [], kind: 'PRACTICE', mode: 'QUICK', scope: 'SUBJECT_ALL', difficulty: 'ALL', questionCount: 10, timerSeconds: null } }),
      E('user', 'GET', '/practice-sessions/{id:sessionId}', 'Read a session.'),
      E('user', 'PUT', '/practice-sessions/{id:sessionId}/drafts', 'Save answer drafts.', { body: { answers: [{ sessionQuestionId: UID, response: 'B' }] } }),
      E('user', 'POST', '/practice-sessions/{id:sessionId}/check', 'Check one answer.', { safe: true, body: { sessionQuestionId: UID, response: 'B' } }),
      E('user', 'PUT', '/practice-sessions/{id:sessionId}/questions/{question:sessionQuestionId}/flag', 'Flag a session question.', { body: { flagged: true } }),
      E('user', 'POST', '/practice-sessions/{id:sessionId}/questions/{question:sessionQuestionId}/issues', 'Report an issue: INCORRECT_ANSWER, UNCLEAR_WORDING or MISSING_INFORMATION.', { body: { reason: 'UNCLEAR_WORDING' } }),
      E('user', 'POST', '/practice-sessions/{id:sessionId}/submit', 'Submit the session.', { body: { submissionToken: UID, answers: [{ sessionQuestionId: UID, response: 'B' }] } }),
      E('user', 'GET', '/practice-sessions/{id:sessionId}/assets/{assetId}', 'Image used by a session question.', { blob: true })
    ]],
    ['Guest sample sessions', 'Public sample sessions. A cookie (istudy_guest) is set by the first call and sent by the browser.', [
      E('public', 'POST', '/guest-practice/sessions', 'Start a sample session.', { body: { offeringId: UID, chapterId: null } }),
      E('public', 'GET', '/guest-practice/sessions/{id:sessionId}', 'Read a sample session.'),
      E('public', 'PUT', '/guest-practice/sessions/{id:sessionId}/drafts', 'Save answer drafts.', { body: { answers: [{ sessionQuestionId: UID, response: 'B' }] } }),
      E('public', 'PUT', '/guest-practice/sessions/{id:sessionId}/questions/{question:sessionQuestionId}/flag', 'Flag a question.', { body: { flagged: true } }),
      E('public', 'POST', '/guest-practice/sessions/{id:sessionId}/questions/{question:sessionQuestionId}/issues', 'Report an issue.', { body: { reason: 'UNCLEAR_WORDING' } }),
      E('public', 'POST', '/guest-practice/sessions/{id:sessionId}/submit', 'Submit the sample.', { body: { submissionToken: UID, answers: [{ sessionQuestionId: UID, response: 'B' }] } }),
      E('public', 'GET', '/guest-practice/sessions/{id:sessionId}/assets/{assetId}', 'Image used by a sample question.', { blob: true }),
      E('user', 'POST', '/guest-practice/sessions/{id:sessionId}/claim', 'Attach a submitted sample to the signed-in account.')
    ]],
    ['Students (me)', 'Enrolment, progress and activity of the signed-in student.', [
      E('user', 'GET', '/students/me/subjects', 'My enrolled subjects.'),
      E('user', 'PUT', '/students/me/subjects', 'Replace my enrolment. Body is an array of offering IDs, one level per subject.', { body: [] }),
      E('user', 'GET', '/students/me/progress', 'My progress in a course.', { query: ['offeringId!', 'chapterId'] }),
      E('user', 'GET', '/students/me/learning-profile', 'My learning profile for a course.', { query: ['offeringId!', 'chapterId'] }),
      E('user', 'GET', '/students/me/recommendations', 'Recommended practice.', { query: ['offeringId', 'chapterId'] }),
      E('user', 'GET', '/students/me/activity', 'Recent activity (days 1-31).', { query: ['days=7', 'zone=UTC'] }),
      E('user', 'GET', '/students/me/resumable-sessions', 'Unfinished sessions.'),
      E('user', 'GET', '/students/me/archived-sessions', 'Submitted sessions from archived courses.')
    ]],
    ['Parent links', 'Parent and student connections.', [
      E('user', 'GET', '/parent-links', 'My parent/student links.'),
      E('user', 'POST', '/parent-links', 'Parent requests a connection to a student.', { body: { studentEmail: 'student@example.com' } }),
      E('user', 'PUT', '/parent-links/{id:parentId}/approval', 'Student approves a parent request.'),
      E('user', 'GET', '/parent-links/students/{id:studentId}/subjects', 'Parent: a verified student\'s subjects.'),
      E('user', 'GET', '/parent-links/students/{id:studentId}/progress', 'Parent: a verified student\'s progress.', { query: ['offeringId!'] }),
      E('user', 'DELETE', '/parent-links/{parentId}/{studentId}', 'Revoke a connection.')
    ]],
    ['Notes', 'Study notes by course, chapter and subtopic.', [
      E('user', 'GET', '/notes', 'My notes and general notes.', { query: ['offeringId!', 'chapterId'] }),
      E('user', 'POST', '/notes', 'Create a note.', { body: { offeringId: UID, chapterId: null, sectionId: null, title: 'Title', content: '', color: '#FFF9C4', attachmentIds: [] } }),
      E('user', 'PUT', '/notes/{id:noteId}', 'Update a note.', { body: { offeringId: UID, chapterId: null, sectionId: null, title: 'Title', content: '', color: '#FFF9C4', attachmentIds: [] } }),
      E('user', 'GET', '/notes/{id:noteId}/attachments', 'Attachment asset IDs of a note.'),
      E('user', 'DELETE', '/notes/{id:noteId}', 'Delete a note.')
    ]],
    ['Assets', 'Images and stored files.', [
      E('user', 'POST', '/assets', 'Upload a PNG or JPEG up to 10 MB. Returns assetId.', { form: [['file', 'file']] }),
      E('user', 'GET', '/assets/{id:assetId}/content', 'Open an asset.', { blob: true })
    ]],
    ['Videos', 'Learning videos linked to subtopics.', [
      E('user', 'GET', '/videos', 'Videos of a course.', { query: ['offeringId!', 'chapterId'] })
    ]],
    ['Past papers', 'Published past exam papers and marking schemes.', [
      E('user', 'GET', '/past-papers', 'Past papers of a course.', { query: ['offeringId!', 'year'] }),
      E('user', 'GET', '/past-papers/{id:paperId}/marking-scheme', 'Marking scheme asset of a paper.')
    ]],
    ['Past questions', 'Approved past-paper questions by chapter.', [
      E('user', 'GET', '/past-questions', 'Past-paper questions of a chapter.', { query: ['chapterId!'] }),
      E('user', 'GET', '/chapter-past-questions', 'Past-paper question occurrences of a chapter.', { query: ['chapterId!'] }),
      E('user', 'GET', '/past-questions/{id:paperQuestionId}/assets', 'Images of a past-paper question.')
    ]],
    ['Feedback', 'Contact form.', [
      E('public', 'POST', '/feedback', 'Send a feedback message.', { body: { name: 'Test User', email: 'user@example.com', type: 'SUGGESTION', subject: 'Subject', message: 'Message' } })
    ]]
  ].map(([name, desc, eps]) => ({ name, desc, eps: eps.map(e => parse(e)) }));

  function parse(e) {
    const path = [], query = [];
    e.path.replace(/\{(\w+)(?::(\w+))?\}/g, (_, n, key) => { path.push({ name: n, key: key || n, req: true }); });
    for (const q of e.query || []) {
      const m = /^(\w+)(!?)(?:=(.*))?$/.exec(q);
      const opts = m[3] != null && m[3].includes('|') ? m[3].split('|') : null;
      query.push({ name: m[1], req: !!m[2], key: m[1], opts, def: opts ? opts[0] : (m[3] ?? '') });
    }
    return { ...e, pathParams: path, queryParams: query, mut: e.method !== 'GET' && !e.safe };
  }

  /* IDs seen in responses, kept with a readable name so inputs show names but send IDs. */
  const seen = new Map();   // key (e.g. chapterId) -> [ids]
  const labels = new Map(); // id -> readable name
  const meta = new Map();   // id -> { offeringId, chapterId }, used to narrow dependent dropdowns
  function remember(key, value, label, parent) {
    if (typeof value !== 'string' || !UUID.test(value)) return;
    if (!seen.has(key)) seen.set(key, []);
    const list = seen.get(key);
    if (!list.includes(value)) list.unshift(value);
    if (list.length > 500) list.pop();
    if (label && (!labels.has(value) || label.length >= labels.get(value).length)) labels.set(value, label);
    if (parent) meta.set(value, { ...meta.get(value), ...parent });
  }
  const clip = s => s.length > 70 ? s.slice(0, 70) + '…' : s;
  function nameFor(obj, key, first) {
    const str = k => typeof obj[k] === 'string' && obj[k] ? obj[k] : null;
    const base = key.replace(/Id$/, '');
    let n = str(base + 'Name') || str(base + 'Title') || str(base + 'Label');
    if (!n && first) {
      if (obj.subjectName && obj.levelName) n = obj.curriculumName ? offeringLabel(obj) : `${obj.subjectName} · ${obj.levelName}`;
      else {
        n = str('title') || str('name') || str('displayName') || str('prompt') || str('questionText') || str('text') || str('email');
        if (n && str('code')) n = obj.code + ' ' + n;
        if (!n && obj.kind) n = obj.kind + (obj.questionCount ? ` · ${obj.questionCount} questions` : '') + (obj.submittedAt ? ` · ${String(obj.submittedAt).slice(0, 10)}` : '');
      }
    }
    return n ? clip(n) : null;
  }
  const uuidOnly = o => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string' && UUID.test(v)));
  function harvest(data, depth = 0) {
    if (depth > 6 || data == null) return;
    if (Array.isArray(data)) return data.slice(0, 200).forEach(x => harvest(x, depth + 1));
    if (typeof data !== 'object') return;
    const idKeys = Object.keys(data).filter(k => /Id$/.test(k) && typeof data[k] === 'string');
    for (const [k, v] of Object.entries(data)) {
      if (/Id$/.test(k)) remember(k, v, nameFor(data, k, k === idKeys[0]),
        uuidOnly({ offeringId: k === 'offeringId' ? null : data.offeringId, chapterId: k === 'chapterId' ? null : data.chapterId }));
      else if (v && typeof v === 'object') harvest(v, depth + 1);
    }
  }

  const MANUAL = '__manual__';
  const isIdParam = key => /Id$/.test(key) || key === 'question';
  const suggestKeys = key => key === 'question' ? ['sessionQuestionId'] : [key];
  function idOptions(key, selected, ctx) {
    const ids = [...new Set(suggestKeys(key).flatMap(k => seen.get(k) || []))].filter(id => {
      const m = meta.get(id) || {};
      return (!ctx.offeringId || !m.offeringId || m.offeringId === ctx.offeringId)
        && (!ctx.chapterId || !m.chapterId || m.chapterId === ctx.chapterId);
    });
    const text = id => {
      if (!labels.has(id)) return id;
      const m = meta.get(id) || {};
      const where = [!ctx.chapterId && m.chapterId, !ctx.offeringId && m.offeringId]
        .map(p => p && labels.get(p)).filter(Boolean);
      return `${labels.get(id)}${where.length ? ' · ' + where.join(' · ') : ''} (${id.slice(0, 8)})`;
    };
    return `<option value="">— choose by name —</option>${
      ids.map((id, i) => `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(text(id, i))}</option>`).join('')
    }<option value="${MANUAL}"${selected === MANUAL ? ' selected' : ''}>Enter an ID manually…</option>`;
  }
  const idPicker = (kind, name, key) =>
    `<div><select data-kind="${kind}" data-name="${esc(name)}" data-idkey="${esc(key)}">${idOptions(key, '', {})}</select><input data-manual hidden placeholder="paste an ID" style="margin-top:6px"></div>`;
  const readValue = el => el.matches('select[data-idkey]') && el.value === MANUAL
    ? el.parentNode.querySelector('[data-manual]').value.trim() : el.value.trim();
  function refreshSelects(root) {
    root.querySelectorAll('.ep-body').forEach(body => {
      const pick = name => { const s = body.querySelector(`select[data-idkey][data-name="${name}"]`); return s && UUID.test(s.value) ? s.value : null; };
      const ctx = { offeringId: pick('offeringId'), chapterId: pick('chapterId') };
      body.querySelectorAll('select[data-idkey]').forEach(sel => { sel.innerHTML = idOptions(sel.dataset.idkey, sel.value, ctx); });
    });
  }
  async function seedChapters(offeringId) {
    (await chaptersOf(offeringId)).slice().reverse()
      .forEach(c => remember('chapterId', c.chapterId, clip(`${c.code} ${c.title}`), { offeringId }));
  }
  async function seedSections(offeringId) {
    await seedChapters(offeringId);
    [...(await sectionMap(offeringId))].reverse()
      .forEach(([id, s]) => remember('sectionId', id, clip(s.section), { offeringId, chapterId: s.chapterId }));
  }

  /* Rendering ------------------------------------------------------------------ */
  const accessBadge = a => badge(a === 'admin' ? 'admin only' : a === 'user' ? 'signed in' : 'public', a === 'admin' ? 'warn' : a === 'user' ? 'info' : 'ok');
  const methodBadge = m => `<span class="badge m-${m}">${m}</span>`;

  function field(label, html, hint = '') {
    return `<div class="fg"><label>${esc(label)}</label>${html}${hint ? `<div class="hint">${esc(hint)}</div>` : ''}</div>`;
  }

  function endpointCard(e, i) {
    const params = e.pathParams.map(p => field(p.name + ' (path)', isIdParam(p.key)
      ? idPicker('path', p.name, p.key)
      : `<input data-kind="path" data-name="${esc(p.name)}" placeholder="${esc(p.key)}">`));
    for (const q of e.queryParams) {
      const input = q.opts
        ? `<select data-kind="query" data-name="${q.name}">${q.opts.map(o => `<option value="${esc(o)}">${esc(o || 'any')}</option>`).join('')}</select>`
        : isIdParam(q.key) ? idPicker('query', q.name, q.key)
        : `<input data-kind="query" data-name="${q.name}" value="${esc(q.def)}">`;
      params.push(field(q.name + (q.req ? ' *' : ''), input));
    }
    for (const [name, type, def] of e.form || []) {
      params.push(field(name, type === 'file' ? `<input type="file" data-kind="form" data-name="${name}">`
        : type === 'bool' ? `<label class="inline"><input type="checkbox" data-kind="form" data-name="${name}" data-bool="1"> true</label>`
        : `<input data-kind="form" data-name="${name}" value="${esc(def || '')}">`));
    }
    const body = e.body !== undefined
      ? field('JSON body', `<textarea data-kind="body" rows="${Math.min(14, JSON.stringify(e.body, null, 2).split('\n').length + 1)}" spellcheck="false">${esc(JSON.stringify(e.body, null, 2))}</textarea>`) : '';
    return `<details class="ep" data-i="${i}">
      <summary>${methodBadge(e.method)} <code>${esc(BASE + e.path)}</code> ${accessBadge(e.access)}${e.mut ? ' ' + badge('changes data', 'warn') : ''}
        <span class="ep-desc">${esc(e.desc)}</span></summary>
      <div class="ep-body">
        ${params.length || body ? `<div class="grid2">${params.join('')}</div>${body}` : '<p class="hint">No parameters.</p>'}
        <div class="actions"><button class="btn primary" data-send="${i}">Send</button></div>
        <div class="ep-out"></div>
      </div></details>`;
  }

  function dataView(data) {
    const rows = Array.isArray(data) ? data
      : data && typeof data === 'object' ? ['items', 'children', 'questions', 'chapters'].map(k => data[k]).find(Array.isArray) : null;
    const flat = rows && rows.length && rows.every(r => r && typeof r === 'object' && !Array.isArray(r)) ? rows : null;
    const json = `<pre class="json">${esc(JSON.stringify(data, null, 2))}</pre>`;
    if (!flat) return json;
    const cols = [...new Set(flat.slice(0, 50).flatMap(r => Object.keys(r)))];
    const cell = v => v == null ? '' : typeof v === 'object' ? `<code>${esc(JSON.stringify(v).slice(0, 80))}</code>` : esc(String(v).slice(0, 120));
    return `<div class="count">${flat.length} row(s)</div>
      <div class="view-toggle"><button class="btn sm" data-view="table">Table</button> <button class="btn sm" data-view="json">JSON</button></div>
      <div data-pane="table"><div class="table-wrap"><table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
        flat.slice(0, 200).map(r => `<tr>${cols.map(c => `<td>${cell(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
      <div data-pane="json" hidden>${json}</div>`;
  }

  async function send(e, card, out) {
    const val = (kind, name) => card.querySelector(`[data-kind="${kind}"][data-name="${name}"]`);
    let path = e.path;
    for (const p of e.pathParams) {
      const v = readValue(val('path', p.name));
      if (!v) throw new Error(`Enter ${p.name}.`);
      path = path.replace(new RegExp(`\\{${p.name}(?::\\w+)?\\}`), encodeURIComponent(v));
    }
    const url = new URL(BASE + path, location.origin);
    for (const q of e.queryParams) {
      const v = readValue(val('query', q.name));
      if (q.req && !v) throw new Error(`Enter ${q.name}.`);
      if (v) url.searchParams.set(q.name, v);
    }
    const init = { method: e.method, headers: {} };
    if (e.access !== 'public' && token) init.headers.Authorization = 'Bearer ' + token;
    if (e.form) {
      const form = new FormData();
      for (const [name, type] of e.form) {
        const el = val('form', name);
        if (type === 'file') { if (!el.files[0]) throw new Error('Choose a file.'); form.append(name, el.files[0]); }
        else form.append(name, type === 'bool' ? el.checked : el.value);
      }
      init.body = form;
    } else if (e.body !== undefined) {
      const text = card.querySelector('[data-kind="body"]').value;
      try { JSON.parse(text); } catch { throw new Error('The JSON body is not valid.'); }
      init.headers['Content-Type'] = 'application/json';
      init.body = text;
    }
    if (e.mut && !confirm(`${e.method} ${url.pathname}\n\nThis changes data. Send it?`)) return;
    out.innerHTML = '<div class="count">Sending…</div>';
    const t0 = performance.now();
    const res = await fetch(url, init);
    const ms = Math.round(performance.now() - t0);
    const head = `<div class="count">${badge(`${res.status} ${res.statusText}`, res.ok ? 'ok' : 'warn')} ${ms} ms · <code>${esc(e.method + ' ' + url.pathname + url.search)}</code></div>`;
    if (e.blob && res.ok) {
      const href = URL.createObjectURL(await res.blob());
      window.open(href, '_blank');
      setTimeout(() => URL.revokeObjectURL(href), 60000);
      out.innerHTML = head + '<p class="hint">Opened in a new tab.</p>';
      return;
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (res.ok && data) {
      harvest(data);
      refreshSelects($('#exMain'));
    }
    out.innerHTML = head + (data !== null ? dataView(data) : text ? `<pre class="json">${esc(text)}</pre>` : '<p class="hint">Empty response.</p>');
  }

  /* Panel ------------------------------------------------------------------------ */
  window.apiExplorer = function (p) {
    let current = 0;
    p.innerHTML = `
      <style>
        .ex { display: flex; gap: 18px; align-items: flex-start; }
        .ex-nav { width: 210px; min-width: 210px; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 0; position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow-y: auto; }
        .ex-nav button { display: flex; justify-content: space-between; width: 100%; text-align: left; border: 0; border-left: 3px solid transparent; background: none; padding: 7px 12px; font-size: .82rem; color: #4a5568; cursor: pointer; }
        .ex-nav button:hover { background: #f7fafc; }
        .ex-nav button.on { background: #ebf8ff; color: #2b6cb0; border-left-color: #3b82d4; font-weight: 700; }
        .ex-nav small { color: #a0aec0; }
        .ex-main { flex: 1; min-width: 0; }
        details.ep { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; margin-bottom: 8px; }
        details.ep summary { padding: 9px 12px; cursor: pointer; display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; }
        .ep-desc { flex-basis: 100%; color: #718096; font-size: .78rem; }
        .ep-body { padding: 4px 14px 14px; border-top: 1px solid #f0f4f8; }
        .badge.m-GET { background: #ebf8ff; color: #2b6cb0; border-color: #bee3f8; }
        .badge.m-POST { background: #f0fff4; color: #276749; border-color: #9ae6b4; }
        .badge.m-PUT { background: #fffaf0; color: #7b341e; border-color: #fbd38d; }
        .badge.m-DELETE { background: #fff5f5; color: #9b2c2c; border-color: #fed7d7; }
        pre.json { max-height: 420px; }
        .view-toggle { margin-bottom: 6px; }
        @media (max-width: 768px) { .ex { flex-direction: column; } .ex-nav { width: 100%; position: static; max-height: none; } }
      </style>
      <div class="filter-bar"><div class="ff"><label>Filter endpoints</label><input id="exFilter" placeholder="path, method or description"></div>
        <div class="ff"><p class="hint" style="margin:0">Endpoints are grouped by resource. Expand one, fill the parameters and press Send to see live data. ID parameters are chosen by name (the ID is sent). Pick a course first to narrow chapters and subtopics; IDs found in responses are added to the lists.</p></div></div>
      <div class="ex"><div class="ex-nav" id="exNav"></div><div class="ex-main" id="exMain"></div></div>`;

    const nav = $('#exNav', p), main = $('#exMain', p), filter = $('#exFilter', p);
    const match = (e, f) => !f || `${e.method} ${e.path} ${e.desc}`.toLowerCase().includes(f);

    function render() {
      const f = filter.value.trim().toLowerCase();
      nav.innerHTML = RESOURCES.map((r, i) => {
        const n = r.eps.filter(e => match(e, f)).length;
        return n || !f ? `<button data-r="${i}" class="${i === current ? 'on' : ''}"><span>${esc(r.name)}</span><small>${n}</small></button>` : '';
      }).join('');
      const r = RESOURCES[current];
      const eps = r.eps.map((e, k) => [e, k]).filter(([e]) => match(e, f));
      main.innerHTML = `<h3 style="margin:0 0 4px">${esc(r.name)}</h3><p class="intro">${esc(r.desc)}</p>${
        eps.length ? eps.map(([e, k]) => endpointCard(e, `${current}-${k}`)).join('') : empty('No endpoints match.')}`;
      refreshSelects(main);
    }

    nav.onclick = ev => { const b = ev.target.closest('[data-r]'); if (b) { current = +b.dataset.r; render(); } };
    filter.oninput = () => {
      const f = filter.value.trim().toLowerCase();
      if (!RESOURCES[current].eps.some(e => match(e, f))) {
        const next = RESOURCES.findIndex(r => r.eps.some(e => match(e, f)));
        if (next >= 0) current = next;
      }
      render();
    };
    main.onchange = safe(async ev => {
      const sel = ev.target.closest('select[data-idkey]');
      if (!sel) return;
      sel.parentNode.querySelector('[data-manual]').hidden = sel.value !== MANUAL;
      if (sel.dataset.name === 'offeringId' && UUID.test(sel.value)) await seedSections(sel.value);
      refreshSelects(sel.closest('.ep-body'));
    });
    main.onclick = safe(async ev => {
      const view = ev.target.closest('[data-view]');
      if (view) {
        const box = view.closest('.ep-out');
        box.querySelectorAll('[data-pane]').forEach(x => { x.hidden = x.dataset.pane !== view.dataset.view; });
        return;
      }
      const b = ev.target.closest('[data-send]');
      if (!b) return;
      const card = b.closest('details.ep');
      const [ri, ei] = b.dataset.send.split('-').map(Number);
      b.disabled = true;
      try { await send(RESOURCES[ri].eps[ei], card, $('.ep-out', card)); }
      finally { b.disabled = false; }
    });

    // Offer the published courses (and their chapters) by name.
    offerings().then(async list => {
      list.slice().reverse().forEach(o => remember('offeringId', o.offeringId, offeringLabel(o)));
      await Promise.allSettled(list.map(o => seedChapters(o.offeringId)));
    }).catch(() => {}).finally(() => refreshSelects(main));
    render();
  };
})();
