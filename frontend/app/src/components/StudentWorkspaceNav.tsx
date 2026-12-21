export function StudentBreadcrumb({
  studentId,
  studentAlias,
  active,
}: {
  studentId: string;
  studentAlias?: string;
  active: 'Overview' | 'Activities' | 'Progress';
}) {
  const base = '/teacher/students/' + encodeURIComponent(studentId);
  const label = studentAlias || 'Student';
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <a href="/teacher/students">Students</a>
      <span aria-hidden="true">›</span>
      {active === 'Overview' ? <span>{label}</span> : <a href={base}>{label}</a>}
      <span aria-hidden="true">›</span>
      <span aria-current="page">{active}</span>
    </nav>
  );
}

export function StudentWorkspaceNav({
  studentId,
  active,
}: {
  studentId: string;
  active: 'Overview' | 'Activities' | 'Progress';
}) {
  const base = '/teacher/students/' + encodeURIComponent(studentId);
  return (
    <nav className="student-workspace-nav" aria-label="Student workspace">
      {(['Overview', 'Activities', 'Progress'] as const).map((label) => (
        <a
          key={label}
          href={base + { Overview: '', Activities: '/plan', Progress: '/progress' }[label]}
          aria-current={label === active ? 'page' : undefined}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
