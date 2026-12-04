import { getMessages } from "@/lib/i18n";

export default function HomePage() {
  const t = getMessages();
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-2 p-8">
      <h1 className="text-2xl font-semibold">{t.app.title}</h1>
      <p className="text-muted-foreground">{t.app.tagline}</p>
    </main>
  );
}
