import { Link, Outlet } from 'react-router-dom';

/**
 * Mobile-first shell (NFR-02): full width on phones, a centered ~480px
 * column on larger screens so every screen is designed for one size.
 */
export function AppLayout() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col bg-surface shadow-sm">
      <header className="flex h-14 items-center border-b border-line px-4">
        <Link to="/" className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <img src="/favicon.svg" alt="" className="size-7" />
          SwipEat
        </Link>
      </header>
      <main className="flex flex-1 flex-col px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
