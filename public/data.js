import { examClassification, examTypes, subjects } from './exams.js';

export const statuses = { missing: '未交', submitted: '已交', late: '遲交', absent: '缺考' };
export const students = Array.from({ length: 30 }, (_, index) => String(index + 1));

export function archiveKey({ source, id }) {
  return `${source}_${id}`;
}

export function archiveSnapshot(item, archivedAt) {
  const { id, source, title, detail, examDate, scores, statuses } = item;
  return { id, source, title, detail, examDate, scores, statuses, archivedAt, ...examClassification(item) };
}

export function taipeiDate(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(date);
}

export function isLinkedExam(entry) {
  return entry?.category === 'exam' && Boolean(entry.eventDate);
}

export function linkedItems(entries, progress) {
  return entries.filter(isLinkedExam).map((entry) => {
    const { id, title, detail, eventDate } = entry;
    const saved = progress.get(id);
    return { id, source: 'contact', title, detail, examDate: eventDate, ...examClassification(entry),
      scores: saved?.scores ?? {}, statuses: saved?.statuses ?? {} };
  });
}

export function historyGroups(items) {
  const groups = new Map(Object.entries(examTypes).map(([type, label]) => [type, { label, items: [] }]));
  const unclassified = { label: '未分類', items: [] };
  for (const item of items) {
    const { examType } = examClassification(item);
    (groups.get(examType) ?? unclassified).items.push(item);
  }

  const subjectOrder = Object.keys(subjects);
  const compareTitle = new Intl.Collator('zh-TW', { numeric: true }).compare;
  const result = [...groups.values()];
  if (unclassified.items.length) result.push(unclassified);
  for (const group of result) {
    group.items.sort((a, b) => subjectOrder.indexOf(a.subject) - subjectOrder.indexOf(b.subject) ||
      compareTitle(a.title, b.title) || archiveKey(a).localeCompare(archiveKey(b)));
  }
  return result;
}

export function submittedChanges(saved = {}) {
  return Object.fromEntries(students.filter((student) => (saved[student] ?? 'missing') === 'missing')
    .map((student) => [student, 'submitted']));
}

// Store scores in hundredths so range checks and group boundaries use exact integers.
export function parseScore(raw) {
  const value = raw.trim();
  if (!value) return null;
  if (!/^(?:[0-9]+(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(value)) return undefined;
  const score = Number(value);
  return score <= 100 ? Math.round(score * 100) : undefined;
}

export function formatScore(score) {
  return score == null ? '' : (score / 100).toFixed(2);
}

export function analyze({ scores, statuses: corrections }) {
  const groups = Array(10).fill(0);
  let count = 0;
  let sum = 0;
  for (const student of students) {
    const score = scores[student];
    if (score == null || corrections[student] === 'absent') continue;
    groups[Math.min(9, Math.floor(score / 1000))] += 1;
    count += 1;
    sum += score;
  }
  return { groups, count, average: count ? Math.round(sum / count) : null };
}

const storageKey = 'class-score-preview-v1';

export function previewStore(render) {
  const date = (offset) => taipeiDate(new Date(Date.now() + offset * 86400000));
  const entries = [
    { id: 'math', title: '分數與小數', subject: 'math', examType: 'quiz', detail: '範圍：第五單元。', category: 'exam', eventDate: date(-1) },
    { id: 'mandarin', title: '第七課聽寫', subject: 'chinese', examType: 'quiz', detail: '範圍：生字與語詞。', category: 'exam', eventDate: date(2) },
    { id: 'science', title: '第二次定期評量', subject: 'science', examType: 'term', detail: '範圍：第三、四單元。', category: 'exam', eventDate: date(6) },
  ];
  const sampleScores = [88, 76.5, 93, 85, 100, 62, 91.5, 73, 56, 84, 97, 81.25,
    68, 89, 95, 92, 75, 86, 44, 79, 95.5, 84, 90, 88];
  let data = {
    manual: [{ id: 'english', title: 'Unit 3 單字', subject: 'english', examType: 'major', detail: 'Unit 3 單字。', examDate: date(4), scores: {}, statuses: {} }],
    progress: {
      math: {
        scores: Object.fromEntries(sampleScores.map((score, index) => [students[index], Math.round(score * 100)])),
        statuses: Object.fromEntries(students.slice(0, 25).map((student, index) =>
          [student, index < 18 ? 'submitted' : index < 21 ? 'late' : index < 24 ? 'missing' : 'absent'])),
      },
    },
    archives: {},
  };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved?.manual) && saved.progress && saved.archives) data = saved;
  } catch {
    // The preview can still show examples when storage is unavailable.
  }

  function publish() {
    const active = [...linkedItems(entries, new Map(Object.entries(data.progress))),
      ...data.manual.map((item) => ({ ...item, source: 'manual' }))];
    render([...active.filter((item) => !Object.hasOwn(data.archives, archiveKey(item))),
      ...Object.values(data.archives)]);
  }

  function save(next) {
    localStorage.setItem(storageKey, JSON.stringify(next));
    data = next;
    publish();
  }

  function update(item, changes) {
    const current = item.source === 'manual' ? data.manual.find(({ id }) => id === item.id) : data.progress[item.id];
    const progress = { scores: { ...current?.scores, ...changes.scores }, statuses: { ...current?.statuses, ...changes.statuses } };
    if (item.source === 'manual') {
      save({ ...data, manual: data.manual.map((entry) => entry.id === item.id ? { ...entry, ...progress } : entry) });
    } else {
      save({ ...data, progress: { ...data.progress, [item.id]: progress } });
    }
  }

  publish();
  return {
    async archive(item) {
      const key = archiveKey(item);
      if (Object.hasOwn(data.archives, key)) return;
      save({ ...data, archives: { ...data.archives, [key]: archiveSnapshot(item, Date.now()) } });
    },
    async restore(item) {
      const archives = { ...data.archives };
      delete archives[archiveKey(item)];
      save({ ...data, archives });
      return { source: item.source, id: item.id };
    },
    async create(id, fields) {
      save({ ...data, manual: [...data.manual, { id, ...fields, scores: {}, statuses: {} }] });
    },
    async edit(id, fields) {
      save({ ...data, manual: data.manual.map((item) => item.id === id ? { ...item, ...fields } : item) });
    },
    async update(item, changes) {
      update(item, changes);
    },
    async submitAll(item) {
      const current = item.source === 'manual' ? data.manual.find(({ id }) => id === item.id) : data.progress[item.id];
      update(item, { statuses: submittedChanges(current?.statuses) });
    },
  };
}
