/** A CSV download of one of the main lists. Office staff only (the API checks too). */
export function ExportLink({
  name,
  label = 'Export CSV',
}: {
  name: 'accounts' | 'leads' | 'jobs' | 'invoices';
  label?: string;
}) {
  return (
    <a className="btn" href={`/api/exports/${name}.csv`} download>
      {label}
    </a>
  );
}
