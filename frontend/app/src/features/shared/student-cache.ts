import type { Student } from '../../api/types';

type CachedStudent = Pick<Student, 'id' | 'alias' | 'avatarKey'>;

const cache = new Map<string, CachedStudent>();

export function rememberStudent(student: CachedStudent | undefined) {
  if (!student?.id) return;
  cache.set(student.id, {
    id: student.id,
    alias: student.alias,
    avatarKey: student.avatarKey,
  });
}

export function rememberStudents(students: readonly CachedStudent[] | undefined) {
  if (!students) return;
  for (const student of students) rememberStudent(student);
}

export function readCachedStudent(studentId: string): CachedStudent | undefined {
  return cache.get(studentId);
}

export function clearStudentCache() {
  cache.clear();
}
