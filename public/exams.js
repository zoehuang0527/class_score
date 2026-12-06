// Keep these field values in sync with class_contact and the Firestore rules.
export const subjects = {
  chinese: '國',
  english: '英',
  math: '數',
  history: '歷',
  geography: '地',
  civics: '公',
  science: '自',
  other: '其他',
};

export const examTypes = {
  quiz: '小考',
  major: '大考',
  term: '段考',
};

export function examClassification({ subject, examType }) {
  return Object.hasOwn(subjects, subject) && Object.hasOwn(examTypes, examType)
    ? { subject, examType }
    : {};
}

export function examLabel(exam) {
  const { subject, examType } = examClassification(exam);
  return subject ? `${subjects[subject]}・${examTypes[examType]}` : '';
}

export function addExamOptions({ subject, examType }) {
  for (const [value, label] of Object.entries(subjects)) subject.add(new Option(label, value));
  for (const [value, label] of Object.entries(examTypes)) examType.add(new Option(label, value));
}
