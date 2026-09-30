import { useParams } from 'react-router-dom';

import { PagePlaceholder } from '../components/PagePlaceholder';

export function JoinRoomPage() {
  const { roomCode } = useParams<{ roomCode: string }>();

  return (
    <PagePlaceholder title="Join room" wireframe="WF-03">
      <p className="font-mono text-lg tracking-widest">{roomCode?.toUpperCase()}</p>
    </PagePlaceholder>
  );
}
