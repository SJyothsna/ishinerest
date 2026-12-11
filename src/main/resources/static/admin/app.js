'use strict';

/* ───────────────────────── helpers ───────────────────────── */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = 'istudyAdminToken';
let token = sessionStorage.getItem(KEY);
let me = null;
const API = '/api/v1';

async function api(method, path, { query, body, form, blob, anon } = {}) {
  const url = new URL(path, location.origin);
  for (const [k, v] of Object.entries(query || {})) if (v !== '' && v != null && v !== false) url.searchParams.set(k, v);
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(url, { method, headers, body: payload });
  if (res.status === 401 && !anon) { signOut(true); throw new Error('Session expired. Sign in again.'); }
  if (!res.ok) {
    let m = res.statusText || 'Request failed';
    try { m = (await res.json()).message || m; } catch { /* no body */ }
    throw new Error(`${m} (${res.status})`);
  }
  if (blob) return res.blob();
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function notify(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'alert ' + kind;
  el.textContent = msg;
  $('#toast').append(el);
  setTimeout(() => el.remove(), kind === 'err' ? 9000 : 4000);
}
const safe = fn => async (...a) => { try { await fn(...a); } catch (e) { notify(e.message, 'err'); } };

function modal(title, html) {
  $('#modalTitle').textContent = title;
  $('#modalBody').onclick = null;
  $('#modalBody').innerHTML = html;
  $('#modal').hidden = false;
  return $('#modalBody');
}
const closeModal = () => { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; };
const showJson = (title, data) => modal(title, `<pre>${esc(JSON.stringify(data, null, 2))}</pre>`);

async function openAsset(id, download) {
  const blob = await api('GET', `${API}/assets/${id}/content`, { blob: true });
  const url = URL.createObjectURL(blob);
  if (download) { const a = document.createElement('a'); a.href = url; a.download = id; a.click(); }
  else window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* ───────────────────────── catalogue lookups (cached) ───────────────────────── */
const cache = new Map();
const cached = (k, f) => {
  if (!cache.has(k)) cache.set(k, f().catch(e => { cache.delete(k); throw e; }));
  return cache.get(k);
};
/* Admin lookups include draft courses so they can be built before they are published. */
const CAT = `${API}/content/catalogue`;
const allOfferings = () => cached('oa', () => api('GET', `${CAT}/offerings`));
const offerings = () => cached('o', async () => (await allOfferings()).filter(o => o.status !== 'ARCHIVED'));
const chaptersOf = id => cached('c' + id, () => api('GET', `${CAT}/offerings/${id}/chapters`));
const sectionsOf = id => cached('s' + id, () => api('GET', `${CAT}/chapters/${id}/sections`));
const objectivesFor = (offeringId, chapterId, sectionId) => cached(`ob${sectionId}`, async () =>
  (await api('GET', `${API}/content/inventory`, { query: { offeringId, chapterId, sectionId } })).children);
const sectionMap = id => cached('sm' + id, async () => {
  const chapters = await chaptersOf(id);
  const lists = await Promise.all(chapters.map(c => sectionsOf(c.chapterId)));
  const map = new Map();
  chapters.forEach((c, i) => lists[i].forEach(s => map.set(s.sectionId, {
    chapterId: c.chapterId, chapter: `${c.code} ${c.title}`, section: `${s.code} ${s.title}`
  })));
  return map;
});
const offeringLabel = o => `${o.subjectName} · ${o.levelName}${o.trackCode && o.trackCode !== 'COMMON' ? ' · ' + o.trackCode : ''} · ${o.curriculumName} ${o.syllabusVersion || ''}`.trim()
  + (o.status && o.status !== 'PUBLISHED' ? ` [${o.status.toLowerCase()}]` : '');
const offeringName = async id => { const o = (await offerings()).find(x => x.offeringId === id); return o ? offeringLabel(o) : String(id).slice(0, 8); };

/* ───────────────────────── rendering helpers ───────────────────────── */
const badge = (t, kind = '') => `<span class="badge ${kind}">${esc(t)}</span>`;
const short = id => `<code>${esc(String(id ?? '').slice(0, 8))}</code>`;
const when = v => v ? esc(String(v).replace('T', ' ').slice(0, 16)) : '';
const btn = (a, label, i = 0, cls = '', dis = false) => `<button class="btn sm ${cls}" data-a="${a}" data-i="${i}"${dis ? ' disabled' : ''}>${esc(label)}</button>`;
const rowActions = (...b) => `<div class="row-actions">${b.join('')}</div>`;
const col = (h, k) => ({ h, v: r => esc(r[k]) });
const table = (cols, rows) => `<div class="table-wrap"><table><thead><tr>${cols.map(c => `<th>${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${
  rows.map((r, i) => `<tr>${cols.map(c => `<td>${c.v(r, i)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const empty = m => `<div class="empty">${esc(m)}</div>`;
const cards = (items) => `<div class="cards">${items.map(([l, v]) => `<div class="card"><b>${esc(v ?? 0)}</b><span>${esc(l)}</span></div>`).join('')}</div>`;

/* Cascading offering → chapter → section → objective selects inside `root`. */
function wireCascade(root) {
  const sel = t => root.querySelector(`[data-type="${t}"]`);
  const fill = (t, items) => {
    const s = sel(t); if (!s) return;
    s.innerHTML = s.options[0].outerHTML + items.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  };
  const clear = (...ts) => ts.forEach(t => fill(t, []));
  const cascades = {
    offering: async () => {
      clear('chapter', 'section', 'objective');
      const v = sel('offering').value;
      if (v && sel('chapter')) fill('chapter', (await chaptersOf(v)).map(c => [c.chapterId, `${c.code} ${c.title}`]));
    },
    chapter: async () => {
      clear('section', 'objective');
      const v = sel('chapter').value;
      if (v && sel('section')) fill('section', (await sectionsOf(v)).map(s => [s.sectionId, `${s.code} ${s.title}`]));
    },
    section: async () => {
      clear('objective');
      const v = sel('section').value;
      if (v && sel('objective')) fill('objective', (await objectivesFor(sel('offering').value, sel('chapter').value, v)).map(o => [o.objectiveId, `${o.code} ${o.title}`]));
    }
  };
  for (const t of Object.keys(cascades)) if (sel(t)) sel(t).addEventListener('change', safe(cascades[t]));
  /* A select marked data-archived also lists archived courses, e.g. banks that were uploaded before a course was archived. */
  const withArchived = sel('offering')?.dataset.archived;
  const label = o => o.status === 'ARCHIVED' ? `${offeringLabel(o)} — archived ${String(o.offeringId).slice(0, 8)}` : offeringLabel(o);
  const ready = sel('offering')
    ? (withArchived ? allOfferings() : offerings()).then(list => fill('offering', list.map(o => [o.offeringId, label(o)]))).catch(e => notify(e.message, 'err'))
    : Promise.resolve();
  return {
    ready,
    choose: async (t, v) => { sel(t).value = v; await cascades[t]?.(); },
    reset: () => { clear('chapter', 'section', 'objective'); }
  };
}

/* Filter bar: fields are { name, label, type, ... }. Types: offering|chapter|section|objective|select|text|number|checkbox */
function filterBar(fields, onApply) {
  const el = document.createElement('div');
  el.className = 'filter-bar';
  const ctl = f => {
    const n = `name="${f.name}" data-type="${f.type}"${f.archived ? ' data-archived="1"' : ''}`;
    if (f.type === 'text') return `<input ${n} placeholder="${esc(f.placeholder || '')}">`;
    if (f.type === 'number') return `<input ${n} type="number" min="${f.min ?? ''}" placeholder="${esc(f.placeholder || '')}">`;
    if (f.type === 'checkbox') return `<label class="inline"><input ${n} type="checkbox"> ${esc(f.hint || '')}</label>`;
    const opts = (f.options || []).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    return `<select ${n}><option value="">${f.type === 'select' ? '— Any —' : '— Select —'}</option>${opts}</select>`;
  };
  el.innerHTML = fields.map(f => `<div class="ff"><label>${esc(f.label)}${f.required ? ' *' : ''}</label>${ctl(f)}</div>`).join('')
    + '<div class="ff buttons"><button class="btn primary" data-a="apply">Apply</button><button class="btn" data-a="reset">Reset</button></div>';
  const cascade = wireCascade(el);
  const field = n => el.querySelector(`[name="${n}"]`);
  const values = () => Object.fromEntries(fields.map(f => [f.name, f.type === 'checkbox' ? field(f.name).checked : field(f.name).value.trim()]));
  el.addEventListener('click', e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    if (b.dataset.a === 'reset') {
      fields.forEach(f => { const x = field(f.name); if (f.type === 'checkbox') x.checked = false; else x.value = ''; });
      cascade.reset();
    }
    onApply();
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) onApply(); });
  return { el, values, ready: cascade.ready, choose: cascade.choose, field };
}

/* Generic filtered list. load(values, page) → array | { items, total, page, pageSize, summary }. */
function listView(panel, { fields = [], load, cols, actions = {}, intro = '', autoLoad = true }) {
  panel.innerHTML = `${intro ? `<p class="intro">${intro}</p>` : ''}<div class="fb"></div><div class="result"></div>`;
  const result = $('.result', panel);
  let rows = [], page = 0, last = {}, data = null, raw = false;
  const bar = filterBar(fields, () => { page = 0; run(); });
  $('.fb', panel).append(bar.el);
  if (!fields.length) $('.fb', panel).hidden = true;

  /* Draws the loaded records as a table, or as raw JSON when the "View JSON" toggle is on. */
  function render() {
    let html = data.summary || '';
    html += rows.length
      ? `<div class="count">${data.total ?? rows.length} record(s) ${btn('json', raw ? 'View table' : 'View JSON')}</div>${
        raw ? `<pre style="max-height:60vh">${esc(JSON.stringify(rows, null, 2))}</pre>` : table(typeof cols === 'function' ? cols(last) : cols, rows)}`
      : empty('No records match these filters.');
    if (data.total != null) {
      const pages = Math.max(Math.ceil(data.total / data.pageSize), 1);
      html += `<div class="pager">${btn('prev', 'Previous', 0, '', page <= 0)} Page ${page + 1} of ${pages} ${btn('next', 'Next', 0, '', page + 1 >= pages)}</div>`;
    }
    result.innerHTML = html;
  }

  async function run() {
    const v = bar.values(); last = v;
    const missing = fields.filter(f => f.required && !v[f.name]);
    if (missing.length) { result.innerHTML = empty(`Choose ${missing.map(f => f.label).join(', ')} to list records.`); return; }
    result.innerHTML = empty('Loading…');
    try {
      data = await load(v, page);
      rows = Array.isArray(data) ? data : data.items;
      render();
    } catch (e) { result.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
  }

  result.addEventListener('click', async e => {
    const b = e.target.closest('button[data-a]'); if (!b || b.disabled) return;
    const a = b.dataset.a;
    if (a === 'prev') { page--; return run(); }
    if (a === 'next') { page++; return run(); }
    if (a === 'json') { raw = !raw; return render(); }
    try { await actions[a]?.(rows[+b.dataset.i], { reload: run, values: last, bar }); } catch (err) { notify(err.message, 'err'); }
  });
  if (autoLoad) bar.ready.then(run);
  return { reload: run, bar };
}

function subTabs(panel, defs) {
  panel.innerHTML = `<div class="subtabs">${defs.map(([n], i) => `<button data-i="${i}">${esc(n)}</button>`).join('')}</div><div class="subpanel"></div>`;
  const sp = $('.subpanel', panel);
  const go = i => {
    panel.querySelectorAll('.subtabs button').forEach((b, j) => b.classList.toggle('on', i === j));
    defs[i][1](sp);
  };
  $('.subtabs', panel).addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(+b.dataset.i); });
  go(0);
  return { go };
}

const F = {
  offering: (required = false, archived = false) => ({ name: 'offeringId', label: 'Course', type: 'offering', required, archived }),
  chapter: (required = false) => ({ name: 'chapterId', label: 'Chapter', type: 'chapter', required }),
  section: () => ({ name: 'sectionId', label: 'Subtopic', type: 'section' }),
  objective: () => ({ name: 'objectiveId', label: 'Objective', type: 'objective' }),
  text: (label = 'Search', placeholder = '') => ({ name: 'q', label, type: 'text', placeholder })
};
const has = (hay, needle) => !needle || String(hay ?? '').toLowerCase().includes(needle.toLowerCase());

/* Catalogue tabs (courses, chapters, subtopics, objectives, reference data, bulk import) live in catalogue-admin.js. */

/* ───────────────────────── tabs: content ───────────────────────── */
function coverage(p) {
  const level = v => !v.offeringId ? 'offering' : !v.chapterId ? 'chapter' : !v.sectionId ? 'section' : !v.objectiveId ? 'objective' : null;
  const n = (r, k) => r[k] ?? 0;
  const trio = (r, a, b, c) => `${n(r, a)} / ${n(r, b)} / ${n(r, c)}`;
  const idKey = { offering: 'offeringId', chapter: 'chapterId', section: 'sectionId', objective: 'objectiveId' };
  listView(p, {
    intro: 'Coverage of published questions. Pick a course, then drill into chapters, subtopics and objectives.',
    fields: [F.offering(), F.chapter(), F.section(), F.objective()],
    load: async v => {
      const d = await api('GET', `${API}/content/inventory`, { query: v });
      const c = d.counts;
      return {
        items: d.children,
        summary: cards([['Questions', c.questionCount], ['Set 1', c.set1Count], ['Set 2', c.set2Count], ['Unmapped', c.unmappedQuestions],
          ['Open issues', c.openIssues], ['Pending review', c.pendingReview], ['Required objectives', c.requiredObjectives],
          ['Missing objectives', c.missingObjectives], ['Single-family objectives', c.singleFamilyObjectives]])
      };
    },
    cols: v => {
      const lv = level(v);
      const name = lv === 'offering' ? { h: 'Course', v: r => esc(`${r.subjectName} · ${r.levelName} · ${r.trackCode}`) }
        : { h: 'Title', v: r => esc(`${r.code ?? ''} ${r.title ?? ''}`) };
      return [name,
        { h: 'Questions', v: r => n(r, 'questionCount') }, { h: 'Set 1', v: r => n(r, 'set1Count') }, { h: 'Set 2', v: r => n(r, 'set2Count') },
        { h: 'S1 easy/med/hard', v: r => trio(r, 'set1Easy', 'set1Medium', 'set1Hard') },
        { h: 'S2 easy/med/hard', v: r => trio(r, 'set2Easy', 'set2Medium', 'set2Hard') },
        { h: 'S1 families', v: r => n(r, 'set1Families') },
        { h: '', v: (r, i) => lv === 'objective' ? '' : rowActions(btn('open', 'Drill down', i)) }];
    },
    actions: {
      open: async (r, ctx) => {
        const lv = level(ctx.values);
        await ctx.bar.choose(lv, r[idKey[lv]]);
        ctx.reload();
      }
    }
  });
}

function questions(p) {
  listView(p, {
    intro: 'Published questions. Questions are created by publishing question banks; open a question to correct its content or remap its objective.',
    fields: [F.offering(true), F.chapter(), F.section(), F.objective(),
      { name: 'set', label: 'Set', type: 'select', options: [['1', 'Set 1'], ['2', 'Set 2']] },
      { name: 'difficulty', label: 'Difficulty', type: 'select', options: [['FOUNDATION', 'Foundation'], ['INTERMEDIATE', 'Intermediate'], ['ADVANCED', 'Advanced']] },
      F.text('Search', 'prompt text or external id'),
      { name: 'unmapped', label: 'Objective', type: 'checkbox', hint: 'Unmapped only' }],
    load: (v, page) => {
      const { q, ...rest } = v;
      return api('GET', `${API}/content/inventory/questions`, { query: { ...rest, query: q, page } });
    },
    cols: [
      { h: 'Prompt', v: r => esc(String(r.prompt ?? '').slice(0, 160)) },
      { h: 'Set', v: r => esc(r.firstSet === r.lastSet ? r.firstSet : `${r.firstSet}–${r.lastSet}`) },
      { h: 'Difficulty', v: r => esc(r.firstDifficulty === r.lastDifficulty ? r.firstDifficulty : `${r.firstDifficulty} – ${r.lastDifficulty}`) },
      { h: 'ID', v: r => short(r.questionId) },
      { h: '', v: (r, i) => rowActions(btn('open', 'Open / edit', i)) }
    ],
    actions: { open: (r, ctx) => openQuestion(r.questionId, ctx.reload) }
  });
}

async function openQuestion(id, reload) {
  const d = await api('GET', `${API}/content/inventory/questions/${id}`);
  const q = d.question;
  const opts = Array.isArray(q.options) ? q.options : [];
  const multi = q.type === 'multiple' && opts.length;
  const answerHtml = multi
    ? `<div class="fg"><label>Correct answers</label>${opts.map(o => `<label class="inline"><input type="checkbox" data-ans="${esc(o.id)}"${(q.correctAnswers || []).includes(o.id) ? ' checked' : ''}> ${esc(o.id)}</label>`).join('')}</div>`
    : opts.length && q.correctAnswer !== undefined
      ? `<div class="fg"><label>Correct answer</label><select name="correctAnswer">${opts.map(o => `<option value="${esc(o.id)}"${o.id === q.correctAnswer ? ' selected' : ''}>${esc(o.id)}</option>`).join('')}</select></div>`
      : q.correctAnswer !== undefined
        ? `<div class="fg"><label>Correct answer</label><input name="correctAnswer" value="${esc(q.correctAnswer)}"></div>` : '';
  const body = modal(`Question · revision ${d.revisionNumber}`, `
    <div>${badge(q.type || 'question', 'info')} ${badge(q.difficulty || '')} ${short(id)}</div>
    <section><h4>Content</h4>
      <div class="fg"><label>Prompt</label><textarea name="prompt" rows="4">${esc(q.prompt)}</textarea></div>
      ${opts.map((o, i) => `<div class="fg"><label>Option ${esc(o.id)}</label><input data-opt="${i}" value="${esc(o.text)}"></div>`).join('')}
      ${answerHtml}
      ${Array.isArray(q.acceptedAnswers) ? `<div class="fg"><label>Accepted answers (one per line)</label><textarea name="acceptedAnswers" rows="3">${esc(q.acceptedAnswers.join('\n'))}</textarea></div>` : ''}
      <div class="fg"><label>Explanation</label><textarea name="explanation" rows="3">${esc(q.explanation)}</textarea></div>
      <div class="fg"><label>Hint</label><textarea name="hint" rows="2">${esc(q.hint)}</textarea></div>
      <div class="fg"><label>Correction note * (max 300)</label><input name="note" maxlength="300"></div>
      <label class="inline"><input type="checkbox" name="confirm"> I have reviewed this correction</label>
      <div class="actions"><button class="btn primary" data-a="save">Publish correction</button></div>
    </section>
    <section><h4>Placements (${d.placements.length})</h4>${d.placements.length ? table([
      { h: 'Course', v: r => esc(`${r.subjectName} · ${r.levelName} · ${r.trackCode}`) },
      { h: 'Chapter / subtopic', v: r => esc(`${r.chapterTitle} / ${r.sectionTitle}`) },
      { h: 'Set', v: r => esc(r.questionSet) }, { h: 'Difficulty', v: r => esc(r.difficulty) },
      { h: 'Objective', v: (r, i) => `<select data-obj="${i}"><option value="">— None —</option>${d.objectives.filter(o => o.sectionId === r.sectionId)
        .map(o => `<option value="${esc(o.objectiveId)}"${o.objectiveId === r.objectiveId ? ' selected' : ''}>${esc(o.code + ' ' + o.title)}</option>`).join('')}</select>` },
      { h: 'Family code', v: (r, i) => `<input data-fam="${i}" value="${esc(r.familyCode)}" style="min-width:120px">` },
      { h: '', v: (r, i) => btn('map', 'Save', i) }
    ], d.placements) : empty('No active placements.')}</section>
    <section><h4>Sources</h4>${d.sources.length ? table([col('Document', 'title'), col('Type', 'documentType'), col('Page', 'pageNumber'), col('Note', 'note')], d.sources) : empty('No sources.')}</section>
    <section><h4>Revisions</h4>${table([col('#', 'revisionNumber'), { h: 'Created', v: r => when(r.createdAt) }, col('Note', 'note'),
      { h: '', v: (r, i) => btn('rev', 'View', i) }], d.revisions)}<div id="revView"></div></section>`);

  body.onclick = safe(async e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const i = +b.dataset.i;
    if (b.dataset.a === 'rev') {
      const r = await api('GET', `${API}/content/inventory/questions/${id}/revisions/${d.revisions[i].revisionNumber}`);
      $('#revView', body).innerHTML = `<pre>${esc(JSON.stringify(r, null, 2))}</pre>`;
    } else if (b.dataset.a === 'map') {
      const pl = d.placements[i];
      const objective = body.querySelector(`[data-obj="${i}"]`).value || null;
      const family = body.querySelector(`[data-fam="${i}"]`).value.trim() || null;
      await api('PUT', `${API}/content/inventory/placements/${pl.placementId}/objective`, {
        body: { expectedObjectiveId: pl.objectiveId, expectedFamilyCode: pl.familyCode, objectiveId: objective, familyCode: family }
      });
      notify('Mapping saved'); cache.clear(); reload?.(); openQuestion(id, reload);
    } else if (b.dataset.a === 'save') {
      const f = n => body.querySelector(`[name="${n}"]`);
      const content = {};
      const set = (k, v) => { if (JSON.stringify(v) !== JSON.stringify(q[k] ?? (typeof v === 'string' ? '' : undefined))) content[k] = v; };
      set('prompt', f('prompt').value);
      if (opts.length) set('options', opts.map((o, j) => ({ ...o, text: body.querySelector(`[data-opt="${j}"]`).value })));
      if (multi) set('correctAnswers', [...body.querySelectorAll('[data-ans]')].filter(x => x.checked).map(x => x.dataset.ans));
      else if (f('correctAnswer')) set('correctAnswer', f('correctAnswer').value);
      if (f('acceptedAnswers')) set('acceptedAnswers', f('acceptedAnswers').value.split('\n').map(s => s.trim()).filter(Boolean));
      set('explanation', f('explanation').value);
      set('hint', f('hint').value);
      if (!Object.keys(content).length) throw new Error('Change at least one field before publishing.');
      await api('PUT', `${API}/content/inventory/questions/${id}`, {
        body: { expectedRevision: d.revisionNumber, reviewConfirmed: f('confirm').checked, note: f('note').value, content }
      });
      notify('Correction published'); reload?.(); openQuestion(id, reload);
    }
  });
}

/* Question banks */
/*
 * Sample 2.0 manifest for the selected chapter, subtopic, source type and question set. The subtopic's existing objectives are
 * included because the validator requires them, and expectedCounts match the questions listed.
 */
function bankSample({ chapter, section, objectives, set = 1, sourceType = 'TEXTBOOK' }) {
  const ch = chapter ?? { code: 'CH1', title: 'Chapter title' };
  const topic = section ?? { code: 'T1', title: 'Topic title' };
  const plan = objectives?.length ? objectives : [{ code: `${topic.code}-O1`, title: 'Objective title', required: true }];
  const target = plan.find(o => o.required) ?? plan[0];
  const base = `${topic.code}-S${set}`;
  const page = q => sourceType === 'TEXTBOOK' ? { ...q, sourcePage: 1 } : q;
  const label = set === 2 ? 'Set 2 variation' : 'Set 1';
  return {
    formatVersion: '2.0', sourceType, questionSet: set, coverageScope: 'TOPICS',
    chapters: [{
      code: ch.code, title: ch.title,
      topics: [{
        code: topic.code, title: topic.title,
        objectives: plan.map(o => ({ code: o.code, title: o.title, required: !!o.required })),
        expectedCounts: { EASY: 1, MEDIUM: 1, HARD: 0 },
        questions: [
          page({
            externalId: `${base}-Q1`, objectiveCode: target.code, familyCode: `${target.code}-F1`, type: 'single',
            prompt: `${label} · ${topic.title}: which statement matches "${target.title}"?`,
            options: [{ id: 'A', text: 'The correct statement' }, { id: 'B', text: 'A common mistake' }, { id: 'C', text: 'An unrelated statement' }],
            correctAnswer: 'A', explanation: 'Why A is correct.', difficulty: 'EASY'
          }),
          page({
            externalId: `${base}-Q2`, objectiveCode: target.code, familyCode: `${target.code}-F2`, type: 'multiple',
            prompt: `${label} · ${topic.title}: select all steps used for "${target.title}".`,
            options: [{ id: 'A', text: 'First correct step' }, { id: 'B', text: 'A wrong step' }, { id: 'C', text: 'Second correct step' }],
            correctAnswers: ['A', 'C'], explanation: 'A and C are the steps used.', difficulty: 'MEDIUM'
          })
        ]
      }]
    }]
  };
}

function banks(p) {
  subTabs(p, [
    ['Question banks', sp => listView(sp, {
      intro: 'Uploaded question banks only. Questions that were imported another way have no bank here; find them under Questions or Coverage.',
      fields: [F.offering(false, true),
        { name: 'status', label: 'Status', type: 'select', options: [['REVIEW', 'In review'], ['PUBLISHED', 'Published']] },
        { name: 'questionSet', label: 'Set', type: 'select', options: [['1', 'Set 1'], ['2', 'Set 2']] },
        F.text('Search', 'source or chapter title')],
      load: async v => {
        const [list, offs] = await Promise.all([api('GET', `${API}/content/question-banks`), allOfferings()]);
        return list.map(b => ({ ...b, course: offs.find(o => o.offeringId === b.offeringId) }))
          .filter(b => (!v.offeringId || b.offeringId === v.offeringId) && (!v.status || b.status === v.status)
            && (!v.questionSet || String(b.questionSet) === v.questionSet)
            && has(`${b.sourceTitle} ${(b.chapterTitles || []).join(' ')}`, v.q));
      },
      cols: [
        { h: 'Status', v: b => badge(b.status, b.status === 'PUBLISHED' ? 'ok' : 'warn') },
        { h: 'Course', v: b => esc(b.course ? offeringLabel(b.course) + (b.course.status === 'ARCHIVED' ? ' (archived)' : '') : String(b.offeringId).slice(0, 8)) },
        col('Set', 'questionSet'), col('Source', 'sourceTitle'),
        { h: 'Chapters', v: b => esc((b.chapterTitles || []).join(', ')) },
        col('Questions', 'questionCount'), { h: 'Created', v: b => when(b.createdAt) },
        { h: '', v: (b, i) => rowActions(btn('view', 'View', i), b.status !== 'PUBLISHED' ? btn('publish', 'Publish', i, 'success') : '') }
      ],
      actions: {
        view: async b => {
          const d = await api('GET', `${API}/content/question-banks/${b.importId}`);
          modal('Question bank', `<div>${badge(d.status, d.status === 'PUBLISHED' ? 'ok' : 'warn')} ${short(d.importId)}</div>
            <section><h4>Validation</h4><pre>${esc(JSON.stringify(d.validation, null, 2))}</pre></section>
            <section><h4>Manifest</h4><pre>${esc(JSON.stringify(d.manifest, null, 2))}</pre></section>`);
        },
        publish: async (b, ctx) => {
          const body = modal('Publish question bank', `<p>Publishing makes these questions live for students and replaces starter content where applicable.</p>
            <label class="inline"><input type="checkbox" id="rev"> I have reviewed answers, source pages and topic coverage</label>
            <div class="actions"><button class="btn success" id="go">Publish</button></div>`);
          $('#go', body).addEventListener('click', safe(async () => {
            const r = await api('POST', `${API}/content/question-banks/${b.importId}/publish`, { body: { reviewConfirmed: $('#rev', body).checked } });
            cache.clear(); closeModal(); notify(`Published (${r.uniqueQuestions ?? 0} unique questions)`); ctx.reload();
          }));
        }
      }
    })],
    ['Upload bank', sp => {
      sp.innerHTML = `<div class="form-card"><h3>Validate or upload a question bank</h3>
        <div class="grid2">
          <div class="fg"><label>Course *</label><select id="bOffering" data-type="offering"><option value="">— Select —</option></select></div>
          <div class="fg"><label>Source *</label><select id="bSource"><option value="">— Select —</option></select></div>
          <div class="fg"><label>Chapter</label><select id="bChapter" data-type="chapter"><option value="">— First chapter —</option></select></div>
          <div class="fg"><label>Subtopic</label><select id="bSection" data-type="section"><option value="">— First subtopic —</option></select></div>
          <div class="fg"><label>Question set</label><select id="bSet"><option value="1">Set 1</option><option value="2">Set 2</option></select></div>
        </div>
        <div class="fg"><label>Manifest JSON *</label><textarea id="bManifest" rows="14" spellcheck="false"></textarea>
          <div class="hint" id="bCtx"></div>
          <div class="hint"><input type="file" id="bFile" accept=".json,application/json" style="width:auto"> or <button class="btn sm" id="bTpl" type="button">Insert template</button>
            The template follows the course, chapter, subtopic, source and set selected above.</div></div>
        <div class="actions"><button class="btn" id="bValidate">Validate</button><button class="btn primary" id="bUpload">Upload for review</button></div>
        <div id="bOut" style="margin-top:12px"></div></div>`;
      wireCascade(sp);
      let sources = [], autoText = '';
      api('GET', `${API}/content/question-sources`).then(list => {
        sources = list;
        $('#bSource', sp).innerHTML += list.map(s => `<option value="${esc(s.documentId)}">${esc(s.title)} (${esc(s.sourceType)})</option>`).join('');
      }).then(() => refill(false)).catch(e => notify(e.message, 'err'));
      /* Builds the sample from the current selection. Unselected chapter or subtopic fall back to the first one of the course. */
      const sampleFor = async () => {
        const val = id => $(id, sp).value;
        const offeringId = val('#bOffering');
        let chapter = null, section = null, objectives = null;
        if (offeringId) {
          const chapters = await chaptersOf(offeringId);
          chapter = chapters.find(c => c.chapterId === val('#bChapter')) ?? chapters[0] ?? null;
          if (chapter) {
            const sections = await sectionsOf(chapter.chapterId);
            section = sections.find(s => s.sectionId === val('#bSection')) ?? sections[0] ?? null;
          }
          if (section) objectives = (await api('GET', `${API}/content/question-bank-objectives`, { query: { offeringId } }))
            .filter(o => o.sectionId === section.sectionId).map(({ code, title, required }) => ({ code, title, required }));
        }
        const source = sources.find(s => s.documentId === val('#bSource'));
        const sourceType = source?.sourceType ?? 'TEXTBOOK';
        const set = Number(val('#bSet'));
        const course = offeringId ? (await offerings()).find(o => o.offeringId === offeringId) : null;
        /* The upload endpoints reject these cases, so say so before the admin clicks Validate. */
        const problems = [
          course && course.status !== 'PUBLISHED' ? 'this course is not published, so banks cannot be validated or uploaded for it yet' : '',
          source?.offeringId && offeringId && source.offeringId !== offeringId ? 'this source is already linked to another course' : ''
        ].filter(Boolean);
        $('#bCtx', sp).textContent = `Template for: ${chapter ? chapter.code + ' › ' + (section?.code ?? 'no subtopic') : 'no course selected'} · Set ${set} · ${sourceType}${
          problems.length ? ' · Note: ' + problems.join('; ') : ''}`;
        return bankSample({ chapter, section, objectives, set, sourceType });
      };
      /* Refills the box unless the admin has typed their own JSON. */
      const refill = async force => {
        if (!force && $('#bManifest', sp).value.trim() && $('#bManifest', sp).value !== autoText) return;
        autoText = JSON.stringify(await sampleFor(), null, 2);
        $('#bManifest', sp).value = autoText;
      };
      sp.addEventListener('change', safe(e => {
        if (e.target.matches('#bOffering, #bChapter, #bSection, #bSource, #bSet')) return refill(false);
      }));
      $('#bTpl', sp).onclick = safe(() => refill(true));
      $('#bFile', sp).onchange = async e => { const f = e.target.files[0]; if (f) $('#bManifest', sp).value = await f.text(); };
      const payload = () => {
        let manifest;
        try { manifest = JSON.parse($('#bManifest', sp).value); } catch { throw new Error('Manifest is not valid JSON.'); }
        const offeringId = $('#bOffering', sp).value, documentId = $('#bSource', sp).value;
        if (!offeringId || !documentId) throw new Error('Choose a course and a source.');
        return { offeringId, documentId, manifest };
      };
      const out = (cls, html) => { $('#bOut', sp).innerHTML = `<div class="alert ${cls}">${html}</div>`; };
      $('#bValidate', sp).onclick = safe(async () => {
        const r = await api('POST', `${API}/content/question-banks/validate`, { body: payload() });
        $('#bOut', sp).innerHTML = `<div class="alert ${r.valid ? 'ok' : 'err'}">${r.valid ? 'Valid' : 'Not valid'}</div><pre>${esc(JSON.stringify(r, null, 2))}</pre>`;
      });
      $('#bUpload', sp).onclick = safe(async () => {
        const r = await api('POST', `${API}/content/question-banks`, { body: payload() });
        out('ok', `Uploaded. Import ${esc(r.importId)} is ready to review in the Question banks list.`);
      });
    }]
  ]);
}

/* Sources */
function sources(p) {
  subTabs(p, [
    ['Sources', sp => listView(sp, {
      fields: [F.text('Search', 'title'), F.offering(),
        { name: 'sourceType', label: 'Type', type: 'select', options: [['TEXTBOOK', 'Textbook (PDF)'], ['ORIGINAL', 'Original (JSON)']] }],
      load: async v => {
        const [list, offs] = await Promise.all([api('GET', `${API}/content/question-sources`), offerings()]);
        return list.map(s => ({ ...s, course: offs.find(o => o.offeringId === s.offeringId) }))
          .filter(s => has(s.title, v.q) && (!v.offeringId || s.offeringId === v.offeringId) && (!v.sourceType || s.sourceType === v.sourceType));
      },
      cols: [col('Title', 'title'), { h: 'Type', v: s => badge(s.sourceType, 'info') }, col('Licence', 'licenceStatus'),
        { h: 'Course', v: s => esc(s.course ? offeringLabel(s.course) : '') }, { h: 'Created', v: s => when(s.createdAt) },
        { h: 'ID', v: s => short(s.documentId) }, { h: '', v: (s, i) => rowActions(btn('download', 'Download', i)) }],
      actions: { download: s => openAsset(s.assetId, true) }
    })],
    ['Upload source', sp => {
      sp.innerHTML = `<div class="form-card"><h3>Upload a question source</h3>
        <div class="grid2">
          <div class="fg"><label>Title *</label><input id="sTitle" maxlength="300"></div>
          <div class="fg"><label>Kind</label><select id="sKind"><option value="TEXTBOOK">Textbook (PDF, up to 50 MB)</option><option value="ORIGINAL">Original questions (JSON, up to 5 MB)</option></select></div>
        </div>
        <div class="fg"><label>File *</label><input type="file" id="sFile" accept=".pdf,.json"></div>
        <label class="inline"><input type="checkbox" id="sLic"> I have permission to use this source</label>
        <div class="actions"><button class="btn primary" id="sGo">Upload</button></div></div>`;
      $('#sGo', sp).onclick = safe(async () => {
        const file = $('#sFile', sp).files[0];
        if (!file) throw new Error('Choose a file.');
        const form = new FormData();
        form.append('file', file); form.append('title', $('#sTitle', sp).value.trim());
        form.append('kind', $('#sKind', sp).value); form.append('licenceConfirmed', $('#sLic', sp).checked);
        const r = await api('POST', `${API}/content/question-sources`, { form });
        notify('Source uploaded: ' + r.documentId);
        $('#sTitle', sp).value = ''; $('#sFile', sp).value = ''; $('#sLic', sp).checked = false;
      });
    }]
  ]);
}

/* Issues */
function issues(p) {
  listView(p, {
    intro: 'Open question reports raised by students. Marking a report reviewed removes it from this list.',
    fields: [F.text('Search', 'subject, chapter, reason, prompt')],
    load: async v => (await api('GET', `${API}/content/question-issues`))
      .filter(i => has(`${i.subjectName} ${i.chapterName} ${i.reason} ${i.question?.prompt}`, v.q)),
    cols: [col('Subject', 'subjectName'), col('Chapter', 'chapterName'),
      { h: 'Question', v: i => esc(String(i.question?.prompt ?? '').slice(0, 140)) }, col('Reason', 'reason'), col('Rev', 'revisionNumber'),
      { h: '', v: (i, n) => rowActions(btn('view', 'View', n), btn('done', 'Mark reviewed', n, 'success')) }],
    actions: {
      view: i => showJson('Reported question', i.question),
      done: async (i, ctx) => {
        await api('PUT', `${API}/content/question-issues/${i.sessionQuestionId}`, { body: { reason: i.reason, reviewed: true } });
        notify('Marked reviewed'); ctx.reload();
      }
    }
  });
}

function jobs(p) {
  listView(p, {
    fields: [{ name: 'status', label: 'Status', type: 'select', options: [['QUEUED', 'Queued'], ['RUNNING', 'Running'], ['REVIEW', 'Review'], ['COMPLETED', 'Completed'], ['FAILED', 'Failed']] }, F.text('Search', 'chapter')],
    load: async v => (await api('GET', `${API}/content/jobs`)).filter(j => (!v.status || j.status === v.status) && has(j.chapterTitle, v.q)),
    cols: [col('Chapter', 'chapterTitle'), { h: 'Status', v: j => badge(j.status, j.status === 'COMPLETED' ? 'ok' : '') }, col('Error', 'errorCode'),
      { h: 'Created', v: j => when(j.createdAt) }, { h: 'ID', v: j => short(j.jobId) }]
  });
}

/* ───────────────────────── tabs: resources ───────────────────────── */
function notes(p) {
  p.innerHTML = '<div class="toolbar"><button class="btn primary" id="newNote">New note</button></div><div id="noteList"></div>';
  const list = listView($('#noteList', p), {
    intro: 'General notes are shared and read-only. Notes you create are editable and deletable.',
    fields: [F.offering(true), F.chapter()],
    load: v => api('GET', `${API}/notes`, { query: { offeringId: v.offeringId, chapterId: v.chapterId } }),
    cols: [col('Title', 'title'), col('Chapter', 'chapterName'), { h: 'Kind', v: n => badge(n.kind, n.kind === 'STUDENT' ? 'info' : '') },
      { h: 'Content', v: n => esc(String(n.content ?? '').slice(0, 120)) },
      { h: 'Colour', v: n => `<span class="mono" style="background:${esc(n.color || '#fff')}">${esc(n.color)}</span>` },
      { h: 'Updated', v: n => when(n.updatedAt) },
      { h: '', v: (n, i) => n.kind === 'STUDENT' ? rowActions(btn('edit', 'Edit', i), btn('del', 'Delete', i, 'danger')) : rowActions(btn('view', 'View', i)) }],
    actions: {
      view: n => showJson(n.title, n),
      edit: (n, ctx) => noteForm(n, ctx),
      del: async (n, ctx) => {
        if (!confirm(`Delete note "${n.title}"?`)) return;
        await api('DELETE', `${API}/notes/${n.id}`);
        notify('Note deleted'); ctx.reload();
      }
    }
  });
  $('#newNote', p).onclick = () => noteForm(null, { reload: list.reload, values: list.bar.values() });
}

async function noteForm(note, ctx) {
  const editing = !!note;
  const body = modal(editing ? 'Edit note' : 'New note', `
    ${editing ? '' : `<div class="grid2"><div class="fg"><label>Course *</label><select data-type="offering"><option value="">— Select —</option></select></div>
      <div class="fg"><label>Chapter</label><select data-type="chapter"><option value="">— None —</option></select></div></div>
      <div class="fg"><label>Subtopic</label><select data-type="section"><option value="">— None —</option></select></div>`}
    <div class="fg"><label>Title *</label><input id="nTitle" maxlength="300" value="${esc(note?.title)}"></div>
    <div class="fg"><label>Content</label><textarea id="nContent" rows="8">${esc(note?.content)}</textarea></div>
    <div class="grid2"><div class="fg"><label>Colour</label><input id="nColor" type="color" value="${esc(note?.color || '#FFF9C4')}"></div>
      <div class="fg"><label>Add images (PNG/JPEG)</label><input id="nFiles" type="file" accept="image/png,image/jpeg" multiple></div></div>
    <div class="actions"><button class="btn primary" id="nSave">${editing ? 'Save changes' : 'Create note'}</button></div>`);
  const cascade = editing ? null : wireCascade(body);
  if (cascade) {
    await cascade.ready;
    const f = ctx.values || {};
    if (f.offeringId) { await cascade.choose('offering', f.offeringId); if (f.chapterId) await cascade.choose('chapter', f.chapterId); }
  }
  const existing = editing ? (await api('GET', `${API}/notes/${note.id}/attachments`)).map(a => a.assetId) : [];
  $('#nSave', body).onclick = safe(async () => {
    const val = t => body.querySelector(`[data-type="${t}"]`)?.value || null;
    const offeringId = editing ? ctx.values.offeringId : val('offering');
    if (!offeringId) throw new Error('Choose a course.');
    const ids = [...existing];
    for (const file of $('#nFiles', body).files) {
      const form = new FormData(); form.append('file', file);
      ids.push((await api('POST', `${API}/assets`, { form })).assetId);
    }
    const payload = {
      offeringId, chapterId: editing ? note.chapterId : val('chapter'), sectionId: editing ? null : val('section'),
      title: $('#nTitle', body).value.trim(), content: $('#nContent', body).value, color: $('#nColor', body).value.toUpperCase(), attachmentIds: ids
    };
    if (editing) await api('PUT', `${API}/notes/${note.id}`, { body: payload });
    else await api('POST', `${API}/notes`, { body: payload });
    closeModal(); notify(editing ? 'Note updated' : 'Note created'); ctx.reload();
  });
}

function videos(p) {
  listView(p, {
    fields: [F.offering(true), F.chapter()],
    load: v => api('GET', `${API}/videos`, { query: { offeringId: v.offeringId, chapterId: v.chapterId } }),
    cols: [col('Title', 'title'), col('Chapter', 'chapterName'), col('Subtopic', 'sectionName'),
      { h: 'Duration', v: r => esc(r.durationSeconds ? `${Math.floor(r.durationSeconds / 60)}:${String(r.durationSeconds % 60).padStart(2, '0')}` : '') },
      { h: 'YouTube', v: r => `<a href="https://www.youtube.com/watch?v=${encodeURIComponent(r.youtubeVideoId)}" target="_blank" rel="noopener">${esc(r.youtubeVideoId)}</a>` },
      { h: 'ID', v: r => short(r.videoId) }]
  });
}

function pastPapers(p) {
  listView(p, {
    fields: [F.offering(true), { name: 'year', label: 'Year', type: 'number', min: 1900, placeholder: 'e.g. 2023' }],
    load: v => api('GET', `${API}/past-papers`, { query: { offeringId: v.offeringId, year: v.year } }),
    cols: [col('Year', 'year'), col('Title', 'title'), col('Session', 'examSession'), col('Level', 'examLevel'), { h: 'ID', v: r => short(r.paperId) },
      { h: '', v: (r, i) => rowActions(btn('paper', 'Open paper', i), btn('scheme', 'Marking scheme', i)) }],
    actions: {
      paper: r => openAsset(r.assetId),
      scheme: async r => {
        const m = await api('GET', `${API}/past-papers/${r.paperId}/marking-scheme`);
        if (!m?.assetId) throw new Error('No marking scheme for this paper.');
        return openAsset(m.assetId);
      }
    }
  });
}

function pastQuestions(p) {
  listView(p, {
    fields: [F.offering(true), F.chapter(true)],
    load: v => api('GET', `${API}/past-questions`, { query: { chapterId: v.chapterId } }),
    cols: [col('Year', 'year'), col('Paper', 'paperName'), col('Question', 'questionNumber'), col('Part', 'partLabel'),
      { h: 'Text', v: r => esc(String(r.prompt ?? '').slice(0, 140)) },
      { h: '', v: (r, i) => rowActions(btn('assets', 'Images', i)) }],
    actions: {
      assets: async r => {
        const list = await api('GET', `${API}/past-questions/${r.paperQuestionId}/assets`);
        const body = modal('Question images', list.length ? table([col('Kind', 'kind'), { h: 'Asset', v: a => short(a.assetId) }, { h: '', v: (a, i) => btn('open', 'Open', i) }], list) : empty('No images.'));
        body.onclick = safe(async e => { const b = e.target.closest('[data-a="open"]'); if (b) await openAsset(list[+b.dataset.i].assetId); });
      }
    }
  });
}

function assets(p) {
  p.innerHTML = `<div class="form-card"><h3>Upload image</h3>
      <div class="fg"><label>PNG or JPEG, up to 10 MB</label><input type="file" id="aFile" accept="image/png,image/jpeg"></div>
      <div class="actions"><button class="btn primary" id="aUp">Upload</button></div><div id="aOut" style="margin-top:10px"></div></div>
    <div class="form-card"><h3>Open asset by ID</h3>
      <div class="fg"><input id="aId" placeholder="asset UUID"></div>
      <div class="actions"><button class="btn" id="aOpen">Open</button><button class="btn" id="aDl">Download</button></div></div>`;
  $('#aUp', p).onclick = safe(async () => {
    const file = $('#aFile', p).files[0]; if (!file) throw new Error('Choose an image.');
    const form = new FormData(); form.append('file', file);
    const r = await api('POST', `${API}/assets`, { form });
    $('#aOut', p).innerHTML = `<div class="alert ok">Uploaded. Asset ID: <code>${esc(r.assetId)}</code></div>`;
    $('#aId', p).value = r.assetId;
  });
  const idOf = () => { const v = $('#aId', p).value.trim(); if (!v) throw new Error('Enter an asset ID.'); return v; };
  $('#aOpen', p).onclick = safe(() => openAsset(idOf()));
  $('#aDl', p).onclick = safe(() => openAsset(idOf(), true));
}

/* ───────────────────────── tab registry ───────────────────────── */
const R = 'Read', CRUD = 'Create · Read · Update · Delete';
const GROUPS = [
  ['Catalogue', [
    ['courses', 'Courses', 'Create a course for a new subject (draft first), publish or archive it. A course is subject + level + curriculum + track.', ['Create', R, 'Publish'], courses],
    ['refdata', 'Subjects & levels', 'Subjects, curricula and levels that courses are built from.', ['Create', R], referenceData],
    ['chapters', 'Chapters', 'Chapters of a course.', ['Create', R], chapters],
    ['sections', 'Subtopics', 'Subtopics of a chapter.', ['Create', R], sections],
    ['objectives', 'Objectives', 'Learning objectives of a subtopic.', ['Create', R], objectives],
    ['bulk', 'Bulk import', 'Add many chapters, subtopics, objectives, subjects, curricula or levels at once from CSV or JSON.', ['Create'], bulkImport]
  ]],
  ['Content', [
    ['coverage', 'Coverage', 'Question counts and gaps by course, chapter, subtopic and objective.', [R], coverage],
    ['questions', 'Questions', 'Search published questions, correct their content and remap objectives.', [R, 'Update'], questions],
    ['banks', 'Question banks', 'Validate, upload, review and publish question banks.', ['Create', R, 'Publish'], banks],
    ['sources', 'Sources', 'Textbooks and original question files that banks are built from.', ['Create', R], sources],
    ['issues', 'Issues', 'Student-reported question problems.', [R, 'Update'], issues],
    ['jobs', 'Jobs', 'Question preparation requests.', [R], jobs]
  ]],
  ['Resources', [
    ['notes', 'Notes', 'Study notes by course and chapter.', [CRUD], notes],
    ['videos', 'Videos', 'Learning videos linked to subtopics.', [R], videos],
    ['papers', 'Past papers', 'Published past exam papers and marking schemes.', [R], pastPapers],
    ['pastq', 'Past questions', 'Approved past-paper questions by chapter.', [R], pastQuestions],
    ['assets', 'Assets', 'Upload images and open stored files.', ['Create', R], assets]
  ]],
  ['Developer', [
    ['api', 'API explorer', 'Every REST endpoint grouped by resource. Fill the parameters, send the request and inspect the live data.', [R, 'Try endpoints'], p => window.apiExplorer(p)]
  ]]
];
const TABS = Object.fromEntries(GROUPS.flatMap(([, tabs]) => tabs.map(t => [t[0], t])));

function show(id) {
  const t = TABS[id] || TABS.courses;
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('on', b.dataset.id === t[0]));
  $('#title').textContent = t[1];
  $('#desc').textContent = t[2];
  $('#caps').innerHTML = t[3].map(c => badge(c, 'info')).join('');
  const panel = $('#panel');
  panel.innerHTML = '';
  try { t[4](panel); } catch (e) { panel.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
  if (location.hash !== '#' + t[0]) history.replaceState(null, '', '#' + t[0]);
}

/* ───────────────────────── auth + boot ───────────────────────── */
function signOut(silent) {
  if (token && !silent) api('POST', `${API}/auth/logout`).catch(() => {});
  token = null; me = null; sessionStorage.removeItem(KEY);
  $('#app').hidden = true; $('#login').hidden = false;
}

function enter() {
  $('#login').hidden = true; $('#app').hidden = false;
  $('#who').textContent = me.email || me.name;
  $('#nav').innerHTML = GROUPS.map(([g, tabs]) => `<div class="nav-label">${esc(g)}</div>${
    tabs.map(t => `<button class="nav-item" data-id="${t[0]}">${esc(t[1])}</button>`).join('')}`).join('');
  show(location.hash.slice(1));
}

async function boot() {
  $('#nav').addEventListener('click', e => { const b = e.target.closest('.nav-item'); if (b) show(b.dataset.id); });
  $('#signOut').onclick = () => signOut();
  $('#modalClose').onclick = closeModal;
  $('#modal').addEventListener('mousedown', e => { if (e.target === $('#modal')) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  window.addEventListener('hashchange', () => { if (me) show(location.hash.slice(1)); });
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#loginError'); err.innerHTML = '';
    try {
      const r = await api('POST', `${API}/auth/login`, { anon: true, body: { email: $('#email').value, password: $('#password').value } });
      if (!r.contentAdmin) throw new Error('This account does not have content administrator permission.');
      token = r.token; me = r; sessionStorage.setItem(KEY, token);
      $('#password').value = '';
      enter();
    } catch (ex) { err.innerHTML = `<div class="alert err">${esc(ex.message)}</div>`; }
  });
  if (token) {
    try {
      me = await api('GET', `${API}/auth/me`);
      if (me.contentAdmin) return enter();
    } catch { /* fall through to login */ }
    signOut(true);
  }
  $('#login').hidden = false;
}
boot();
