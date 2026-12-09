import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js';
import {
  connectAuthEmulator, getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
} from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js';
import {
  collection, connectFirestoreEmulator, doc, getFirestore, onSnapshot, runTransaction, serverTimestamp, setDoc, updateDoc,
} from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js';
import { archiveKey, archiveSnapshot, isLinkedExam, linkedItems, submittedChanges } from './data.js';

import { examClassification } from './exams.js';

const restoredContactId = (id) => `restored_contact_${id}`;

export function connect(config, emulate, callbacks) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (emulate) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9199', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8189);
  }

  const sources = {
    entries: collection(db, 'entries'),
    contact: collection(db, 'scoreContactProgress'),
    manual: collection(db, 'scoreManualItems'),
    archives: collection(db, 'scoreArchives'),
  };
  let stopRole;
  let stopItems = [];

  function clearItems() {
    stopItems.forEach((stop) => stop());
    stopItems = [];
  }

  function watchItems() {
    const snapshots = new Map();
    stopItems = Object.entries(sources).map(([name, source]) =>
      onSnapshot(source, (snapshot) => {
        snapshots.set(name, snapshot.docs.map((item) => ({ key: item.id, data: item.data({ serverTimestamps: 'estimate' }) })));
        if (snapshots.size !== Object.keys(sources).length) return;
        const progress = new Map(snapshots.get('contact').map(({ key, data }) => [key, data]));
        const archives = snapshots.get('archives');
        const archivedKeys = new Set(archives.map(({ key }) => key));
        const manual = snapshots.get('manual');
        const manualIds = new Set(manual.map(({ key }) => key));
        const active = [
          ...linkedItems(snapshots.get('entries').map(({ key, data }) => ({ ...data, id: key })), progress)
            .filter(({ id }) => !manualIds.has(restoredContactId(id))),
          ...manual.filter(({ key }) => !key.startsWith('restored_contact_') || !archivedKeys.has(key.slice('restored_'.length)))
            .map(({ key, data }) => ({ ...data, id: key, source: 'manual' })),
        ];
        callbacks.items([
          ...active.filter((item) => !archivedKeys.has(archiveKey(item))),
          ...archives.map(({ data }) => ({ ...data, archivedAt: data.archivedAt?.toMillis() ?? 0 })),
        ]);
      }, () => {
        snapshots.delete(name);
        callbacks.error();
      }));
  }

  onAuthStateChanged(auth, (user) => {
    stopRole?.();
    clearItems();
    callbacks.user(Boolean(user));
    if (!user) return;
    stopRole = onSnapshot(doc(db, 'members', user.uid), (snapshot) => {
      const isTeacher = snapshot.data()?.role === 'teacher';
      if (isTeacher && stopItems.length) return;
      clearItems();
      callbacks.role(isTeacher);
      if (isTeacher) watchItems();
    }, () => {
      clearItems();
      callbacks.accessError();
    });
  });

  return {
    signIn: (email, password) => signInWithEmailAndPassword(auth, email, password),
    signOut: () => signOut(auth),
    create: (id, fields) => setDoc(doc(sources.manual, id), { ...fields, scores: {}, statuses: {} }),
    edit: (id, fields) => updateDoc(doc(sources.manual, id), fields),
    update: (item, changes) => setDoc(doc(sources[item.source], item.id), changes, { merge: true }),
    submitAll: (item) => runTransaction(db, async (transaction) => {
      const target = doc(sources[item.source], item.id);
      const saved = await transaction.get(target);
      const statuses = submittedChanges(saved.data()?.statuses);
      if (Object.keys(statuses).length) transaction.set(target, { statuses }, { merge: true });
    }),
    archive: (item) => runTransaction(db, async (transaction) => {
      const archive = doc(sources.archives, archiveKey(item));
      if ((await transaction.get(archive)).exists()) return;

      const isContact = item.source === 'contact';
      const origin = await transaction.get(doc(isContact ? sources.entries : sources.manual, item.id));
      if (!origin.exists()) throw new Error('Item is no longer available');
      const fields = { ...origin.data(), id: origin.id, source: item.source };

      if (isContact) {
        const progress = await transaction.get(doc(sources.contact, item.id));
        fields.examDate = fields.eventDate;
        fields.scores = progress.data()?.scores ?? {};
        fields.statuses = progress.data()?.statuses ?? {};
      }
      transaction.set(archive, archiveSnapshot(fields, serverTimestamp()));
    }),
    restore: (item) => runTransaction(db, async (transaction) => {
      const archive = doc(sources.archives, archiveKey(item));
      const saved = (await transaction.get(archive)).data();
      if (!saved) throw new Error('Archived item is no longer available');

      let target = { source: saved.source, id: saved.id };
      if (saved.source === 'contact') {
        const entry = (await transaction.get(doc(sources.entries, saved.id))).data();
        if (!isLinkedExam(entry)) {
          const { title, detail, examDate, scores, statuses } = saved;
          target = { source: 'manual', id: restoredContactId(saved.id) };
          transaction.set(doc(sources.manual, target.id), { title, detail, examDate, scores, statuses, ...examClassification(saved) });
        }
      }
      transaction.delete(archive);
      return target;
    }),
  };
}
