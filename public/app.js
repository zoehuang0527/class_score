import { analyze, formatScore, historyGroups, parseScore, previewStore, statuses, students, submittedChanges, taipeiDate } from './data.js';
import { addExamOptions, examLabel, subjects } from './exams.js';

const $ = (selector) => document.querySelector(selector);
const workspace = $('#workspace');
const access = $('#access');
const itemList = $('#item-list');
const dialog = $('#item-dialog');
const archiveDialog = $('#archive-dialog');
const itemForm = $('#item-form');
const signInForm = $('#sign-in');
const markAll = $('#mark-all');
const editButton = $('#edit-item');
const archiveButton = $('#archive-item');
const restoreButton = $('#restore-item');
const historyStudent = $('#history-student');
const state = { items: [], selected: null, view: 'active', busy: false, loading: true };
const statusEntries = Object.entries(statuses);
let store;
let noticeTimer;
let preferredItem;
let archiveTarget;
let editingId;
const writes = new Set();
const drafts = new WeakSet();

addExamOptions(itemForm.elements);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const studentControls = students.map((student) => {
  historyStudent.add(new Option(`${student} 號`, student));
  const group = el('div', 'student');
  const number = el('span', 'student-number', `${student} 號`);
  const score = el('input', 'score-input');
  score.type = 'text';
  score.inputMode = 'decimal';
  score.placeholder = '—';
  score.autocomplete = 'off';
  score.setAttribute('aria-label', `${student} 號分數`);
  const correction = el('select', 'status-select');
  correction.setAttribute('aria-label', `${student} 號訂正狀態`);
  statusEntries.forEach(([value, name]) => correction.add(new Option(name, value)));
  group.append(number, score, correction);
  $('#roster').append(group);
  return { student, score, correction };
});

function itemKey(item) {
  return `${item.source}/${item.id}`;
}

function currentItem() {
  return state.items.find((item) => itemKey(item) === state.selected);
}

function setItems(items) {
  state.items = items.sort((a, b) =>
    a.examDate.localeCompare(b.examDate) || a.title.localeCompare(b.title, 'zh-Hant') ||
    itemKey(a).localeCompare(itemKey(b)));
  if (preferredItem && state.items.some((item) => itemKey(item) === preferredItem && item.archivedAt === undefined)) {
    state.selected = preferredItem;
    preferredItem = null;
  }
  state.loading = false;
  $('#load-error').hidden = true;
  render();
}

function formatDate(date) {
  return new Intl.DateTimeFormat('zh-TW', {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Taipei',
  }).format(new Date(`${date}T12:00:00+08:00`));
}

function countsFor(item) {
  const counts = { submitted: 0, absent: 0, missing: 0, late: 0 };
  for (const student of students) counts[item.statuses[student] ?? 'missing'] += 1;
  return counts;
}

function renderList(items) {
  $('#items-title').textContent = state.view === 'archive' ? '封存考試' : '考試清單';
  $('#item-count').textContent = state.loading ? '' : `${items.length} 筆`;
  const rows = items.map((item) => {
    const button = el('button', 'item-row');
    button.type = 'button';
    const key = itemKey(item);
    button.dataset.key = key;
    if (key === state.selected) button.setAttribute('aria-current', 'true');
    const top = el('span', 'row-top');
    const isContact = item.source === 'contact';
    top.append(el('span', `category ${isContact ? 'contact' : 'manual'}`, isContact ? '聯絡簿' : '手動'),
      el('span', 'row-date', formatDate(item.examDate)));
    const classification = examLabel(item);
    if (classification) top.append(el('span', 'category classification', classification));
    const counts = countsFor(item);
    button.append(top, el('strong', 'row-title', item.title), el('span', 'row-progress',
      `訂正 ${counts.submitted + counts.late} / ${students.length - counts.absent} 人已交`));
    return button;
  });
  if (!rows.length && !state.loading) {
    rows.push(el('p', 'list-empty', state.view === 'archive' ? '目前沒有封存紀錄' : '目前沒有考試'));
  }
  // Keep existing buttons focused and clickable when a score saves on blur.
  const existing = new Map([...itemList.children].map((row) => [row.dataset.key, row]));
  const next = rows.map((row) => {
    const previous = existing.get(row.dataset.key);
    if (!previous || !row.dataset.key) return row;
    if (row.hasAttribute('aria-current')) previous.setAttribute('aria-current', 'true');
    else previous.removeAttribute('aria-current');
    if (previous.innerHTML !== row.innerHTML) previous.replaceChildren(...row.childNodes);
    return previous;
  });
  next.forEach((row, index) => {
    if (itemList.children[index] !== row) itemList.insertBefore(row, itemList.children[index] ?? null);
  });
  while (itemList.children.length > next.length) itemList.lastElementChild.remove();
}

function historyRow(item, student) {
  const entry = el('li', 'history-row');
  const content = el('div');
  const meta = el('div', 'item-meta');
  const date = el('time', '', formatDate(item.examDate));
  date.dateTime = item.examDate;
  meta.append(date, el('span', '', item.archivedAt !== undefined ? '已封存' : '進行中'));
  content.append(el('strong', 'row-title', item.title), meta);
  const status = item.statuses[student] ?? 'missing';
  const score = formatScore(item.scores[student]);
  const result = el('div', 'history-result');
  result.append(el('strong', '', score ? `${score} 分` : '—'), el('span', `history-status ${status}`, statuses[status]));
  entry.append(content, result);
  return entry;
}

function renderHistory() {
  const student = historyStudent.value;
  $('#history-summary').textContent = state.loading ? '正在載入紀錄…' : `${student} 號共有 ${state.items.length} 筆考試紀錄。`;
  const groups = state.loading ? [] : historyGroups(state.items);
  $('#history-groups').replaceChildren(...groups.map(({ label, items }, index) => {
    const section = el('section', 'history-group');
    const heading = el('h3', '', label);
    heading.id = `history-heading-${index}`;
    section.setAttribute('aria-labelledby', heading.id);
    section.append(heading);

    if (!items.length) {
      section.append(el('p', 'history-empty', '目前沒有紀錄'));
      return section;
    }

    let previousSubject;
    let list;
    for (const item of items) {
      const subject = subjects[item.subject] ?? '';
      if (subject !== previousSubject) {
        if (subject) section.append(el('h4', 'history-subject', subject));
        list = el('ul', 'history-list');
        section.append(list);
        previousSubject = subject;
      }
      list.append(historyRow(item, student));
    }
    return section;
  }));
}

function renderAnalysis(item) {
  const { groups, count, average } = analyze(item);
  $('#average').textContent = formatScore(average) || '—';
  $('#graded-count').textContent = `${count} 人納入統計`;
  const max = Math.max(1, ...groups);
  $('#histogram').replaceChildren(...groups.map((number, index) => {
    const low = index * 10;
    const label = index === 9 ? '90～100' : `${low}～${low + 9}.99`;
    const group = el('li');
    group.title = `${label} 分，${number} 人`;
    group.setAttribute('aria-label', group.title);
    const bar = el('span', 'histogram-bar', number);
    bar.style.setProperty('--portion', `${number / max * 100}%`);
    group.append(bar, el('span', 'histogram-range', low));
    return group;
  }));
}

function render() {
  const studentView = state.view === 'student';
  $('#item-workspace').hidden = studentView;
  $('#student-history').hidden = !studentView;
  document.querySelectorAll('[data-view]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  });
  $('#new-item').disabled = state.loading;
  if (studentView) {
    renderHistory();
    return;
  }
  const isArchive = state.view === 'archive';
  const items = state.items.filter((item) => (item.archivedAt !== undefined) === isArchive);
  if (isArchive) items.sort((a, b) => b.archivedAt - a.archivedAt);
  if (!items.some((item) => itemKey(item) === state.selected)) state.selected = items[0] ? itemKey(items[0]) : null;
  const item = currentItem();
  renderList(items);
  $('#item-detail').hidden = !item;
  $('#empty-detail').hidden = Boolean(item);
  $('#detail').setAttribute('aria-labelledby', item ? 'item-title' : 'empty-title');
  $('#empty-title').textContent = state.loading ? '正在載入考試…' : isArchive
    ? '封存後可在這裡查看考試紀錄' : '新增考試後即可登記分數和訂正';
  if (!item) return;

  const source = item.source === 'contact' ? '來自班級聯絡簿' : '手動新增';
  const archivedDate = isArchive ? ` · 封存於 ${formatDate(taipeiDate(new Date(item.archivedAt)))}` : '';
  $('#item-source').textContent = source + archivedDate;
  const classification = $('#item-classification');
  classification.textContent = examLabel(item);
  classification.hidden = !classification.textContent;
  const date = $('#item-date');
  date.dateTime = item.examDate;
  date.textContent = `考試日 ${formatDate(item.examDate)}`;
  $('#item-title').textContent = item.title;
  const description = $('#item-description');
  description.textContent = item.detail;
  description.hidden = !item.detail;

  const counts = countsFor(item);
  renderAnalysis(item);
  const progress = `${counts.submitted + counts.late} / ${students.length - counts.absent} 人已交`;
  $('#progress-text').textContent = progress;
  const bar = $('#progress-bar');
  bar.setAttribute('aria-label', progress);
  bar.replaceChildren(...statusEntries.map(([value]) => {
    const segment = el('span', value);
    segment.style.width = `${counts[value] / students.length * 100}%`;
    return segment;
  }));
  $('#legend').replaceChildren(...statusEntries.map(([value, label]) => {
    const entry = el('li');
    entry.append(el('span', `dot ${value}`), el('span', '', label),
      el('strong', '', counts[value]));
    return entry;
  }));

  archiveButton.hidden = isArchive;
  archiveButton.disabled = state.busy;
  editButton.hidden = isArchive || item.source !== 'manual';
  editButton.disabled = state.busy;
  restoreButton.hidden = !isArchive;
  restoreButton.disabled = state.busy;
  markAll.hidden = isArchive;
  markAll.disabled = state.busy || !Object.keys(submittedChanges(item.statuses)).length;
  const key = itemKey(item);
  for (const { student, score, correction } of studentControls) {
    const status = item.statuses[student] ?? 'missing';
    correction.value = status;
    correction.dataset.status = status;
    correction.disabled = state.busy || isArchive;
    score.disabled = state.busy || isArchive || status === 'absent';
    if (score.dataset.item !== key || !drafts.has(score) || score.disabled) {
      drafts.delete(score);
      score.removeAttribute('aria-invalid');
      score.value = formatScore(item.scores[student]);
      score.dataset.item = key;
    }
  }
}

function notify(message) {
  clearTimeout(noticeTimer);
  const notice = $('#notice');
  notice.hidden = false;
  notice.textContent = message;
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 4500);
}

function formError(form, message = '') {
  const feedback = form.querySelector('.error');
  feedback.textContent = message;
  feedback.hidden = !message;
}

function showAccess(message, canSignIn = false) {
  if (dialog.open) dialog.close();
  if (archiveDialog.open) archiveDialog.close('cancel');
  workspace.hidden = true;
  access.hidden = false;
  $('#mode').hidden = true;
  $('#access-message').textContent = message;
  signInForm.hidden = !canSignIn;
}

function showWorkspace(mode) {
  access.hidden = true;
  workspace.hidden = false;
  $('#mode').textContent = mode;
  $('#mode').hidden = false;
  render();
}

itemList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-key]');
  if (!button || state.selected === button.dataset.key) return;
  preferredItem = null;
  state.selected = button.dataset.key;
  render();
  itemList.querySelector('[aria-current]').focus();
});

document.querySelector('.views').addEventListener('click', ({ target }) => {
  const button = target.closest('[data-view]');
  if (!button) return;
  state.view = button.dataset.view;
  render();
});

historyStudent.addEventListener('change', renderHistory);

archiveButton.addEventListener('click', () => {
  archiveTarget = currentItem();
  if (!archiveTarget) return;
  archiveDialog.returnValue = '';
  $('#archive-message').textContent = `封存「${archiveTarget.title}」並保留目前的分數與訂正狀態？之後可以在封存紀錄查看。`;
  archiveDialog.showModal();
});

archiveDialog.addEventListener('close', async () => {
  const item = archiveTarget;
  archiveTarget = null;
  if (archiveDialog.returnValue !== 'archive' || !item || workspace.hidden) return;
  state.busy = true;
  render();
  try {
    await Promise.all([...writes]);
    await store.archive(item);
    state.view = 'archive';
    state.selected = itemKey(item);
    notify('考試已移到封存紀錄。');
  } catch {
    notify('無法封存考試，請再試一次。');
  } finally {
    state.busy = false;
    render();
  }
});

restoreButton.addEventListener('click', async () => {
  const item = currentItem();
  if (!item || state.busy || item.archivedAt === undefined) return;
  state.busy = true;
  render();
  try {
    const target = itemKey(await store.restore(item));
    state.view = 'active';
    if (state.items.some((entry) => itemKey(entry) === target && entry.archivedAt === undefined)) {
      state.selected = target;
    } else {
      preferredItem = target;
    }
    notify('考試已還原到進行中。');
  } catch {
    notify('無法還原考試，請重新整理後再試一次。');
  } finally {
    state.busy = false;
    render();
    document.querySelector('[data-view][aria-pressed="true"]')?.focus();
  }
});

function saveChange(item, changes, failureMessage) {
  const write = store.update(item, changes);
  writes.add(write);
  void write.catch(() => {
    notify(failureMessage);
    render();
  }).finally(() => writes.delete(write));
}

function commitScore({ student, score }, keepInvalid = false) {
  if (!drafts.has(score)) return true;
  const item = currentItem();
  if (!item || itemKey(item) !== score.dataset.item) return false;

  const value = parseScore(score.value);
  if (value === undefined) {
    notify(`${student} 號請輸入 0～100 的分數，最多兩位小數。`);
    if (keepInvalid) {
      score.setAttribute('aria-invalid', 'true');
      return false;
    }
  }
  drafts.delete(score);
  score.removeAttribute('aria-invalid');
  score.value = formatScore(value === undefined ? item.scores[student] : value);
  if (value !== undefined) {
    saveChange(item, { scores: { [student]: value } }, `${student} 號分數儲存失敗，請再試一次。`);
  }
  return value !== undefined;
}

studentControls.forEach((row, index) => {
  const { student, score, correction } = row;
  score.addEventListener('input', () => {
    drafts.add(score);
    score.removeAttribute('aria-invalid');
  });
  score.addEventListener('blur', () => commitScore(row));
  score.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!commitScore(row, true)) return;
    const next = studentControls.slice(index + 1).find(({ score }) => !score.disabled);
    if (next) {
      next.score.focus();
      next.score.select();
    }
  });
  correction.addEventListener('change', () => {
    const item = currentItem();
    if (!item || state.busy || item.archivedAt !== undefined) return;
    correction.dataset.status = correction.value;
    saveChange(item, { statuses: { [student]: correction.value } }, `${student} 號訂正狀態儲存失敗，請再試一次。`);
  });
});

markAll.addEventListener('click', async () => {
  const item = currentItem();
  if (!item || state.busy || item.archivedAt !== undefined) return;
  state.busy = true;
  render();
  try {
    await Promise.all([...writes]);
    await store.submitAll(item);
    notify('已將未交的訂正改為已交。');
  } catch {
    notify('無法批次儲存訂正狀態，請再試一次。');
  } finally {
    state.busy = false;
    render();
  }
});

function openExamForm(item) {
  editingId = item?.id;
  itemForm.reset();
  formError(itemForm);
  const fields = itemForm.elements;
  fields.examDate.value = item?.examDate ?? taipeiDate();
  if (item) {
    fields.subject.value = item.subject ?? '';
    fields.examType.value = item.examType ?? '';
    fields.title.value = item.title;
    fields.detail.value = item.detail;
  }
  $('#dialog-title').textContent = item ? '編輯考試' : '新增考試';
  itemForm.querySelector('[type="submit"]').textContent = item ? '儲存變更' : '新增考試';
  dialog.showModal();
}

$('#new-item').addEventListener('click', () => openExamForm());
editButton.addEventListener('click', () => {
  const item = currentItem();
  if (item?.source === 'manual' && item.archivedAt === undefined) openExamForm(item);
});

dialog.querySelectorAll('.close, .cancel').forEach((button) => {
  button.addEventListener('click', () => dialog.close());
});
dialog.addEventListener('cancel', (event) => {
  if (itemForm.getAttribute('aria-busy') === 'true') event.preventDefault();
});

itemForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (itemForm.getAttribute('aria-busy') === 'true') return;
  const fields = Object.fromEntries(new FormData(itemForm));
  fields.title = fields.title.trim();
  fields.detail = fields.detail.trim();
  if (!fields.title) {
    formError(itemForm, '請輸入考試項目。');
    itemForm.elements.title.focus();
    return;
  }
  formError(itemForm);
  const isEditing = Boolean(editingId);
  const id = editingId ?? crypto.randomUUID();
  const key = `manual/${id}`;
  if (!isEditing) preferredItem = key;
  itemForm.setAttribute('aria-busy', 'true');
  const buttons = itemForm.querySelectorAll('button');
  buttons.forEach((button) => { button.disabled = true; });
  try {
    if (isEditing) {
      await store.edit(id, fields);
    } else {
      state.view = 'active';
      await store.create(id, fields);
    }
    dialog.close();
    notify(isEditing ? '已儲存考試變更。' : '已新增考試。');
  } catch {
    if (!isEditing && preferredItem === key) preferredItem = null;
    formError(itemForm, isEditing ? '無法儲存考試變更，請再試一次。' : '無法新增考試，請再試一次。');
  } finally {
    itemForm.removeAttribute('aria-busy');
    buttons.forEach((button) => { button.disabled = false; });
  }
});

signInForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const { email, password } = signInForm.elements;
  const submit = signInForm.querySelector('[type="submit"]');
  submit.disabled = true;
  formError(signInForm);
  try {
    await store.signIn(email.value.trim(), password.value);
    signInForm.reset();
  } catch {
    formError(signInForm, '登入失敗，請確認帳號與密碼後再試。');
  } finally {
    submit.disabled = false;
  }
});

$('#sign-out').addEventListener('click', async () => {
  try {
    await store.signOut();
  } catch {
    notify('登出失敗，請再試一次。');
  }
});

async function start() {
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const emulate = isLocal && new URLSearchParams(location.search).get('firebase') === 'emulator';
  if (isLocal && !emulate) {
    store = previewStore(setItems);
    showWorkspace('本機預覽');
    return;
  }

  try {
    let config = { apiKey: 'demo-key', projectId: 'demo-class-score' };
    if (!emulate) {
      const response = await fetch('/__/firebase/init.json');
      if (!response.ok) throw new Error('Firebase Hosting configuration unavailable');
      config = await response.json();
      if (!config.apiKey || config.projectId !== 'class-contact-zoe-20261206') {
        throw new Error('Unexpected Firebase project');
      }
    }
    const { connect } = await import('./firebase.js');
    store = connect(config, emulate, {
      user(signedIn) {
        state.items = [];
        state.selected = null;
        state.view = 'active';
        preferredItem = null;
        state.loading = true;
        $('#sign-out').hidden = !signedIn;
        showAccess(signedIn ? '正在確認教師權限…' : '請使用班級聯絡簿的教師帳號登入。', !signedIn);
      },
      role(isTeacher) {
        state.items = [];
        state.loading = true;
        $('#load-error').hidden = true;
        if (isTeacher) showWorkspace('教師');
        else showAccess('此帳號沒有教師權限。');
      },
      items: setItems,
      accessError() {
        showAccess('無法確認教師權限，請重新登入後再試。');
      },
      error() {
        state.items = [];
        state.loading = true;
        const message = $('#load-error');
        message.textContent = '無法讀取 Firebase 資料，請檢查連線後重新整理。';
        message.hidden = false;
        render();
        $('#empty-title').textContent = '無法載入考試';
      },
    });
  } catch {
    showAccess('無法載入 Firebase，請確認網站設定及網路連線。');
  }
}

void start();
