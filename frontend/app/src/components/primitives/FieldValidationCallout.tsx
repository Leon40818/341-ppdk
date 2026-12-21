export function FieldValidationCallout({
  id,
  message,
  messages,
  role = 'alert',
}: {
  id?: string;
  message?: string;
  messages?: string[];
  role?: 'alert' | 'status';
}) {
  const list = messages?.filter(Boolean) ?? (message ? [message] : []);
  if (list.length === 0) return null;
  return (
    <div id={id} className="field-validation-callout" role={role}>
      <svg
        className="field-validation-icon"
        viewBox="0 0 20 20"
        width="18"
        height="18"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="10" cy="10" r="8.25" stroke="currentColor" strokeWidth="1.75" />
        <path d="M10 6.2V10.6" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
        <circle cx="10" cy="13.7" r="1.05" fill="currentColor" />
      </svg>
      <div className="field-validation-text">
        {list.map((item, index) => (
          <p key={index}>{item}</p>
        ))}
      </div>
    </div>
  );
}
