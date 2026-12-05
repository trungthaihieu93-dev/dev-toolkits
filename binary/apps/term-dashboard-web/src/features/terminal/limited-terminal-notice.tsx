import { InfoIcon } from 'lucide-react';

/**
 * Shown above the terminal when the server runs it without a real pty
 * (Windows: PowerShell on pipes). `limits` comes from the inventory, so the
 * text matches what this td build does.
 */
export function LimitedTerminalNotice({ limits }: { limits: string[] }) {
  return (
    <details
      role="note"
      aria-label="Limited terminal on Windows"
      className="rounded-md border border-warn/40 px-3 py-2 text-sm"
    >
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <InfoIcon className="size-4 shrink-0 text-warn" aria-hidden />
        Limited terminal on Windows: PowerShell runs without a real console.
      </summary>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-6 text-muted-foreground">
        {limits.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </details>
  );
}
