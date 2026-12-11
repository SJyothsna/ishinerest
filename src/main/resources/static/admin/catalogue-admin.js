'use strict';

/*
 * Catalogue tabs: courses, subjects & levels, chapters, subtopics, objectives and bulk import.
 * Loaded before app.js; relies on its helpers (`api`, `listView`, `modal`, `wireCascade`, `CAT`, ...) at call time.
 */

/* ───────────────────────── CSV / JSON input ───────────────────────── */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x.trim())) rows.push(row);
  return rows.map(r => r.map(x => x.trim()));
}

/* Returns { get(row, name), rows } for a CSV whose header names are matched ignoring case and punctuation. */
function csvTable(text, required) {
  const [head, ...rows] = parseCsv(text);
  if (!head) throw new Error('The CSV is empty.');
  const idx = Object.fromEntries(head.map((h, i) => [h.toLowerCase().replace(/[^a-z]/g, ''), i]));
  for (const [key, label] of required) if (!(key in idx)) throw new Error(`The CSV needs a "${label}" column.`);
  return { rows, get: (r, key) => (idx[key] != null ? r[idx[key]] ?? '' : '').trim() };
}

const isFalse = v => ['false', 'no', 'n', '0', 'optional'].includes(String(v).trim().toLowerCase());

/* CSV columns: chapterCode, chapterTitle, [chapterDescription], [topicCode, topicTitle], [objectiveCode, objectiveTitle, required] */
function structureFromCsv(text) {
  const { rows, get } = csvTable(text, [['chaptercode', 'chapterCode'], ['chaptertitle', 'chapterTitle']]);
  const chapters = new Map();
  rows.forEach((r, n) => {
    const at = `Row ${n + 2}`;
    const code = get(r, 'chaptercode');
    if (!code) throw new Error(`${at}: chapterCode is required.`);
    let chapter = chapters.get(code);
    if (!chapter) {
      chapter = { code, title: get(r, 'chaptertitle'), topics: new Map() };
      const description = get(r, 'chapterdescription');
      if (description) chapter.description = description;
      chapters.set(code, chapter);
    }
    const topicCode = get(r, 'topiccode');
    if (!topicCode) {
      if (get(r, 'objectivecode')) throw new Error(`${at}: an objective needs a topicCode.`);
      return;
    }
    let topic = chapter.topics.get(topicCode);
    if (!topic) {
      topic = { code: topicCode, title: get(r, 'topictitle'), objectives: [] };
      chapter.topics.set(topicCode, topic);
    }
    const objectiveCode = get(r, 'objectivecode');
    if (objectiveCode) topic.objectives.push({
      code: objectiveCode, title: get(r, 'objectivetitle'), required: !isFalse(get(r, 'required') || 'true')
    });
  });
  return [...chapters.values()].map(c => ({ ...c, topics: [...c.topics.values()] }));
}

function structureFromInput(text) {
  const t = text.trim();
  if (!t) throw new Error('Paste or upload the structure first.');
  if (t[0] === '{' || t[0] === '[') {
    let d;
    try { d = JSON.parse(t); } catch { throw new Error('The JSON is not valid.'); }
    const chapters = Array.isArray(d) ? d : d.chapters;
    if (!Array.isArray(chapters)) throw new Error('The JSON needs a "chapters" list.');
    return chapters;
  }
  return structureFromCsv(t);
}

/* CSV columns: type (subject|curriculum|level), code, name, [countryCode], [sortOrder] */
function referenceFromInput(text) {
  const t = text.trim();
  if (!t) throw new Error('Paste or upload the subjects, curricula and levels first.');
  if (t[0] === '{') {
    try { return JSON.parse(t); } catch { throw new Error('The JSON is not valid.'); }
  }
  const { rows, get } = csvTable(t, [['type', 'type'], ['code', 'code'], ['name', 'name']]);
  const out = { subjects: [], curricula: [], levels: [] };
  rows.forEach((r, n) => {
    const type = get(r, 'type').toLowerCase();
    const item = { code: get(r, 'code'), name: get(r, 'name') };
    if (type === 'subject') out.subjects.push(item);
    else if (type === 'curriculum') out.curricula.push({ ...item, countryCode: get(r, 'countrycode') || null });
    else if (type === 'level') out.levels.push({ ...item, sortOrder: get(r, 'sortorder') === '' ? null : Number(get(r, 'sortorder')) });
    else throw new Error(`Row ${n + 2}: type must be subject, curriculum or level.`);
  });
  return out;
}

const STRUCTURE_CSV = `chapterCode,chapterTitle,topicCode,topicTitle,objectiveCode,objectiveTitle,required
CH1,Motion,,,,,
CH1,Motion,T1,Speed and velocity,O1,Calculate average speed,true
CH1,Motion,T1,Speed and velocity,O2,Read distance-time graphs,false
CH1,Motion,T2,Acceleration,O1,Define acceleration,true
CH2,Forces,T1,Newton's laws,O1,State Newton's three laws,true
`;
const STRUCTURE_JSON = {
  chapters: [{ code: 'CH1', title: 'Motion', topics: [{ code: 'T1', title: 'Speed and velocity', objectives: [{ code: 'O1', title: 'Calculate average speed', required: true }] }] }]
};
const REFERENCE_CSV = `type,code,name,countryCode,sortOrder
subject,PHYSICS,Physics,,
curriculum,IE,Ireland,IE,
level,JUNIOR-CERT,Junior Certificate,,1
`;

const countSummary = counts => Object.entries(counts || {})
  .map(([k, v]) => `${v} ${k.replace(/([A-Z])/g, ' $1').toLowerCase()}`).join(', ') || 'nothing changed';

/* Textarea + file picker + template buttons used by the bulk forms. */
function inputBox(label, csvTemplate, jsonTemplate) {
  return `<div class="fg"><label>${esc(label)}</label><textarea data-bulk rows="12" spellcheck="false"></textarea>
    <div class="hint"><input type="file" data-file accept=".csv,.json,text/csv,application/json" style="width:auto">
      or <button class="btn sm" type="button" data-tpl="csv">Insert CSV template</button>
      ${jsonTemplate ? '<button class="btn sm" type="button" data-tpl="json">Insert JSON template</button>' : ''}</div></div>`;
}

function wireInputBox(root, csvTemplate, jsonTemplate) {
  const area = $('[data-bulk]', root);
  $('[data-file]', root).onchange = async e => { const f = e.target.files[0]; if (f) area.value = await f.text(); };
  root.querySelectorAll('[data-tpl]').forEach(b => {
    b.onclick = () => { area.value = b.dataset.tpl === 'csv' ? csvTemplate : JSON.stringify(jsonTemplate, null, 2); };
  });
  return area;
}

/* ───────────────────────── courses ───────────────────────── */
const statusKind = s => s === 'PUBLISHED' ? 'ok' : s === 'DRAFT' ? 'warn' : '';

function courses(p) {
  p.innerHTML = '<div class="toolbar"><button class="btn primary" id="newCourse">New course</button></div><div id="courseList"></div>';
  const setStatus = (status, done) => async (o, ctx) => {
    if (!confirm(`${done} "${offeringLabel(o)}"?`)) return;
    await api('PUT', `${CAT}/offerings/${o.offeringId}/status`, { body: { status } });
    cache.clear(); notify(`Course ${status.toLowerCase()}`); ctx.reload();
  };
  const list = listView($('#courseList', p), {
    intro: 'Courses start as drafts. Add chapters, subtopics and objectives, then publish so students and question banks can use the course.',
    fields: [F.text('Search', 'subject, level, curriculum'),
      { name: 'status', label: 'Status', type: 'select', options: [['DRAFT', 'Draft'], ['PUBLISHED', 'Published'], ['ARCHIVED', 'Archived']] }],
    load: async v => (await allOfferings()).filter(o => has(offeringLabel(o), v.q) && (!v.status || o.status === v.status)),
    cols: [
      col('Subject', 'subjectName'), col('Level', 'levelName'), col('Curriculum', 'curriculumName'),
      col('Track', 'trackCode'), col('Syllabus', 'syllabusVersion'), col('Chapters', 'chapterCount'),
      { h: 'Status', v: o => badge(o.status, statusKind(o.status)) + (o.isStarter ? ' ' + badge('starter', 'warn') : '') },
      { h: 'ID', v: o => short(o.offeringId) },
      { h: '', v: (o, i) => rowActions(
        btn('structure', 'Add structure', i),
        o.status === 'DRAFT' ? btn('publish', 'Publish', i, 'success') : '',
        o.status === 'PUBLISHED' ? btn('preview', 'Preview', i) : '',
        o.status === 'PUBLISHED' ? btn('options', 'Sample options', i) : '',
        o.status === 'ARCHIVED' ? btn('restore', 'Restore to draft', i) : btn('archive', 'Archive', i, 'danger')) }
    ],
    actions: {
      structure: o => structureForm(o),
      publish: setStatus('PUBLISHED', 'Publish'),
      archive: setStatus('ARCHIVED', 'Archive'),
      restore: setStatus('DRAFT', 'Restore to draft'),
      preview: async o => showJson('Preview · ' + offeringLabel(o), await api('GET', `${API}/catalogue/offerings/${o.offeringId}/preview`)),
      options: async o => showJson('Sample options · ' + offeringLabel(o), await api('GET', `${API}/catalogue/offerings/${o.offeringId}/sample-options`))
    }
  });
  $('#newCourse', p).onclick = safe(() => newCourseForm(list));
}

/* Full subject setup: subject, curriculum and level (existing or new), track, version and an optional structure, in one atomic request. */
async function newCourseForm(list) {
  const opt = await api('GET', `${CAT}/options`);
  const NEW = '__new__';
  const inactive = i => i.status === 'INACTIVE' ? ' (inactive)' : '';
  const kinds = [
    ['subject', 'Subject', opt.subjects, i => i.name + inactive(i), ''],
    ['curriculum', 'Curriculum', opt.curricula, i => `${i.name}${i.countryCode ? ' · ' + i.countryCode : ''}${inactive(i)}`,
      '<input data-f="countryCode" placeholder="Country, e.g. IE" maxlength="2">'],
    ['level', 'Level', opt.levels, i => i.name, '']
  ];
  const pick = ([kind, label, items, text, extra]) => `<div class="fg"><label>${label} *</label>
    <select data-pick="${kind}"><option value="">— Select —</option>${items.map(i => `<option value="${esc(i.code)}">${esc(text(i))}</option>`).join('')}<option value="${NEW}">＋ New ${label.toLowerCase()}…</option></select>
    <div data-new="${kind}" class="grid2" style="margin-top:6px" hidden>
      <input data-f="code" placeholder="Code, e.g. ${kind === 'subject' ? 'PHYSICS' : kind === 'level' ? 'JUNIOR-CERT' : 'IE'}">
      <input data-f="name" placeholder="Name">${extra}</div></div>`;
  const body = modal('New course', `
    <p class="intro">Pick existing subject, curriculum and level, or add new ones. The course is created as a draft with the chapters you include.</p>
    <div class="grid2">${kinds.map(pick).join('')}
      <div class="fg"><label>Track *</label><select id="cTrack"><option>FOUNDATION</option><option>ORDINARY</option><option>HIGHER</option></select>
        <div class="hint">Question banks for a course must use the 2.0 format, and each question is either COMMON or marked for that track.</div></div>
      <div class="fg"><label>Syllabus version *</label><input id="cVersion" maxlength="50" placeholder="e.g. 2025"></div></div>
    <section><h4>Structure (optional)</h4>
      <p class="hint">Chapters, subtopics and objectives from CSV or JSON. You can add more later.</p>
      ${inputBox('Chapters, subtopics and objectives', STRUCTURE_CSV, STRUCTURE_JSON)}</section>
    <div class="actions"><button class="btn primary" id="cSave">Create draft course</button></div>`);
  const area = wireInputBox(body, STRUCTURE_CSV, STRUCTURE_JSON);
  body.addEventListener('change', e => {
    const s = e.target.closest('[data-pick]');
    if (s) body.querySelector(`[data-new="${s.dataset.pick}"]`).hidden = s.value !== NEW;
  });
  const ref = ([kind, label, items]) => {
    const value = body.querySelector(`[data-pick="${kind}"]`).value;
    if (!value) throw new Error(`Choose a ${label.toLowerCase()}.`);
    if (value === NEW) {
      const v = f => body.querySelector(`[data-new="${kind}"] [data-f="${f}"]`)?.value.trim() || '';
      return { code: v('code'), name: v('name'), ...(kind === 'curriculum' ? { countryCode: v('countryCode') || null } : {}) };
    }
    const item = items.find(i => i.code === value);
    return { code: item.code, name: item.name, ...(kind === 'curriculum' ? { countryCode: item.countryCode } : {}) };
  };
  $('#cSave', body).onclick = safe(async () => {
    const [subject, curriculum, level] = kinds.map(ref);
    const chapters = area.value.trim() ? structureFromInput(area.value) : undefined;
    const r = await api('POST', `${CAT}/courses`, {
      body: { subject, curriculum, level, trackCode: $('#cTrack', body).value, syllabusVersion: $('#cVersion', body).value.trim(), chapters }
    });
    cache.clear(); closeModal();
    notify(`Draft course created: ${countSummary(r.counts)}`);
    list.reload();
  });
}

/* Add structure to an existing course. */
function structureForm(o) {
  const body = modal('Add structure · ' + offeringLabel(o), `
    <p class="intro">Existing codes are updated and new ones added. Every row is checked first; if one is invalid nothing is saved.</p>
    ${inputBox('Chapters, subtopics and objectives (CSV or JSON)', STRUCTURE_CSV, STRUCTURE_JSON)}
    <div class="actions"><button class="btn primary" id="sImport">Import</button></div>`);
  const area = wireInputBox(body, STRUCTURE_CSV, STRUCTURE_JSON);
  $('#sImport', body).onclick = safe(async () => {
    const r = await importStructure(o.offeringId, area.value);
    closeModal(); notify(`Imported: ${countSummary(r.counts)}`);
  });
}

async function importStructure(offeringId, text) {
  const chapters = structureFromInput(text);
  const r = await api('POST', `${CAT}/offerings/${offeringId}/structure`, { body: { chapters } });
  cache.clear();
  return r;
}

/* ───────────────────────── single add forms ───────────────────────── */
const addInput = (name, label, attrs = '') => `<div class="fg"><label>${label}</label><input data-f="${name}" ${attrs}></div>`;

/*
 * "Several at once" for the add forms. The JSON is the body of the structure endpoint, with the parent course, chapter and
 * subtopic filled in from what is selected. `check` makes sure the JSON stays under the selected parent.
 */
const BULK = {
  chapters: {
    sample: () => ({
      chapters: [
        {
          code: 'MATH-CH1', title: 'Algebra', description: 'Expressions, equations and inequalities', sortOrder: 1,
          topics: [
            {
              code: 'MATH-CH1-T1', title: 'Linear equations', sortOrder: 1,
              objectives: [
                { code: 'MATH-CH1-T1-O1', title: 'Solve one-step and two-step linear equations', required: true },
                { code: 'MATH-CH1-T1-O2', title: 'Solve equations with brackets and fractions', required: true },
                { code: 'MATH-CH1-T1-O3', title: 'Form an equation from a word problem', required: false }
              ]
            },
            {
              code: 'MATH-CH1-T2', title: 'Simultaneous equations', sortOrder: 2,
              objectives: [
                { code: 'MATH-CH1-T2-O1', title: 'Solve two linear equations by elimination', required: true },
                { code: 'MATH-CH1-T2-O2', title: 'Solve two linear equations by substitution', required: true }
              ]
            }
          ]
        },
        {
          code: 'MATH-CH2', title: 'Geometry', description: 'Angles, triangles and circles', sortOrder: 2,
          topics: [
            {
              code: 'MATH-CH2-T1', title: 'Angles and triangles', sortOrder: 1,
              objectives: [
                { code: 'MATH-CH2-T1-O1', title: 'Calculate unknown angles in a triangle', required: true },
                { code: 'MATH-CH2-T1-O2', title: 'Apply the exterior angle theorem', required: false }
              ]
            }
          ]
        }
      ]
    }),
    check: () => {}
  },
  sections: {
    sample: ({ chapter }) => {
      const c = chapter?.code ?? 'MATH-CH1';
      return {
        chapters: [{
          code: c, title: chapter?.title ?? 'Algebra',
          topics: [
            {
              code: `${c}-T3`, title: 'Quadratic equations', sortOrder: 3,
              objectives: [
                { code: `${c}-T3-O1`, title: 'Solve quadratic equations by factorising', required: true },
                { code: `${c}-T3-O2`, title: 'Solve quadratic equations using the formula', required: false }
              ]
            },
            { code: `${c}-T4`, title: 'Inequalities', sortOrder: 4 }
          ]
        }]
      };
    },
    check: (chapters, { chapter }) => {
      if (chapters.length !== 1 || chapters[0].code !== chapter.code)
        throw new Error(`These subtopics are added to chapter ${chapter.code} only. Keep "code": "${chapter.code}" and list them under "topics".`);
    }
  },
  objectives: {
    sample: ({ chapter, section }) => {
      const t = section?.code ?? 'MATH-CH1-T1';
      return {
        chapters: [{
          code: chapter?.code ?? 'MATH-CH1', title: chapter?.title ?? 'Algebra',
          topics: [{
            code: t, title: section?.title ?? 'Linear equations',
            objectives: [
              { code: `${t}-O4`, title: 'Rearrange a formula to change its subject', required: true },
              { code: `${t}-O5`, title: 'Check a solution by substitution', required: false }
            ]
          }]
        }]
      };
    },
    check: (chapters, { chapter, section }) => {
      const topics = chapters.length === 1 ? chapters[0].topics || [] : [];
      if (chapters.length !== 1 || chapters[0].code !== chapter.code || topics.length !== 1 || topics[0].code !== section.code)
        throw new Error(`These objectives are added to subtopic ${section.code} of chapter ${chapter.code} only. Keep both codes and list the objectives under "objectives".`);
    }
  }
};

/* Modal with cascading selects (course → chapter → subtopic), fields marked data-f, "Save" and "Save and add another". */
async function addForm(title, levels, fieldsHtml, save, ctx, bulk) {
  const labels = { offering: 'Course', chapter: 'Chapter', section: 'Subtopic' };
  const body = modal(title, `
    <div class="grid2">${levels.map(t => `<div class="fg"><label>${labels[t]} *</label><select data-type="${t}"><option value="">— Select —</option></select></div>`).join('')}</div>
    ${bulk ? `<div class="toolbar" style="justify-content:flex-start;gap:6px"><button class="btn sm primary" type="button" data-mode="one">One</button>
      <button class="btn sm" type="button" data-mode="many">Several at once (JSON)</button></div>` : ''}
    <div data-pane="one">${fieldsHtml}
      <div class="actions"><button class="btn primary" data-a="save">Save</button><button class="btn" data-a="more">Save and add another</button></div></div>
    ${bulk ? `<div data-pane="many" hidden>
      <div class="hint" data-parent></div>
      <div class="fg"><label>JSON *</label><textarea data-json rows="16" spellcheck="false" style="font-family:monospace"></textarea>
        <div class="hint"><button class="btn sm" type="button" data-b="sample">Insert sample</button>
          The sample follows the selection above. Existing codes are updated and new ones added. If any row is invalid, nothing is saved.</div></div>
      <div class="actions"><button class="btn primary" data-b="import">Add all</button></div></div>` : ''}`);
  const cascade = wireCascade(body);
  await cascade.ready;
  const preset = ctx.values || {};
  for (const t of levels) if (preset[t + 'Id']) await cascade.choose(t, preset[t + 'Id']);
  const field = n => body.querySelector(`[data-f="${n}"]`);
  const val = n => field(n).value.trim();
  const num = n => val(n) === '' ? null : Number(val(n));
  const picked = t => body.querySelector(`[data-type="${t}"]`).value;
  const pane = n => body.querySelector(`[data-pane="${n}"]`);
  const area = body.querySelector('[data-json]');
  const parents = async () => {
    const o = picked('offering'), c = levels.includes('chapter') ? picked('chapter') : '', s = levels.includes('section') ? picked('section') : '';
    return {
      chapter: c ? (await chaptersOf(o)).find(x => x.chapterId === c) : null,
      section: s ? (await sectionsOf(c)).find(x => x.sectionId === s) : null
    };
  };
  let autoText = '';
  /* Fills the sample for the current selection, unless the admin has already typed their own JSON. */
  const refill = async force => {
    const p = await parents();
    body.querySelector('[data-parent]').textContent = levels
      .map(t => body.querySelector(`[data-type="${t}"]`).selectedOptions[0]?.textContent).filter(t => t && !t.startsWith('—')).join(' › ')
      || 'Choose the parent above first.';
    if (force || !area.value.trim() || area.value === autoText) { autoText = JSON.stringify(bulk.sample(p), null, 2); area.value = autoText; }
  };
  if (bulk) body.addEventListener('change', safe(e => {
    if (e.target.matches('select[data-type]') && !pane('many').hidden) return refill();
  }));
  body.onclick = safe(async e => {
    const m = e.target.closest('button[data-mode]');
    if (m) {
      for (const n of ['one', 'many']) pane(n).hidden = n !== m.dataset.mode;
      body.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('primary', x === m));
      if (m.dataset.mode === 'many') await refill();
      return;
    }
    const k = e.target.closest('button[data-b]');
    if (k && k.dataset.b === 'sample') return refill(true);
    if (k) {
      for (const t of levels) if (!picked(t)) throw new Error(`Choose a ${labels[t].toLowerCase()}.`);
      let d;
      try { d = JSON.parse(area.value); } catch { throw new Error('The JSON is not valid.'); }
      const chapters = Array.isArray(d) ? d : d?.chapters;
      if (!Array.isArray(chapters) || !chapters.length) throw new Error('The JSON needs a "chapters" list.');
      bulk.check(chapters, await parents());
      const r = await api('POST', `${CAT}/offerings/${picked('offering')}/structure`, { body: { chapters } });
      cache.clear(); notify(`Added: ${countSummary(r.counts)}`); ctx.reload?.(); closeModal();
      return;
    }
    const b = e.target.closest('button[data-a]'); if (!b) return;
    for (const t of levels) if (!picked(t)) throw new Error(`Choose a ${labels[t].toLowerCase()}.`);
    await save({ val, num, picked, field });
    cache.clear(); notify('Saved'); ctx.reload?.();
    if (b.dataset.a === 'more') {
      body.querySelectorAll('[data-f]').forEach(x => { if (x.type !== 'checkbox') x.value = ''; });
      body.querySelector('[data-f]')?.focus();
    } else closeModal();
  });
}

function withAdd(p, label, build, openForm) {
  p.innerHTML = `<div class="toolbar"><button class="btn primary" id="addBtn">${esc(label)}</button></div><div id="addList"></div>`;
  const list = build($('#addList', p));
  $('#addBtn', p).onclick = safe(() => openForm({ reload: list.reload, values: list.bar.values() }));
}

/* Edit modal. The code is read-only because question banks match chapters, subtopics and objectives by code. */
function editForm(title, row, fieldsHtml, save, ctx) {
  const body = modal(title, `${addInput('code', 'Code (cannot be changed)', 'disabled')}${fieldsHtml}
    <div class="actions"><button class="btn primary" data-a="save">Save</button></div>`);
  body.querySelectorAll('[data-f]').forEach(x => {
    if (x.type === 'checkbox') x.checked = !!row[x.dataset.f]; else x.value = row[x.dataset.f] ?? '';
  });
  const field = n => body.querySelector(`[data-f="${n}"]`);
  const val = n => field(n).value.trim();
  const num = n => val(n) === '' ? null : Number(val(n));
  body.onclick = safe(async e => {
    if (!e.target.closest('button[data-a="save"]')) return;
    await save({ val, num, field });
    cache.clear(); closeModal(); notify('Saved'); ctx.reload();
  });
}

/* The server removes unused records. Ones that questions, notes or learner history refer to are hidden instead and kept for history. */
async function remove(message, path, ctx) {
  if (!confirm(message)) return;
  const r = await api('DELETE', path);
  cache.clear();
  notify(r?.retired ? 'Removed from the catalogue. Questions and learner history were kept; adding the same code again restores it.' : 'Deleted');
  ctx.reload();
}

/* Permanent erase: shows exactly what happens and needs the code typed in full. */
async function eraseForm(label, collection, id, code, ctx) {
  const u = await api('GET', `${CAT}/${collection}/${id}/usage`);
  const body = modal(`Erase ${label} permanently · ${code}`, `
    <div class="alert err">This cannot be undone.</div>
    <p>This removes ${u.subtopics} subtopic(s), ${u.objectives} objective(s) and the placement of ${u.questions} question(s) in this course.</p>
    <p class="hint">The question records, their revisions and ${u.learnerAnswers} recorded learner answer(s) are kept as permanent evidence,
      but they no longer belong to this part of the course. ${u.notes} note(s) stay but are no longer attached to it.</p>
    <div class="fg"><label>Type <b>${esc(code)}</b> to confirm</label><input data-f="confirm" autocomplete="off"></div>
    <div class="actions"><button class="btn danger" data-a="erase" disabled>Erase permanently</button></div>`);
  const input = body.querySelector('[data-f="confirm"]'), go = body.querySelector('[data-a="erase"]');
  input.oninput = () => { go.disabled = input.value.trim() !== code; };
  go.onclick = safe(async () => {
    const r = await api('DELETE', `${CAT}/${collection}/${id}?permanent=true&confirm=${encodeURIComponent(input.value.trim())}`);
    cache.clear(); closeModal(); notify(`Erased ${label}: ${countSummary(r.counts)}`); ctx.reload();
  });
}

const chapterFields = addInput('title', 'Title *', 'maxlength="300"') + addInput('description', 'Description', 'maxlength="2000"')
  + addInput('sortOrder', 'Order', 'type="number" min="0"');
const sectionFields = addInput('title', 'Title *', 'maxlength="300"') + addInput('sortOrder', 'Order', 'type="number" min="0"');
const objectiveFields = addInput('title', 'Title *', 'maxlength="300"')
  + '<label class="inline"><input type="checkbox" data-f="required"> Required</label>';

function chapters(p) {
  withAdd(p, 'Add chapter', host => listView(host, {
    fields: [F.offering(true)],
    load: v => chaptersOf(v.offeringId),
    cols: [col('Code', 'code'), col('Title', 'title'), col('Description', 'description'), col('Order', 'sortOrder'),
      { h: 'ID', v: c => short(c.chapterId) },
      { h: '', v: (c, i) => rowActions(btn('sections', 'Subtopics', i), btn('edit', 'Edit', i), btn('delete', 'Delete', i, 'danger'), btn('erase', 'Erase…', i, 'danger')) }],
    actions: {
      sections: async c => {
        const list = await sectionsOf(c.chapterId);
        modal('Subtopics · ' + c.title, list.length ? table([col('Code', 'code'), col('Title', 'title'), col('Order', 'sortOrder'), { h: 'ID', v: s => short(s.sectionId) }], list) : empty('No subtopics.'));
      },
      edit: (c, ctx) => editForm('Edit chapter · ' + c.code, c, chapterFields,
        f => api('PUT', `${CAT}/chapters/${c.chapterId}`, { body: { title: f.val('title'), description: f.val('description') || null, sortOrder: f.num('sortOrder') } }), ctx),
      erase: (c, ctx) => eraseForm('chapter', 'chapters', c.chapterId, c.code, ctx),
      delete: (c, ctx) => remove(`Delete chapter "${c.code} ${c.title}" and all of its subtopics and objectives? If questions or learner activity use it, it is hidden instead and its history is kept.`, `${CAT}/chapters/${c.chapterId}`, ctx)
    }
  }), ctx => addForm('Add chapter', ['offering'],
    addInput('code', 'Code *', 'maxlength="120" placeholder="e.g. CH1"') + addInput('title', 'Title *', 'maxlength="300"')
      + addInput('description', 'Description', 'maxlength="2000"') + addInput('sortOrder', 'Order (blank = last)', 'type="number" min="0"'),
    async f => api('POST', `${CAT}/offerings/${f.picked('offering')}/chapters`, {
      body: { code: f.val('code'), title: f.val('title'), description: f.val('description') || null, sortOrder: f.num('sortOrder') }
    }), ctx, BULK.chapters));
}

function sections(p) {
  withAdd(p, 'Add subtopic', host => listView(host, {
    fields: [F.offering(true), F.chapter(true)],
    load: v => sectionsOf(v.chapterId),
    cols: [col('Code', 'code'), col('Title', 'title'), col('Order', 'sortOrder'), { h: 'ID', v: s => short(s.sectionId) },
      { h: '', v: (s, i) => rowActions(btn('edit', 'Edit', i), btn('delete', 'Delete', i, 'danger'), btn('erase', 'Erase…', i, 'danger')) }],
    actions: {
      edit: (s, ctx) => editForm('Edit subtopic · ' + s.code, s, sectionFields,
        f => api('PUT', `${CAT}/sections/${s.sectionId}`, { body: { title: f.val('title'), sortOrder: f.num('sortOrder') } }), ctx),
      erase: (s, ctx) => eraseForm('subtopic', 'sections', s.sectionId, s.code, ctx),
      delete: (s, ctx) => remove(`Delete subtopic "${s.code} ${s.title}" and its objectives? If questions or learner activity use it, it is hidden instead and its history is kept.`, `${CAT}/sections/${s.sectionId}`, ctx)
    }
  }), ctx => addForm('Add subtopic', ['offering', 'chapter'],
    addInput('code', 'Code *', 'maxlength="120" placeholder="e.g. T1"') + addInput('title', 'Title *', 'maxlength="300"')
      + addInput('sortOrder', 'Order (blank = last)', 'type="number" min="0"'),
    async f => api('POST', `${CAT}/chapters/${f.picked('chapter')}/sections`, {
      body: { code: f.val('code'), title: f.val('title'), sortOrder: f.num('sortOrder') }
    }), ctx, BULK.sections));
}

function objectives(p) {
  withAdd(p, 'Add objective', host => listView(host, {
    fields: [F.offering(true), F.chapter(), F.section()],
    load: async v => {
      const [list, map] = await Promise.all([
        api('GET', `${API}/content/question-bank-objectives`, { query: { offeringId: v.offeringId } }),
        sectionMap(v.offeringId)
      ]);
      return list.map(o => ({ ...o, ...(map.get(o.sectionId) || {}) }))
        .filter(o => (!v.chapterId || o.chapterId === v.chapterId) && (!v.sectionId || o.sectionId === v.sectionId));
    },
    cols: [col('Chapter', 'chapter'), col('Subtopic', 'section'), col('Code', 'code'), col('Title', 'title'),
      { h: 'Required', v: o => o.required ? badge('required', 'ok') : badge('optional') },
      { h: '', v: (o, i) => rowActions(btn('edit', 'Edit', i), btn('delete', 'Delete', i, 'danger')) }],
    actions: {
      edit: (o, ctx) => editForm('Edit objective · ' + o.code, o, objectiveFields,
        f => api('PUT', `${CAT}/objectives/${o.objectiveId}`, { body: { title: f.val('title'), required: f.field('required').checked } }), ctx),
      delete: (o, ctx) => remove(`Delete objective "${o.code} ${o.title}"? Questions mapped to it stay but become unmapped.`, `${CAT}/objectives/${o.objectiveId}`, ctx)
    }
  }), ctx => addForm('Add objective', ['offering', 'chapter', 'section'],
    addInput('code', 'Code *', 'maxlength="120" placeholder="e.g. O1"') + addInput('title', 'Title *', 'maxlength="300"')
      + '<label class="inline"><input type="checkbox" data-f="required" checked> Required</label>',
    async f => api('POST', `${CAT}/sections/${f.picked('section')}/objectives`, {
      body: { code: f.val('code'), title: f.val('title'), required: f.field('required').checked }
    }), ctx, BULK.objectives));
}

/* ───────────────────────── subjects, curricula, levels ───────────────────────── */
const REFERENCE = [
  ['Subjects', 'subjects', 'subject', [['code', 'Code *', 'e.g. PHYSICS'], ['name', 'Name *', 'e.g. Physics']], o => o.subjects,
    [col('Code', 'code'), col('Name', 'name'), { h: 'Status', v: r => badge(r.status, r.status === 'ACTIVE' ? 'ok' : 'warn') }]],
  ['Curricula', 'curricula', 'curriculum', [['code', 'Code *', 'e.g. IE'], ['name', 'Name *', 'e.g. Ireland'], ['countryCode', 'Country (2 letters)', 'IE']], o => o.curricula,
    [col('Code', 'code'), col('Name', 'name'), col('Country', 'countryCode'), { h: 'Status', v: r => badge(r.status, r.status === 'ACTIVE' ? 'ok' : 'warn') }]],
  ['Levels', 'levels', 'level', [['code', 'Code *', 'e.g. JUNIOR-CERT'], ['name', 'Name *', 'e.g. Junior Certificate'], ['sortOrder', 'Order (blank = last)', '1']], o => o.levels,
    [col('Code', 'code'), col('Name', 'name'), col('Order', 'sortOrder')]]
];

function referenceData(p) {
  subTabs(p, REFERENCE.map(([title, path, one, fields, pick, cols]) => [title, sp => {
    sp.innerHTML = `<div class="form-card"><h3>Add ${one}</h3>
      <div class="grid2">${fields.map(([n, label, ph]) => addInput(n, label, `placeholder="${ph}"${n === 'sortOrder' ? ' type="number" min="0"' : ''}`)).join('')}</div>
      <div class="actions"><button class="btn primary" data-add>Add ${one}</button></div></div><div data-list></div>`;
    let raw = false, rows = [];
    const draw = () => {
      $('[data-list]', sp).innerHTML = rows.length
        ? `<div class="count">${rows.length} record(s) ${btn('json', raw ? 'View table' : 'View JSON')}</div>${
          raw ? `<pre style="max-height:60vh">${esc(JSON.stringify(rows, null, 2))}</pre>` : table(cols, rows)}`
        : empty(`No ${title.toLowerCase()} yet.`);
    };
    const load = async () => {
      rows = pick(await api('GET', `${CAT}/options`));
      draw();
    };
    $('[data-list]', sp).onclick = e => { if (e.target.closest('button[data-a="json"]')) { raw = !raw; draw(); } };
    $('[data-add]', sp).onclick = safe(async () => {
      const body = {};
      fields.forEach(([n]) => {
        const v = sp.querySelector(`[data-f="${n}"]`).value.trim();
        if (v !== '') body[n] = n === 'sortOrder' ? Number(v) : v;
      });
      const r = await api('POST', `${CAT}/${path}`, { body });
      cache.clear();
      notify(r.reactivated ? `Existing ${one} reactivated` : `${one[0].toUpperCase() + one.slice(1)} added`);
      sp.querySelectorAll('[data-f]').forEach(x => { x.value = ''; });
      await load();
    });
    load().catch(e => notify(e.message, 'err'));
  }]));
}

/* ───────────────────────── bulk import ───────────────────────── */
function bulkImport(p) {
  subTabs(p, [
    ['Chapters, subtopics & objectives', sp => {
      sp.innerHTML = `<div class="form-card"><h3>Add structure to a course</h3>
        <p class="intro">One row per objective (or per subtopic or chapter). Existing codes are updated and new ones added. Every row is checked first; if one is invalid nothing is saved.</p>
        <div class="fg"><label>Course *</label><select data-type="offering"><option value="">— Select —</option></select></div>
        ${inputBox('Structure (CSV or JSON) *', STRUCTURE_CSV, STRUCTURE_JSON)}
        <div class="actions"><button class="btn primary" data-go>Import</button></div><div data-out style="margin-top:12px"></div></div>`;
      wireCascade(sp);
      const area = wireInputBox(sp, STRUCTURE_CSV, STRUCTURE_JSON);
      $('[data-go]', sp).onclick = safe(async () => {
        const offeringId = $('[data-type="offering"]', sp).value;
        if (!offeringId) throw new Error('Choose a course.');
        const r = await importStructure(offeringId, area.value);
        $('[data-out]', sp).innerHTML = `<div class="alert ok">Imported: ${esc(countSummary(r.counts))}</div>`;
      });
    }],
    ['Subjects, curricula & levels', sp => {
      sp.innerHTML = `<div class="form-card"><h3>Add subjects, curricula and levels</h3>
        <p class="intro">CSV columns: type (subject, curriculum or level), code, name, countryCode, sortOrder. Codes that already exist are reused.</p>
        ${inputBox('Reference data (CSV or JSON) *', REFERENCE_CSV, { subjects: [{ code: 'PHYSICS', name: 'Physics' }], curricula: [{ code: 'IE', name: 'Ireland', countryCode: 'IE' }], levels: [{ code: 'JUNIOR-CERT', name: 'Junior Certificate', sortOrder: 1 }] })}
        <div class="actions"><button class="btn primary" data-go>Import</button></div><div data-out style="margin-top:12px"></div></div>`;
      const area = wireInputBox(sp, REFERENCE_CSV, { subjects: [{ code: 'PHYSICS', name: 'Physics' }], curricula: [{ code: 'IE', name: 'Ireland', countryCode: 'IE' }], levels: [{ code: 'JUNIOR-CERT', name: 'Junior Certificate', sortOrder: 1 }] });
      $('[data-go]', sp).onclick = safe(async () => {
        const r = await api('POST', `${CAT}/reference-data`, { body: referenceFromInput(area.value) });
        cache.clear();
        const made = k => (r[k] || []).filter(x => x.created).length;
        $('[data-out]', sp).innerHTML = `<div class="alert ok">Done: ${made('subjects')} subject(s), ${made('curricula')} curriculum(s) and ${made('levels')} level(s) added; existing ones were reused.</div>`;
      });
    }]
  ]);
}
