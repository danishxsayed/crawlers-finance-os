export function PhasePlaceholder(props: { title: string; phase: number; points: string[] }) {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{props.title}</h1>
      <div className="rounded-lg border border-dashed border-line bg-surface p-6">
        <p className="text-sm font-medium text-pending">Planned for Phase {props.phase}</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-muted">
          {props.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
