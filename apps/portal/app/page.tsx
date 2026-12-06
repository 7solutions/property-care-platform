import { getMessages } from "@/lib/i18n";

export default function HomePage() {
  const t = getMessages();
  return (
    <main className="flex min-h-screen flex-col justify-center gap-2 bg-surface p-8">
      <h1 className="text-heading-lg text-ink">{t.app.title}</h1>
      <p className="text-body text-ink-muted">{t.app.tagline}</p>
    </main>
  );
}
