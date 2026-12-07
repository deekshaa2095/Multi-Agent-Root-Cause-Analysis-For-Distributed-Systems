import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-white text-center px-6">
      <div className="w-16 h-16 rounded-2xl bg-rca-blueLight flex items-center justify-center mb-6">
        <span className="text-3xl">🔍</span>
      </div>
      <h1 className="text-2xl font-semibold text-gray-900 mb-2">Page not found</h1>
      <p className="text-gray-500 mb-8 max-w-sm">
        This route does not exist in the Multi-Agent RCA dashboard. Return to the main monitoring view.
      </p>
      <Link
        href="/"
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rca-blue text-white text-sm font-medium hover:bg-blue-600 transition-colors"
      >
        ← Back to Dashboard
      </Link>
    </div>
  );
}
