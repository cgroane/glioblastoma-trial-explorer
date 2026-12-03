export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="mt-3 text-ink-2">This trial may have left the dataset, or the link may be mistyped.</p>
      <a href="/" className="mt-6 inline-block rounded-lg bg-accent px-4 py-2 font-medium text-accent-ink">
        Browse all trials
      </a>
    </div>
  );
}
