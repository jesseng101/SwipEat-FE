import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
export function RoundEndedView({
  roomCode,
  ended,
  onCheck,
}: {
  roomCode: string;
  ended: boolean;
  onCheck: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [ended]);
  return (
    <section className="space-y-4" data-testid="round-ended">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">
        {ended ? 'Voting has ended' : 'Checking round status…'}
      </h1>
      <p role="status">
        {ended
          ? 'The round ended before your vote was accepted. Only submitted votes were counted.'
          : 'Your vote is locked while we verify whether it was accepted.'}
      </p>
      {ended ? (
        <Link to={`/room/${roomCode}/result`}>View result</Link>
      ) : (
        <button
          type="button"
          className="min-h-12 rounded-xl border border-line px-4"
          onClick={onCheck}
        >
          Check round status
        </button>
      )}
    </section>
  );
}
